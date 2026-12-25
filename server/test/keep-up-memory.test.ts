// What this server manages is remembered: a film that couldn't keep up lets the next ones begin with the faster setting or a
// smaller picture. The memory by itself, what films learn and forget (with stand-in converters, film-stand-in.ts), and what
// Play and a prepared start make of it. The steps in the middle of a film: keep-up.test.ts and keep-up-job.test.ts.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { HwDetectReport, PlaybackInfo, PlaybackRequest } from '@mediamax/shared';
import { PLENTY_FOR_SIZE, SpeedMemory, beginning, cutToSize, plentyForSetting, speedMemory, type WorkKind } from '../src/services/keepUp.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { Job } from './film-jobs.ts';
import type { Converter } from './film-stand-in.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { conversionsOn, jobLoad, otherConversion } = await import('../src/services/gpuSelect.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { getSession, registerSession, stopAllSessions, warmSlots, warmTuning } = await import('../src/services/playback.ts');
const { getSettings, onTranscodingChange, updateSettings } = await import('../src/services/settings.ts');
const { buildLadder } = await import('../src/services/abr.ts');
const { loadDetectReport, setDetectReport } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { REMOVE, until } = await import('./film-fake.ts');
const { FMP4, cleanup, onCard, said, workerJob } = await import('./film-jobs.ts');
const { Hand, QUICKEST, allLook, asksFor, from, midFilm, pass, plays, playsOn, settled, sharedDisk, short, sizes, standIns, watched } = await import('./film-stand-in.ts');

const HD = { width: 1920, height: 1080 };
const WIDE = { width: 1920, height: 800 };
const UHD = { width: 3840, height: 2160 };
const CPU = 'local:cpu';
const KIND: WorkKind = { codec: 'h264', above1080: false, hdr: false, burnIn: false };
const known = (running = 1, device = CPU, kind = KIND) => speedMemory.level(device, kind, running);
const NOTHING = { faster: false, height: null };
afterEach(() => speedMemory.clear());

/* --------------------------------- the memory --------------------------------- */

test('what was learned with three running holds for three and more, on that device and for that kind of work', () => {
  const m = new SpeedMemory();
  m.learn(CPU, KIND, { height: 720 }, 3, 1080);
  assert.deepEqual([1, 2, 3, 4, 9].map((n) => m.level(CPU, KIND, n).height), [null, null, 720, 720, 720]);
  assert.deepEqual(m.level('local:pci:1', KIND, 3), NOTHING);
  for (const other of [{ codec: 'hevc' }, { above1080: true }, { hdr: true }, { burnIn: true }] as Partial<WorkKind>[]) assert.deepEqual(m.level(CPU, { ...KIND, ...other }, 3), NOTHING, JSON.stringify(other));
  m.learn(CPU, KIND, { faster: true }, 1, 1080);
  assert.deepEqual([1, 2, 3].map((n) => m.level(CPU, KIND, n)), [{ faster: true, height: null }, { faster: true, height: null }, { faster: true, height: 720 }]);
});

test('of several sizes the smallest holds, whichever was learned first', () => {
  const m = new SpeedMemory();
  m.learn(CPU, KIND, { height: 480 }, 2, 720);
  m.learn(CPU, KIND, { height: 720 }, 2, 1080);
  m.learn(CPU, KIND, { height: 720 }, 1, 1080);
  assert.deepEqual([1, 2].map((n) => m.level(CPU, KIND, n).height), [720, 480]);
});

test('the faster setting is forgotten by a film at least as large as the largest that needed it, and not for more running', () => {
  const m = new SpeedMemory();
  m.learn(CPU, KIND, { faster: true }, 2, 1080);
  m.learn(CPU, KIND, { faster: true }, 2, 720);
  assert.equal(m.plenty(CPU, KIND, 2, 720), false);
  assert.equal(m.plenty(CPU, KIND, 1, 1080), false, 'with fewer running');
  assert.equal(m.level(CPU, KIND, 2).faster, true);
  assert.equal(m.plenty(CPU, KIND, 2, 1080), true);
  assert.deepEqual(m.level(CPU, KIND, 9), NOTHING);
  // With more running it goes for the fewer as well, but not the other way round.
  m.learn(CPU, KIND, { faster: true }, 1, 1080);
  m.learn(CPU, KIND, { faster: true }, 3, 1080);
  assert.equal(m.plenty(CPU, KIND, 2, 1080), true);
  assert.deepEqual([1, 2, 3].map((n) => m.level(CPU, KIND, n).faster), [false, false, true]);
});

test('a remembered size goes back one step at a time, by a film of exactly that size, and to nothing at the film\'s own', () => {
  const m = new SpeedMemory();
  m.learn(CPU, KIND, { height: 720 }, 1, 1080);
  assert.equal(m.plenty(CPU, KIND, 1, 360, 1080), false);
  assert.equal(m.level(CPU, KIND, 1).height, 720);
  m.learn(CPU, KIND, { height: 480 }, 1, 720);
  m.learn(CPU, KIND, { height: 480 }, 2, 720);
  assert.equal(m.plenty(CPU, KIND, 1, 480, 1080), true);
  assert.deepEqual([1, 2].map((n) => m.level(CPU, KIND, n).height), [720, 480]);
  assert.equal(m.plenty(CPU, KIND, 1, 480, 1080), false, 'it is 720 now');
  assert.equal(m.plenty(CPU, KIND, 1, 720, 1080), true);
  assert.deepEqual([1, 2].map((n) => m.level(CPU, KIND, n).height), [null, 480]);
  // That a film needn't be so small says nothing about the setting it was made with.
  m.learn(CPU, KIND, { faster: true }, 2, 480);
  assert.equal(m.plenty(CPU, KIND, 2, 480, 1080), true);
  assert.deepEqual(m.level(CPU, KIND, 2), { faster: true, height: 720 });
});

test('all of it can be forgotten, or what is known of one worker', () => {
  const m = new SpeedMemory();
  const devices = [CPU, 'worker:a:cpu', 'worker:a:pci:1', 'worker:ab:cpu'];
  for (const d of devices) m.learn(d, KIND, { faster: true }, 1, 1080);
  m.clear('worker:a:');
  assert.deepEqual(devices.map((d) => m.level(d, KIND, 1).faster), [true, false, false, true]);
  m.clear();
  assert.deepEqual(devices.map((d) => m.level(d, KIND, 1).faster), [false, false, false, false]);
});

/* ------------------------------ what a film begins with ------------------------------ */

test('a film begins with the remembered size in its own proportions, and is told of the size that was too much', () => {
  const b = (remembered: number | null, height: number, source: { width: number | null; height: number | null }) => {
    const it = beginning(remembered, height, source);
    return it && [it.height, it.size, it.tooMuch, it.stepsDown, it.exact];
  };
  assert.deepEqual(b(720, 1080, HD), [720, 720, 1080, 1, true]);
  assert.deepEqual(b(480, 1080, HD), [480, 480, 720, 2, true]);
  assert.deepEqual(b(720, 800, WIDE), [534, 720, 1080, 1, true]);
  assert.deepEqual(b(720, 1080, { width: 1440, height: 1080 }), [720, 720, 1080, 1, true]);
  assert.deepEqual(b(480, 720, HD), [480, 480, 720, 1, true], 'a quality picked by hand');
  assert.deepEqual(b(480, 576, { width: 720, height: 576 }), [480, 480, 576, 1, true]);
  assert.deepEqual(b(720, 1080, { width: null, height: null }), [720, 720, 1080, 1, true]);
  // Never more than two steps below its own size, nor less than 360 high.
  assert.deepEqual(b(360, 1080, HD), [480, 480, 540, 2, false]);
  assert.deepEqual(b(720, 2160, UHD), [960, 960, 1080, 2, false]);
  assert.deepEqual(b(640, 2160, UHD), [960, 960, 1440, 2, false], 'the size that it begins with can\'t be the one that was too much');
  assert.deepEqual(b(480, 800, WIDE), [360, 480, 720, 2, true]);
  assert.deepEqual(b(360, 480, { width: 1280, height: 480 }), [360, 540, 720, 1, false]);
  // Nothing to make smaller, or as good as nothing.
  for (const [remembered, height, source] of [[null, 1080, HD], [720, 720, HD], [720, 480, HD], [1080, 1080, HD], [720, 720, { width: 1332, height: 720 }], [360, 360, HD], [360, 360, WIDE]] as const) {
    assert.equal(beginning(remembered, height, source), null, `${remembered}, ${height}`);
  }
});

test('in Auto the larger sizes go, by the same rule; one always stays', () => {
  const rungs = (...heights: number[]) => heights.map((height, id) => ({ id, height }));
  const cut = (heights: number[], remembered: number, source: { width: number; height: number }) => {
    const it = cutToSize(rungs(...heights), remembered, source);
    return it && [it.ladder.map((r) => [r.id, r.height]), it.begins.size, it.begins.tooMuch, it.begins.stepsDown, it.begins.exact];
  };
  assert.deepEqual(cut([1080, 720, 480, 360], 720, HD), [[[1, 720], [2, 480], [3, 360]], 720, 1080, 1, true]);
  assert.deepEqual(cut([1080, 720, 480, 360], 480, HD), [[[2, 480], [3, 360]], 480, 720, 2, true]);
  assert.deepEqual(cut([1080, 720, 480, 360], 360, HD), [[[2, 480], [3, 360]], 480, 540, 2, false], 'no more than two steps');
  assert.deepEqual(cut([1080, 720], 480, HD), [[[1, 720]], 720, 1080, 1, false], 'the lowest stays');
  // 1728x720 and 1152x480 are 972 and 648 by their width.
  assert.deepEqual(cut([720, 480, 360], 720, WIDE), [[[1, 480], [2, 360]], 648, 972, 1, false]);
  assert.equal(cut([720, 480, 360], 720, HD), null);
  assert.equal(cut([480], 360, HD), null);
  // Without a size between the remembered one and two steps down, the smallest above that stays, although it is larger.
  const big = [2160, 1440, 1080, 720];
  assert.deepEqual(cut(big, 1440, UHD), [[[1, 1440], [2, 1080], [3, 720]], 1440, 2160, 1, true]);
  for (const [remembered, tooMuch] of [[960, 1440], [720, 1620], [360, 1620]]) assert.deepEqual(cut(big, remembered, UHD), [[[2, 1080], [3, 720]], 1080, tooMuch, 2, false], `4K, ${remembered}`);
  assert.deepEqual(cut([1440, 1080, 720, 480], 640, { width: 2560, height: 1440 }), [[[2, 720], [3, 480]], 720, 960, 2, false]);
  // 3456x1440, 2592x1080, 1728x720 and 1152x480.
  assert.deepEqual(cut([1440, 1080, 720, 480], 720, { width: 3840, height: 1600 }), [[[2, 720], [3, 480]], 972, 1080, 2, false]);
});

test('no film begins more than two steps below its own size, whatever its shape, its sizes and what is remembered', () => {
  const shapes = [[3840, 2160], [3840, 1600], [4096, 1716], [2560, 1440], [2560, 1080], [1920, 1080], [1920, 1038], [1920, 800], [1440, 1080], [1080, 1920], [2160, 3840], [1280, 720], [1280, 534], [720, 576]];
  let shortened = 0;
  for (const [width, height] of shapes) {
    const source = { width, height };
    for (const capKbps of [Infinity, 12_000, 5000]) {
      const ladder = buildLadder({ sourceWidth: width, sourceHeight: height, sourceKbps: 40_000, capKbps, maxHeight: null, audioKbps: 192 });
      for (let remembered = 360; remembered <= 2160; remembered += 12) {
        const auto = cutToSize(ladder, remembered, source);
        const one = beginning(remembered, ladder[0].height!, source);
        for (const [how, it] of [['Auto', auto?.begins], ['one quality', one]] as const) {
          if (!it) continue;
          shortened++;
          const what = `${how}: ${width}x${height}, ${ladder.map((r) => r.height)}, ${remembered}: ${JSON.stringify(it)}`;
          assert.ok(it.stepsDown >= 1 && it.stepsDown <= 2, what);
          assert.ok(it.size * 1.06 >= (it.own * 4) / 9, what);
        }
        if (auto) assert.deepEqual(auto.ladder, ladder.slice(-auto.ladder.length));
      }
    }
  }
  assert.ok(shortened > 1000, `${shortened}`);
});

test('plenty to spare is what going back costs: of the setting that depends on the film\'s own', () => {
  assert.deepEqual([PLENTY_FOR_SIZE, plentyForSetting('veryfast')], [2.5, 1.6]);
  const slower = ['veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'].map((p) => plentyForSetting(p)!);
  assert.deepEqual(slower, [...slower].sort((a, b) => a - b));
  assert.equal(new Set(slower).size, slower.length);
  assert.deepEqual([plentyForSetting('superfast'), plentyForSetting('ultrafast')], [null, null], 'nothing to go back to');
});

/* ------------------------------- how many are running ------------------------------ */

test('conversions on a device: a film counts once, one that waits for Play doesn\'t, nor those that end with this start', () => {
  const [mine, other, prepared] = [{}, {}, {}];
  const at = { entryId: 'card', physicalKey: 'local:card' };
  const add = (id: string, more: object = {}) => {
    jobLoad.set(id, { ...at, ...more });
    cleanup.push(() => jobLoad.delete(id));
  };
  const count = (ending?: (id: string) => boolean) => conversionsOn('local:card', mine, ending);
  assert.deepEqual(count(), { running: 1, lent: false }, 'the one that asks, before it has begun');
  add('mine-r0', { film: mine });
  add('mine-r1', { film: mine, atWork: () => false });
  assert.deepEqual(count(), { running: 1, lent: false });
  add('other-r0', { film: other, atWork: () => false });
  assert.deepEqual(count(), { running: 2, lent: true }, 'what the other one doesn\'t use is only lent');
  add('other-r1', { film: other });
  assert.deepEqual(count(), { running: 2, lent: false });
  add('prepared', { film: prepared, prepared: () => true });
  add('channel');
  jobLoad.set('elsewhere', { entryId: 'card', physicalKey: 'local:other' });
  cleanup.push(() => jobLoad.delete('elsewhere'));
  assert.deepEqual(count(), { running: 3, lent: false });
  assert.deepEqual(count((id) => id.startsWith('other-') || id === 'channel'), { running: 1, lent: false });
  let waits = false;
  const over = otherConversion('local:card', () => !waits);
  assert.deepEqual(count(), { running: 4, lent: false });
  waits = true;
  assert.deepEqual(count(), { running: 4, lent: true });
  over();
  assert.deepEqual(count(), { running: 3, lent: false });
});

/* --------------------------------- what films learn -------------------------------- */

const LEARNED = /remembered for the next films/;
const FORGOTTEN = /plenty to spare/;

test('too slow, and too slow again: the faster setting and then the size are remembered, with the number running', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short());
  job.start(0);
  const n = await playsOn(job, runs, 0, 0.9);
  assert.deepEqual([known(), said(job, LEARNED).length], [{ faster: true, height: null }, 1]);
  assert.match(said(job, LEARNED)[0], new RegExp(`Conversion ${job.id}: remembered for the next films: superfast, needed at 1080 \\(local:cpu, h264, 1 running\\)$`));
  await playsOn(job, runs, n, 0.9);
  assert.deepEqual([sizes(runs).at(-1)!.slice(1), known(), said(job, LEARNED).length], [['superfast', 720], { faster: true, height: 720 }, 2]);
  assert.match(said(job, LEARNED)[1], /: no larger than 720 \(local:cpu, h264, 1 running\)$/);
  assert.deepEqual(known(1, CPU, { ...KIND, above1080: true }), NOTHING);
});

test('with three films at work it holds for three', async () => {
  const runs = standIns();
  const others = [watched(new Hand(20)), watched(new Hand(20))];
  for (const o of others) o.start(0);
  const job = watched(short());
  job.start(0);
  await plays(job, runs, 0, 3, 0.9);
  asksFor(job, 4);
  await settled(job);
  assert.deepEqual([1, 2, 3].map((n) => known(n).faster), [false, false, true]);
});

for (const [what, o, height] of [
  ['the player can\'t take another size now', {}, 720], ['its parts are fMP4', FMP4, 720], ['it is one of several qualities', { adaptive: true }, 720],
  ['it is a wide film', { sourceWidth: 1920, sourceHeight: 800 }, 720], ['it is 4K', { sourceWidth: 3840, sourceHeight: 2160, bitrate: 30_000 }, 1440],
] as [string, Partial<TranscodeOptions>, number][]) {
  test(`too slow with nothing faster left, and ${what}: the smaller size is remembered, once`, async () => {
    const runs = standIns();
    sharedDisk();
    const job = watched(short(), { ...QUICKEST, maxHeight: null, bitrate: 8000, ...o });
    job.start(0);
    await playsOn(job, runs, 0, 0.8, 30);
    const kind = { ...KIND, above1080: height === 1440 };
    assert.deepEqual([runs.length, known(1, CPU, kind), said(job, LEARNED).length], [1, { faster: false, height }, 1]);
  });
}

test('a wide film that was lowered twice has shown clean sizes, not those of its rounded pictures', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, sourceWidth: 1920, sourceHeight: 800 });
  job.start(0);
  const n = await playsOn(job, runs, 0, 0.8);
  assert.deepEqual([job.info!.height, known().height], [534, 720]);
  await playsOn(job, runs, n, 0.8);
  assert.deepEqual([job.info!.height, known().height], [360, 480]);
});

test('it is held against the device that did the work: a graphics card, and the processor once that has taken over', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), { preset: 'veryfast' });
  onCard(job);
  job.start(0);
  const n = await playsOn(job, runs, 0, 0.9);
  assert.deepEqual([known(1, 'local:card'), known()], [{ faster: false, height: 720 }, NOTHING]);
  runs.at(-1)!.stderr.emit('data', Buffer.from('No capable devices found\n'));
  runs.at(-1)!.end(1);
  await until('the processor', () => {
    pass(500);
    return job.info!.hwAccel === 'none';
  });
  await plays(job, runs, n, n + 3, 0.9);
  asksFor(job, n + 4);
  await settled(job);
  assert.deepEqual([known(1, 'local:card'), known()], [{ faster: false, height: 720 }, { faster: true, height: null }]);
});

test('on a worker the faster setting is remembered for that worker', async () => {
  standIns();
  const w = await workerJob('Slow attic', { film: { viewer: 'attic', handCounts: true, midFilm: true, hand: short() } as unknown as TranscodeOptions['film'] });
  w.job.start(0);
  for (let n = 0; n <= 3; n++) {
    const part = w.job.waitForSegment(n);
    pass(4000 / 0.9);
    await w.put(n, 'a part'.padEnd(300));
    allLook();
    await part;
  }
  asksFor(w.job, 4);
  assert.deepEqual([known(1, 'worker:Slow attic'), known()], [{ faster: true, height: null }, NOTHING]);
});

test('with no-keep-up nothing is learned', async () => {
  conversionTest.keepUp = false;
  const runs = standIns();
  const job = midFilm(short());
  job.start(0);
  await playsOn(job, runs, 0, 0.7, 10);
  assert.deepEqual([known(9), said(job, LEARNED)], [NOTHING, []]);
});

/* -------------------------------- what films forget -------------------------------- */

/** Films that are converted side by side: each makes its next `parts` parts at this speed, and its player gets them. */
async function sideBySide(films: { job: Job; run: Converter; next: number }[], parts: number, speed: number, asks = true) {
  for (let i = 0; i < parts; i++) {
    pass(4000 / speed);
    for (const f of films) f.run.part(f.job, f.next);
    allLook();
    for (const f of films) {
      if (asks) await f.job.waitForSegment(f.next);
      f.next++;
    }
  }
}
/** A film at work, that began with these options. */
function atWork(runs: Converter[], o: Partial<TranscodeOptions>) {
  const job = watched(new Hand(20), { maxHeight: null, bitrate: 8000, ...o });
  job.start(0);
  return { job, run: runs.at(-1)!, next: 0 };
}
const FASTER = { faster: true } as const;

test('three films with the faster setting: what one of them leaves to the others while it stands still is no reason to forget it', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  speedMemory.learn(CPU, KIND, FASTER, 3, 1080);
  const a = atWork(runs, FASTER);
  // It gets so far ahead of its player that it is paused.
  while (!a.run.sent.length) await sideBySide([a], 1, 2, false);
  const [b, c] = [1, 2].map(() => atWork(runs, FASTER));
  await sideBySide([b, c], 20, 2);
  assert.deepEqual([a.run.sent, known(3).faster], [['SIGSTOP'], true], 'they reach 2x, but only because of that');
  await a.job.waitForSegment(a.next - 1);
  assert.deepEqual(a.run.sent, ['SIGSTOP', 'SIGCONT']);
  await sideBySide([a, b, c], 9, 2);
  assert.equal(known(3).faster, true, 'all three at once, but not for long enough');
  await sideBySide([a, b, c], 4, 2);
  assert.deepEqual(known(9), NOTHING);
  assert.equal([a, b, c].flatMap((f) => said(f.job, FORGOTTEN)).length, 1);
});

test('a third film joins two that run at 2x: that says nothing about three', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, FASTER, 3, 1080);
  const [a, b] = [1, 2].map(() => atWork(runs, FASTER));
  await sideBySide([a, b], 20, 2);
  assert.equal(known(3).faster, true, 'nor do two');
  const c = atWork(runs, FASTER);
  await sideBySide([a, b, c], 9, 2);
  assert.equal(known(3).faster, true, 'not measured for long enough');
  await sideBySide([a, b, c], 4, 2);
  assert.equal(known(3).faster, false);
});

for (const [what, o, speed, forgotten] of [
  ['a film of that size at 1.7x', {}, 1.7, true], ['at 1.5x', {}, 1.5, false], ['a smaller one', { maxHeight: 720 }, 2.4, false],
  ['one with a slower setting of its own at 1.7x', { preset: 'medium' }, 1.7, false], ['that one at 4.5x', { preset: 'medium' }, 4.5, true],
] as [string, Partial<TranscodeOptions>, number, boolean][]) {
  test(`the faster setting, and ${what}: ${forgotten ? 'forgotten' : 'still remembered'}`, async () => {
    const runs = standIns();
    speedMemory.learn(CPU, KIND, FASTER, 1, 1080);
    const film = atWork(runs, { ...FASTER, ...o });
    await sideBySide([film], 20, speed);
    assert.deepEqual([known().faster, said(film.job, FORGOTTEN).length], [!forgotten, forgotten ? 1 : 0]);
    if (forgotten) assert.match(said(film.job, FORGOTTEN)[0], new RegExp(`Conversion ${film.job.id}: plenty to spare \\(${speed.toFixed(2)}x over 40 s\\), so the next films needn't begin with superfast \\(local:cpu, h264, 1 running\\)$`));
  });
}

test('a film that began smaller than it is and has plenty to spare: the next ones begin one step larger, and it stays as it is', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { faster: true, height: 480 }, 1, 1080);
  const smaller = beginning(480, 1080, HD)!;
  const film = atWork(runs, { ...FASTER, smaller });
  assert.deepEqual(sizes(runs), [[0, 'superfast', 480]]);
  await sideBySide([film], 20, 2.3);
  assert.equal(known().height, 480);
  await sideBySide([film], 60, 2.7);
  assert.deepEqual([known(), runs.length, film.job.info!.height], [{ faster: true, height: 720 }, 1, 480]);
  assert.equal(said(film.job, FORGOTTEN).length, 1);
  assert.match(said(film.job, FORGOTTEN)[0], /: plenty to spare \(2\.\d\dx over 40 s\), so the next films may begin larger than 480: 720 \(local:cpu, h264, 1 running\)$/);
  const next = atWork(runs, { ...FASTER, smaller: beginning(720, 1080, HD)! });
  film.job.stop();
  await sideBySide([next], 13, 3);
  assert.deepEqual(known(), { faster: true, height: null });
});

test('a film gives back one thing, the size or the setting: the next one could be too slow with both', async () => {
  const runs = standIns();
  for (const [speeds, left] of [[[2.7, 2], { faster: true, height: 720 }], [[2, 2.7], { faster: false, height: 480 }]] as const) {
    speedMemory.learn(CPU, KIND, { faster: true, height: 480 }, 1, 480);
    const film = atWork(runs, { ...FASTER, smaller: beginning(480, 1080, HD)! });
    for (const speed of speeds) await sideBySide([film], 20, speed);
    assert.deepEqual(known(), left);
    film.job.stop();
    speedMemory.clear();
  }
});

test('a picture that is as small for another reason says nothing about the remembered size', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 480 }, 1, 720);
  const picked = atWork(runs, { ...QUICKEST, maxHeight: 480 });
  await sideBySide([picked], 20, 5);
  picked.job.stop();
  // Nor does one that is two steps below its own size, which is larger than that.
  const big = atWork(runs, { ...QUICKEST, smaller: beginning(360, 1080, HD)! });
  speedMemory.learn(CPU, KIND, { height: 360 }, 1, 480);
  await sideBySide([big], 20, 5);
  assert.equal(known().height, 360);
});

test('its own pauses are no reason to begin again: they aren\'t measured', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  speedMemory.learn(CPU, KIND, FASTER, 1, 1080);
  const film = atWork(runs, FASTER);
  await sideBySide([film], 8, 2);
  film.job.hold(0);
  allLook();
  pass(60_000);
  film.job.release();
  assert.deepEqual([film.run.sent, known().faster], [['SIGSTOP', 'SIGCONT'], true]);
  await sideBySide([film], 3, 2);
  assert.equal(known().faster, false);
});

test('with no-keep-up nothing is forgotten', async () => {
  conversionTest.keepUp = false;
  const runs = standIns();
  speedMemory.learn(CPU, KIND, FASTER, 1, 1080);
  await sideBySide([atWork(runs, FASTER)], 20, 5);
  assert.equal(known().faster, true);
});

test('a film that begins one step down can be lowered once more, one that begins two steps down can\'t', async () => {
  for (const [remembered, heights] of [[720, [720, 480]], [480, [480]]] as const) {
    const runs = standIns();
    sharedDisk();
    const job = midFilm(short(), { ...QUICKEST, smaller: beginning(remembered, 1080, HD)! });
    job.start(0);
    await playsOn(job, runs, 0, 0.8, 14);
    assert.deepEqual(runs.map((r) => r.height), heights);
    job.stop();
  }
});

/* -------------------------------- when all is forgotten ------------------------------- */

const usualTranscoding = { segmentSeconds: 4, maxConcurrent: 100, hwAccel: 'none' } as any;
updateSettings({ transcoding: usualTranscoding });
const learnAll = (...devices: string[]) => {
  for (const d of devices) speedMemory.learn(d, KIND, FASTER, 1, 1080);
};
const report = { ranAt: '', durationMs: 0, platform: 'linux', arch: 'x64', ffmpeg: { path: '', version: null, hwaccels: [], encoders: [], filters: [] }, devices: [], methods: [], recommendation: { id: 'none', hwAccel: 'none', device: null, gpuIndex: null, reason: '' } } as unknown as HwDetectReport;

test('other transcoding settings: everything is forgotten; the same ones saved again, or others: nothing', () => {
  let told = 0;
  onTranscodingChange(() => void told++);
  learnAll(CPU);
  updateSettings({ transcoding: { ...getSettings().transcoding } });
  updateSettings({ transcoding: usualTranscoding });
  updateSettings(JSON.parse(JSON.stringify(getSettings())));
  updateSettings({ scanIntervalMinutes: 61 });
  assert.deepEqual([known().faster, told], [true, 0]);
  updateSettings({ transcoding: { ...usualTranscoding, preset: 'fast' } });
  assert.deepEqual([known().faster, told, getSettings().transcoding.preset], [false, 1, 'fast']);
  updateSettings({ transcoding: { ...usualTranscoding, preset: 'veryfast' } });
});

/** Other transcoding settings, until the end of the test. */
function setting(o: object) {
  updateSettings({ transcoding: { ...usualTranscoding, ...o } });
  cleanup.push(() => updateSettings({ transcoding: { ...usualTranscoding, preset: 'veryfast' } }));
}

for (const [preset, learned] of [['ultrafast', NOTHING], ['veryfast', { faster: true, height: 720 }]] as const) {
  const changed = preset !== 'veryfast';
  test(`too slow, and the transcoding settings were ${changed ? 'changed since it began: the next films learn nothing from it' : 'only saved again: the next films learn from it as ever'}`, async () => {
    const runs = standIns();
    sharedDisk();
    const job = midFilm(short());
    job.start(0);
    setting({ preset });
    const n = await playsOn(job, runs, 0, 0.8);
    await playsOn(job, runs, n, 0.8);
    assert.deepEqual(sizes(runs).map(([, ...how]) => how), [['veryfast', 0], ['superfast', 0], ['superfast', 720]], 'for itself it does what it can');
    assert.deepEqual([known(), said(job, LEARNED).length], [learned, changed ? 0 : 2]);
    assert.equal(said(job, /not passed on to the next films: the transcoding settings have changed since it began/).length, changed ? 2 : 0);
  });
}

for (const [preset, faster, height] of [['medium', true, 480], ['veryfast', false, 720]] as const) {
  test(`plenty to spare, and the transcoding settings were ${faster ? 'changed since it began: what films with the new ones learned stays' : 'only saved again: what others learned is forgotten'}`, async () => {
    const runs = standIns();
    const both = [{}, { smaller: beginning(480, 1080, HD)! }].map((o) => atWork(runs, { ...FASTER, ...o }));
    setting({ preset });
    speedMemory.learn(CPU, KIND, { faster: true, height: 480 }, 2, 1080);
    await sideBySide(both, 20, 3);
    assert.deepEqual(known(2), { faster, height });
  });
}

test('a new hardware test: everything is forgotten; one from before that is loaded: nothing', () => {
  cleanup.push(() => setDetectReport(null));
  setDetectReport(report);
  learnAll(CPU, 'worker:a:cpu');
  loadDetectReport();
  assert.deepEqual([known().faster, known(1, 'worker:a:cpu').faster], [true, true]);
  setDetectReport(report);
  assert.deepEqual([known().faster, known(1, 'worker:a:cpu').faster], [false, false]);
});

test('a worker\'s new report: what is known of that worker is forgotten', () => {
  const [a, b] = ['A', 'B'].map((name) => reg.createWorker(`Report ${name}`).worker.id);
  cleanup.push(() => [a, b].forEach((id) => reg.deleteWorker(id)));
  const devices = [CPU, `worker:${a}:cpu`, `worker:${b}:cpu`];
  learnAll(...devices);
  reg.saveReport(a, report);
  assert.deepEqual(devices.map((d) => known(1, d).faster), [true, false, true]);
});

/* ---------------------------------- prepare and Play --------------------------------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-memory-'));
warmTuning.minIntervalMs = 0;
const user = await createUser({ username: 'memory', password: 'pw-123456', isAdmin: true });
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
  fs.rmSync(tmp, REMOVE);
});
const nothingPlays = () => {
  stopAllSessions();
  for (const e of warmSlots.entries()) warmSlots.drop(e.device);
};
afterEach(nothingPlays);

const now = new Date().toISOString();
db.insert('libraries', { id: 'memory-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** A film that has to be converted. Nothing reads it: the converter is a stand-in. */
function title(o: Record<string, unknown> = {}, audio = 'dts'): string {
  const id = `memory-${++films}`;
  const file = path.join(tmp, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('items', { id, library_id: 'memory-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: 7_200_000, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 12_000, hdr: 0, video_range: 'null', subs: '[]',
    width: 1920, height: 1080, video_codec: 'h264',
    audio: JSON.stringify([{ index: 1, codec: audio, language: 'eng', title: null, channels: 2, default: true, formatLabel: audio.toUpperCase() }]), ...o,
  });
  return id;
}
const deviceProfile = { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac'] };
let devices = 0;
/** A device, and what it asks the server for. */
function device(platform = 'web') {
  const { token } = issueToken(user.id, { deviceId: `memory-${++devices}`, deviceName: 'Memory', platform } as any);
  const headers = { authorization: `Bearer ${token}` };
  const post = async (url: string, o: Partial<PlaybackRequest>) => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${url}`, headers, payload: { startMs: 0, deviceProfile, adaptive: false, ...o } });
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  return {
    prepare: async (id: string, o: Partial<PlaybackRequest> = {}) => assert.equal((await post(`${id}/prepare`, o)).warm, 'job'),
    play: async (id: string, o: Partial<PlaybackRequest> = {}) => {
      const info = await post(id, o) as PlaybackInfo;
      const s = getSession(info.sessionId)!;
      return { info, session: s, job: s.job! };
    },
    master: async (info: PlaybackInfo) => (await app.inject({ url: info.url, headers })).body,
  };
}
type Played = Awaited<ReturnType<ReturnType<typeof device>['play']>>;
/** What the test says that its player has in hand: little. */
const runsShort = ({ job }: Played) => Object.assign(job.opts.film!, { hand: short() });
const LINE = 'Starting at 720p: this server could not keep up at 1080p';
/** What the answer and the dashboard say about the size it begins with. */
const lines = ({ info, session }: Played) => [info.reasons, session.details!.stream.reasons].map((all) => all.filter((r) => /could not keep up/.test(r)));

test('a film alone learns, and the next one on that device, which takes its place, begins at that level', async () => {
  const runs = standIns();
  sharedDisk();
  const d = device();
  const first = await d.play(title(), { midFilmSize: true });
  runsShort(first);
  const n = await playsOn(first.job, runs, 0, 0.9);
  await playsOn(first.job, runs, n, 0.9);
  assert.deepEqual(sizes(runs).map(([, ...how]) => how), [['veryfast', 0], ['superfast', 0], ['superfast', 720]]);
  assert.deepEqual(lines(first), [[], []]);
  const next = await d.play(title(), { midFilmSize: true });
  assert.deepEqual([sizes(runs).at(-1), first.job.killed], [[0, 'superfast', 720], true]);
  assert.deepEqual(lines(next), [[LINE], [LINE]]);
  assert.deepEqual([next.job.info!.height, next.job.info!.notes], [720, ['Faster setting used: this server could not keep up']]);
  const said = recentLogLines(5000).filter((l) => l.includes(next.job.id) && /begins with/.test(l));
  assert.equal(said.length, 1);
  assert.match(said[0], new RegExp(`Conversion ${next.job.id}: begins with superfast and no larger than 720 \\(local:cpu, h264, 1 running\\)$`));
});

test('the transcoding settings change while a film plays: the next one begins with the new ones, and that one can teach', async () => {
  const runs = standIns();
  sharedDisk();
  const before = await device().play(title(), { midFilmSize: true });
  runsShort(before);
  setting({ preset: 'ultrafast' });
  await playsOn(before.job, runs, await playsOn(before.job, runs, 0, 0.8), 0.8);
  before.job.stop();
  const next = await device().play(title(), { midFilmSize: true });
  assert.deepEqual([sizes(runs).at(-1), lines(next), next.job.info!.notes], [[0, 'ultrafast', 0], [[], []], undefined]);
  runsShort(next);
  await playsOn(next.job, runs, 0, 0.8);
  assert.deepEqual(known(), { faster: false, height: 720 });
});

test('nor does a film in Auto teach anything then, in a size that is first made after the change', async () => {
  const runs = standIns();
  sharedDisk();
  const it = await device().play(title(), { adaptive: true });
  runsShort(it);
  setting({ preset: 'fast' });
  void it.session.abr!.segment(1, 0).catch(() => {});
  const job = it.session.abr!.activeJob as Job;
  assert.deepEqual(sizes(runs).at(-1), [0, 'veryfast', 720]);
  const n = await playsOn(job, runs, 0, 0.8);
  await playsOn(job, runs, n, 0.8, 14);
  assert.deepEqual([sizes(runs).at(-1)!.slice(1), known()], [['superfast', 720], NOTHING]);
});

test('a setting that is as fast already, or faster, stays: the remembered one would only slow it down', async () => {
  const runs = standIns();
  for (const preset of ['superfast', 'ultrafast']) {
    setting({ preset });
    speedMemory.learn(CPU, KIND, { faster: true, height: 720 }, 1, 1080);
    const it = await device().play(title());
    assert.deepEqual([sizes(runs).at(-1), lines(it), it.job.info!.notes], [[0, preset, 720], [[LINE], [LINE]], undefined]);
    nothingPlays();
  }
});

test('a wide film after that begins as wide as a 16:9 one, and one that is smaller anyway as it is', async () => {
  const runs = standIns();
  const d = device();
  speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
  const wide = await d.play(title(WIDE));
  assert.deepEqual([sizes(runs).at(-1), lines(wide)], [[0, 'veryfast', 534], [[LINE], [LINE]]]);
  for (const [o, req] of [[{ width: 1280, height: 720 }, {}], [{}, { deviceProfile: { ...deviceProfile, maxHeight: 480 } }]]) {
    const small = await d.play(title(o), req);
    assert.deepEqual([small.job.opts.smaller, lines(small)], [undefined, [[], []]]);
  }
  // Another kind of work.
  await d.play(title({ ...UHD, bitrate: 40_000 }));
  assert.equal(runs.at(-1)!.height === 720, false);
});

test('fMP4 with a slower setting, which can\'t change in the middle of a film: the next film begins with the faster one', async () => {
  updateSettings({ transcoding: { ...usualTranscoding, preset: 'medium' } });
  cleanup.push(() => updateSettings({ transcoding: { ...usualTranscoding, preset: 'veryfast' } }));
  const runs = standIns();
  const d = device();
  const o = { deviceProfile: { ...deviceProfile, audioCodecs: ['aac', 'eac3'] } };
  const first = await d.play(title({}, 'eac3'), o);
  runsShort(first);
  assert.equal(first.job.segmentType, 'fmp4');
  await playsOn(first.job, runs, 0, 0.7, 8);
  assert.deepEqual(from(runs), [[0, 'medium']]);
  await d.play(title({}, 'eac3'), o);
  assert.deepEqual(from(runs), [[0, 'medium'], [0, 'superfast']]);
});

test('prepared or not, the answer says once what it begins with; not any more once that is forgotten', async () => {
  standIns();
  const d = device();
  const id = title();
  speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
  for (const prepared of [false, true, false, true]) {
    if (prepared) await d.prepare(id);
    const it = await d.play(id);
    assert.deepEqual(lines(it), [[LINE], [LINE]], `prepared: ${prepared}`);
  }
  speedMemory.clear();
  for (const prepared of [false, true]) {
    if (prepared) await d.prepare(id);
    const it = await d.play(id);
    assert.deepEqual([lines(it), it.job.info!.height], [[[], []], 1080], `prepared: ${prepared}`);
  }
});

test('learned or forgotten between prepare and Play: they share the conversion, and the answer tells of that one', async () => {
  const runs = standIns();
  const d = device();
  for (const learned of [true, false]) {
    const id = title();
    if (!learned) speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
    await d.prepare(id);
    const made = runs.length;
    if (learned) speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
    else speedMemory.clear();
    const it = await d.play(id);
    assert.deepEqual([runs.length, it.job.info!.height, lines(it)], [made, learned ? 1080 : 720, learned ? [[], []] : [[LINE], [LINE]]]);
    speedMemory.clear();
  }
});

test('in Auto the sizes above go: from the answer, the master playlist and the start, prepared or not', async () => {
  const runs = standIns();
  sharedDisk();
  const d = device();
  const id = title();
  const whole = await d.play(id, { adaptive: true });
  assert.deepEqual([whole.info.renditions!.map((r) => r.height), whole.info.startRendition], [[1080, 720, 480, 360], 0]);
  runsShort(whole);
  const n = await playsOn(whole.job, runs, 0, 0.9);
  await playsOn(whole.job, runs, n, 0.9, 12);
  assert.deepEqual(known(), { faster: true, height: 720 });
  for (const prepared of [false, true]) {
    if (prepared) await d.prepare(id, { adaptive: true });
    const it = await d.play(id, { adaptive: true });
    assert.deepEqual([it.info.renditions!.map((r) => [r.id, r.height]), it.info.startRendition, it.info.adaptiveMode], [[[1, 720], [2, 480], [3, 360]], 1, 'renditions'], `prepared: ${prepared}`);
    assert.deepEqual([sizes(runs).at(-1), lines(it)], [[0, 'superfast', 720], [[LINE], [LINE]]]);
    const master = await d.master(it.info);
    assert.deepEqual(master.match(/^r\d+\.m3u8/gm), ['r1.m3u8', 'r2.m3u8', 'r3.m3u8']);
    assert.doesNotMatch(master, /x1080/);
    // The other sizes are made with the faster setting as well.
    void it.session.abr!.segment(3, 0).catch(() => {});
    assert.deepEqual(sizes(runs).at(-1), [0, 'superfast', 360]);
  }
  // A player whose connection only allows less than that doesn't begin any smaller.
  const slow = await d.play(id, { adaptive: true, measuredBandwidth: 2500 });
  assert.deepEqual([slow.info.renditions!.map((r) => r.height), slow.info.startRendition, lines(slow)], [[720, 480, 360], 2, [[], []]]);
});

test('in Auto a 4K film never begins more than two steps down, and nothing smaller is learned from there', async () => {
  const runs = standIns();
  sharedDisk();
  const d = device();
  const kind = { ...KIND, above1080: true };
  const begins: unknown[] = [];
  for (const learned of [1440, 960, 960]) {
    const it = await d.play(title({ ...UHD, bitrate: 40_000 }), { adaptive: true });
    begins.push([it.info.renditions!.map((r) => r.height), it.job.opts.smaller?.stepsDown ?? 0, lines(it)[0]]);
    runsShort(it);
    let n = 0;
    if (!known(1, CPU, kind).faster) n = await playsOn(it.job, runs, 0, 0.8);
    await playsOn(it.job, runs, n, 0.8, 14);
    assert.deepEqual(known(1, CPU, kind), { faster: true, height: learned });
  }
  assert.deepEqual(begins, [
    [[2160, 1440, 1080, 720], 0, []],
    [[1440, 1080, 720], 1, ['Starting at 1440p: this server could not keep up at 4K']],
    [[1080, 720], 2, ['Starting at 1080p: this server could not keep up at 1440p']],
  ]);
});

test('in Auto the running size gives the remembered one back when it is that one and the largest', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
  for (const [measuredBandwidth, left] of [[2500, 720], [undefined, null]] as const) {
    const it = await device().play(title(), { adaptive: true, measuredBandwidth });
    await sideBySide([{ job: it.job, run: runs.at(-1)!, next: 0 }], 13, 3);
    assert.equal(known().height, left);
    nothingPlays();
  }
});

test('in Auto with a single size left: that one is made, still as one of several', async () => {
  const runs = standIns();
  const d = device();
  speedMemory.learn(CPU, KIND, { height: 360 }, 1, 480);
  const it = await d.play(title({ width: 1280, height: 720 }), { adaptive: true });
  assert.deepEqual([it.info.renditions!.map((r) => [r.id, r.height]), it.info.startRendition, it.info.adaptiveMode, !!it.session.abr], [[[2, 360]], 2, 'renditions', true]);
  assert.deepEqual([sizes(runs), lines(it)[0]], [[[0, 'veryfast', 360]], ['Starting at 360p: this server could not keep up at 480p']]);
  assert.match(await d.master(it.info), /^r2\.m3u8/m);
});

test('how many are running at a start: not the film that it replaces, nor one that is only prepared', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 720 }, 2, 1080);
  const [a, b] = [device(), device()];
  const begins = () => runs.at(-1)!.height;
  await a.play(title());
  await a.play(title());
  assert.equal(begins(), 0, 'it takes the place of the first');
  await a.play(title(), { adaptive: true });
  await a.prepare(title());
  assert.equal(begins(), 0, 'Play will take that place');
  nothingPlays();
  await a.prepare(title());
  await b.play(title());
  assert.equal(begins(), 0, 'nobody has started the first one');
  await a.play(title());
  assert.equal(begins(), 720, 'two');
});

test('a channel that this device leaves for a film: its conversion doesn\'t count, unless somebody else watches it too', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 720 }, 2, 1080);
  jobLoad.set('channel-job', { entryId: 'software', physicalKey: CPU });
  cleanup.push(() => jobLoad.delete('channel-job'));
  for (const [viewers, height] of [[1, 0], [2, 720]]) {
    const d = device();
    const { session } = await d.play(title());
    registerSession({ ...session, method: 'live', job: null, abr: null, details: null, shared: { jobId: 'channel-job', viewers: () => viewers } });
    await d.play(title());
    assert.equal(runs.at(-1)!.height, height, `${viewers} on it`);
    nothingPlays();
  }
});

test('a converted download takes its share of the processor, for as long as it runs', async () => {
  // Its film comes from an address that doesn't answer.
  const silent = http.createServer(() => {});
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    silent.closeAllConnections();
    silent.close();
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (server: { address(): unknown }) => (server.address() as AddressInfo).port;
  const id = title({ path: null, remote_url: `http://127.0.0.1:${port(silent)}/film.mkv` });
  const { token } = issueToken(user.id, { deviceId: 'memory-download', deviceName: 'Memory', platform: 'ios' } as any);
  const running = () => conversionsOn(CPU, {}).running - 1;
  assert.equal(running(), 0);
  const download = http.get(`http://127.0.0.1:${port(app.server)}/api/v1/stream/download/${id}?quality=720p`, { headers: { authorization: `Bearer ${token}` } });
  download.on('error', () => {});
  await until('the download to begin', () => running() === 1);
  download.destroy();
  await until('its end', () => running() === 0);
});

test('with no-keep-up, and for a muted preview, films begin as ever', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { faster: true, height: 720 }, 1, 1080);
  const d = device();
  const trailer = title();
  db.run("UPDATE items SET type = 'video', parent_id = ?, extra = ? WHERE id = ?", title(), JSON.stringify({ extraType: 'trailer' }), trailer);
  const preview = await d.play(trailer, { preview: true });
  assert.deepEqual([preview.job.opts.film, preview.job.opts.smaller, preview.job.opts.faster], [undefined, undefined, undefined]);
  conversionTest.keepUp = false;
  const it = await d.play(title());
  assert.deepEqual([sizes(runs).at(-1), lines(it)], [[0, 'veryfast', 0], [[], []]]);
});
