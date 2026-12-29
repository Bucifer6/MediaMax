// What this server manages is remembered: a film that couldn't keep up lets the next ones begin with the faster setting or a
// smaller picture. The memory by itself, what films learn and forget (with stand-in converters, film-stand-in.ts), and what
// Play and a prepared start make of it. The steps in the middle of a film: keep-up.test.ts and keep-up-job.test.ts.
// And what films show of a device's speed (services/deviceSpeed.ts), as they are converted; what counts then: device-speed.test.ts.
import { after, afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import type { HwDetectReport, PlaybackInfo, PlaybackRequest } from '@mediamax/shared';
import { PLENTY_FOR_SIZE, PLENTY_S, SpeedMemory, beginning, cleanSize, cutToSize, pictureSize, plentyForSetting, speedMemory, type Level, type WorkKind } from '../src/services/keepUp.ts';
import type { DelayMeter } from '../src/services/keepUp.ts';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { Job } from './film-jobs.ts';
import type { Computer, Converter } from './film-stand-in.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { buildApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { figureLimits, filmSpeed, forgetFigures } = await import('../src/services/deviceSpeed.ts');
const { atWorkOn, conversionsOn, jobLoad, otherConversion, softwareTarget, SOFTWARE_ENTRY } = await import('../src/services/gpuSelect.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { getSession, registerSession, stopAllSessions, warmSlots, warmTuning } = await import('../src/services/playback.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { disk } = await import('../src/services/readTest.ts');
const renderers = await import('../src/services/renderers/index.ts');
const { getSettings, onTranscodingChange, setKv, updateSettings } = await import('../src/services/settings.ts');
const { buildLadder } = await import('../src/services/abr.ts');
const { filmWork, loadDetectReport, setDetectReport } = await import('../src/services/transcoder.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { card: theirCard, helper, processor, thisServer } = await import('./computers.ts');
const { REMOVE, sleep, until } = await import('./film-fake.ts');
const { FMP4, cleanup, filmJob, listOf, onCard, said, workerJob } = await import('./film-jobs.ts');
const { BIG, Hand, QUICKEST, allLook, asksFor, filmOf, from, getsOn, helping, midFilm, near, pass, plays, playsOn, settled, sharedDisk, short, sizes, spare, standIns, time, watched } = await import('./film-stand-in.ts');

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
  assert.equal(m.plenty(CPU, KIND, 2, 'faster', 720), false);
  assert.equal(m.plenty(CPU, KIND, 1, 'faster', 1080), false, 'with fewer running');
  assert.equal(m.level(CPU, KIND, 2).faster, true);
  assert.equal(m.plenty(CPU, KIND, 2, 'faster', 1080), true);
  assert.deepEqual(m.level(CPU, KIND, 9), NOTHING);
  // With more running it goes for the fewer as well, but not the other way round.
  m.learn(CPU, KIND, { faster: true }, 1, 1080);
  m.learn(CPU, KIND, { faster: true }, 3, 1080);
  assert.equal(m.plenty(CPU, KIND, 2, 'faster', 1080), true);
  assert.deepEqual([1, 2, 3].map((n) => m.level(CPU, KIND, n).faster), [false, false, true]);
});

test('a film with plenty to spare gives back one step above its own size, for as many running or fewer, and never all that is known', () => {
  const m = new SpeedMemory();
  assert.equal(m.plenty(CPU, KIND, 1, 'height', 480), false, 'nothing is known');
  m.learn(CPU, KIND, { height: 720 }, 1, 1080);
  assert.equal(m.plenty(CPU, KIND, 1, 'height', 480), false, 'no more than what is known');
  m.learn(CPU, KIND, { height: 480 }, 1, 720);
  m.learn(CPU, KIND, { height: 480 }, 2, 720);
  assert.equal(m.plenty(CPU, KIND, 1, 'height', 480), true);
  assert.deepEqual([1, 2].map((n) => m.level(CPU, KIND, n).height), [720, 480]);
  assert.equal(m.plenty(CPU, KIND, 1, 'height', 480), false, 'it is 720 now');
  // Its size needn't be the one that is remembered.
  assert.equal(m.plenty(CPU, KIND, 2, 'height', 360), true);
  assert.deepEqual([1, 2].map((n) => m.level(CPU, KIND, n).height), [720, 540]);
  assert.equal(m.plenty(CPU, KIND, 2, 'height', 1080), true);
  assert.deepEqual([1, 2].map((n) => m.level(CPU, KIND, n).height), [1620, 1620]);
  // That a film needn't be so small says nothing about the setting it was made with.
  m.learn(CPU, KIND, { faster: true, height: 480 }, 2, 720);
  assert.equal(m.plenty(CPU, KIND, 2, 'height', 480), true);
  assert.deepEqual(m.level(CPU, KIND, 2), { faster: true, height: 720 });
});

test('each thing that is learned has a number of its own, also when all was forgotten in between', () => {
  const m = new SpeedMemory();
  const other = { ...KIND, hdr: true };
  const numbers = [m.latest(CPU, KIND)];
  const learn = () => {
    m.learn(CPU, KIND, { faster: true }, 1, 1080);
    numbers.push(m.latest(CPU, KIND));
  };
  learn();
  learn();
  m.clear();
  learn();
  assert.equal(new Set(numbers).size, 4, `${numbers}`);
  const before = m.latest(CPU, KIND);
  m.learn(CPU, other, { faster: true }, 1, 1080);
  m.learn('local:pci:1', KIND, { faster: true }, 1, 1080);
  m.plenty(CPU, KIND, 1, 'faster', 1080);
  assert.equal(m.latest(CPU, KIND), before, 'another kind of work, another device, and what is given back');
});

test('all of it can be forgotten, or what is known of one worker', () => {
  const m = new SpeedMemory();
  const devices = [CPU, 'worker:a:cpu', 'worker:a:pci:1', 'worker:ab:cpu'];
  for (const d of devices) m.learn(d, KIND, { faster: true }, 1, 1080);
  assert.equal(m.clear('worker:c:'), false);
  assert.equal(m.clear('worker:a:'), true);
  assert.deepEqual(devices.map((d) => m.level(d, KIND, 1).faster), [true, false, false, true]);
  assert.equal(m.clear(), true);
  assert.deepEqual(devices.map((d) => m.level(d, KIND, 1).faster), [false, false, false, false]);
  // Nothing is left of what was given back already.
  m.learn(CPU, KIND, { faster: true }, 1, 1080);
  m.plenty(CPU, KIND, 1, 'faster', 1080);
  assert.equal(m.clear(), false);
});

/* ------------------------------ what a film begins with ------------------------------ */

test('a film begins with the remembered size in its own proportions, and is told of the size that was too much', () => {
  const b = (remembered: number | null, height: number, source: { width: number | null; height: number | null }) => {
    const it = beginning(remembered, height, source);
    return it && [it.height, it.size, it.tooMuch, it.stepsDown];
  };
  assert.deepEqual(b(720, 1080, HD), [720, 720, 1080, 1]);
  assert.deepEqual(b(480, 1080, HD), [480, 480, 720, 2]);
  assert.deepEqual(b(720, 800, WIDE), [534, 720, 1080, 1]);
  assert.deepEqual(b(720, 1080, { width: 1440, height: 1080 }), [720, 720, 1080, 1]);
  assert.deepEqual(b(480, 720, HD), [480, 480, 720, 1], 'a quality picked by hand');
  assert.deepEqual(b(480, 576, { width: 720, height: 576 }), [480, 480, 576, 1]);
  assert.deepEqual(b(720, 1080, { width: null, height: null }), [720, 720, 1080, 1]);
  // Never more than two steps below its own size, nor less than 360 high.
  assert.deepEqual(b(360, 1080, HD), [480, 480, 540, 2]);
  assert.deepEqual(b(720, 2160, UHD), [960, 960, 1080, 2]);
  assert.deepEqual(b(640, 2160, UHD), [960, 960, 1440, 2], 'the size that it begins with can\'t be the one that was too much');
  assert.deepEqual(b(480, 800, WIDE), [360, 480, 720, 2]);
  assert.deepEqual(b(360, 480, { width: 1280, height: 480 }), [360, 540, 720, 1]);
  // Nothing to make smaller, or as good as nothing.
  for (const [remembered, height, source] of [[null, 1080, HD], [720, 720, HD], [720, 480, HD], [1080, 1080, HD], [720, 720, { width: 1332, height: 720 }], [360, 360, HD], [360, 360, WIDE]] as const) {
    assert.equal(beginning(remembered, height, source), null, `${remembered}, ${height}`);
  }
});

test('in Auto the larger sizes go, by the same rule; one always stays', () => {
  const rungs = (...heights: number[]) => heights.map((height, id) => ({ id, height }));
  const cut = (heights: number[], remembered: number, source: { width: number; height: number }) => {
    const it = cutToSize(rungs(...heights), remembered, source);
    return it && [it.ladder.map((r) => [r.id, r.height]), it.begins.size, it.begins.tooMuch, it.begins.stepsDown, it.above.height];
  };
  assert.deepEqual(cut([1080, 720, 480, 360], 720, HD), [[[1, 720], [2, 480], [3, 360]], 720, 1080, 1, 1080]);
  assert.deepEqual(cut([1080, 720, 480, 360], 480, HD), [[[2, 480], [3, 360]], 480, 720, 2, 720]);
  assert.deepEqual(cut([1080, 720, 480, 360], 360, HD), [[[2, 480], [3, 360]], 480, 540, 2, 720], 'no more than two steps');
  assert.deepEqual(cut([1080, 720], 480, HD), [[[1, 720]], 720, 1080, 1, 1080], 'the lowest stays');
  // 1728x720 and 1152x480 are 972 and 648 by their width.
  assert.deepEqual(cut([720, 480, 360], 720, WIDE), [[[1, 480], [2, 360]], 640, 972, 1, 720]);
  assert.equal(cut([720, 480, 360], 720, HD), null);
  assert.equal(cut([480], 360, HD), null);
  // Without a size between the remembered one and two steps down, the smallest above that stays, although it is larger.
  const big = [2160, 1440, 1080, 720];
  assert.deepEqual(cut(big, 1440, UHD), [[[1, 1440], [2, 1080], [3, 720]], 1440, 2160, 1, 2160]);
  for (const [remembered, tooMuch] of [[960, 1440], [720, 1620], [360, 1620]]) assert.deepEqual(cut(big, remembered, UHD), [[[2, 1080], [3, 720]], 1080, tooMuch, 2, 1440], `4K, ${remembered}`);
  assert.deepEqual(cut([1440, 1080, 720, 480], 640, { width: 2560, height: 1440 }), [[[2, 720], [3, 480]], 720, 960, 2, 1080]);
  // 3456x1440, 2592x1080, 1728x720 and 1152x480.
  assert.deepEqual(cut([1440, 1080, 720, 480], 720, { width: 3840, height: 1600 }), [[[2, 720], [3, 480]], 960, 1080, 2, 1080]);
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
          const own = pictureSize(ladder[0].height!, source);
          assert.ok(it.stepsDown >= 1 && it.stepsDown <= 2, what);
          assert.ok(it.size * 1.06 >= (own * 4) / 9, what);
        }
        if (!auto) continue;
        assert.deepEqual(auto.ladder, ladder.slice(-auto.ladder.length));
        assert.ok(ladder.slice(0, -auto.ladder.length).includes(auto.above), 'what was too much is one of those that went');
      }
    }
  }
  assert.ok(shortened > 1000, `${shortened}`);
});

test('whatever its shape and its sizes, a few films with plenty to spare are enough until one begins at its own size again', () => {
  let most = 0;
  for (let width = 640; width <= 4096; width += 64) {
    for (const height of [width / 2.4, width / 2.35, width / 2, width / 1.9, width / 1.868, width / 1.85, (width * 9) / 16, (width * 3) / 4, (width * 16) / 9].map(Math.round)) {
      const source = { width, height };
      for (const sourceKbps of [900, 1600, 2500, 4500, 9000, 40_000]) {
        const ladder = buildLadder({ sourceWidth: width, sourceHeight: height, sourceKbps, capKbps: Infinity, maxHeight: null, audioKbps: 192 });
        for (const auto of ladder.length > 1 ? [true, false] : [false]) {
          const memory = new SpeedMemory();
          memory.learn(CPU, KIND, { height: 360 }, 1, 480);
          let films = 0;
          for (; films < 20; films++) {
            const known = memory.level(CPU, KIND, 1).height;
            const it = auto ? cutToSize(ladder, known, source)?.begins : beginning(known, ladder[0].height!, source);
            if (!it) break;
            memory.plenty(CPU, KIND, 1, 'height', cleanSize(pictureSize(it.height, source)));
          }
          assert.ok(films <= 2, `${auto ? 'Auto' : 'one quality'}: ${width}x${height}, ${ladder.map((r) => r.height)}: ${films}, ${memory.level(CPU, KIND, 1).height}`);
          most = Math.max(most, films);
        }
      }
    }
  }
  assert.equal(most, 2);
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

const FASTER = { faster: true } as const;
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
  assert.match(said(job, LEARNED)[1], /: superfast, needed at 1080, and no larger than 720 \(local:cpu, h264, 1 running\)$/);
  assert.deepEqual(known(1, CPU, { ...KIND, above1080: true }), NOTHING);
});

for (const [what, o, card, faster] of [
  ['with the faster setting', { ...FASTER }, false, true], ['with that, and its size can\'t change now', { ...FASTER, ...FMP4, preset: 'medium' }, false, true],
  ['on a graphics card', { ...FASTER }, true, false], ['with a setting that is as fast already', { ...FASTER, ...QUICKEST }, false, false],
] as [string, Partial<TranscodeOptions>, boolean, boolean][]) {
  test(`a film that is lowered while it runs ${what}: ${faster ? 'both are' : 'only the size is'} remembered`, async () => {
    const runs = standIns();
    sharedDisk();
    // What it needs is known only for more than are running now.
    speedMemory.learn(CPU, KIND, FASTER, 3, 1080);
    const job = midFilm(short(), o);
    if (card) onCard(job);
    job.start(0);
    await playsOn(job, runs, 0, 0.9, 14);
    assert.deepEqual([known(1, card ? 'local:card' : CPU), said(job, LEARNED).length], [{ faster, height: 720 }, 1]);
    // (The setting for pictures up to the size that was too slow with it.)
    if (faster) assert.deepEqual([720, 1080].map((size) => speedMemory.plenty(CPU, KIND, 1, 'faster', size)), [false, true]);
  });
}

test('a picture that is hardly higher than the least one: that one is remembered', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, sourceWidth: 658, sourceHeight: 370 });
  job.start(0);
  await playsOn(job, runs, 0, 0.8);
  assert.deepEqual([sizes(runs), known().height], [[[0, 'superfast', 0], [6, 'superfast', 360]], 360]);
  assert.match(said(job, LEARNED)[0], /: no larger than 360 \(/);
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
    await w.put('list', listOf(Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => [i, 4]))));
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

/** So many parts show whether a film has plenty to spare. (Its first one isn't measured.) */
const ENOUGH = PLENTY_S / 4 + 1;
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

test('three films with the faster setting: what one of them leaves to the others while it stands still is no reason to forget it', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  speedMemory.learn(CPU, KIND, FASTER, 3, 1080);
  const a = atWork(runs, FASTER);
  // It gets so far ahead of its player that it is paused.
  while (!a.run.sent.length) await sideBySide([a], 1, 2, false);
  const [b, c] = [1, 2].map(() => atWork(runs, FASTER));
  await sideBySide([b, c], ENOUGH + 5, 2);
  assert.deepEqual([a.run.sent, known(3).faster], [['SIGSTOP'], true], 'they reach 2x, but only because of that');
  await a.job.waitForSegment(a.next - 1);
  assert.deepEqual(a.run.sent, ['SIGSTOP', 'SIGCONT']);
  await sideBySide([a, b, c], ENOUGH - 2, 2);
  assert.equal(known(3).faster, true, 'all three at once, but not for long enough');
  await sideBySide([a, b, c], 4, 2);
  assert.deepEqual(known(9), NOTHING);
  assert.equal([a, b, c].flatMap((f) => said(f.job, FORGOTTEN)).length, 1);
});

test('a third film joins two that run at 2x: that says nothing about three', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, FASTER, 3, 1080);
  const [a, b] = [1, 2].map(() => atWork(runs, FASTER));
  await sideBySide([a, b], ENOUGH + 5, 2);
  assert.equal(known(3).faster, true, 'nor do two');
  const c = atWork(runs, FASTER);
  await sideBySide([a, b, c], ENOUGH - 2, 2);
  assert.equal(known(3).faster, true, 'not measured for long enough');
  await sideBySide([a, b, c], 4, 2);
  assert.equal(known(3).faster, false);
});

/** Whoever watches such a film: `begun` is how much of the part in work is made, `asked` the next part to ask for, `at` where the viewer is (s). */
const viewer = (runs: Converter[], o: Partial<TranscodeOptions>) => ({ ...atWork(runs, o), begun: 0, asked: 0, at: 0 });
type Viewer = ReturnType<typeof viewer>;
/**
 * They watch for half a second. Their players keep a minute of film in hand, so each converter is paused when it is far enough ahead of its
 * player, and goes on when it is needed. `speed`: of a film, with so many at work.
 */
async function watchOn(viewers: Viewer[], speed: (v: Viewer, working: number) => number) {
  const working = viewers.filter(({ run }) => run.sent.at(-1) !== 'SIGSTOP');
  for (const v of working) {
    v.begun += speed(v, working.length) / 2;
    for (; v.begun >= 4; v.begun -= 4) v.run.part(v.job, v.next++);
  }
  pass(500);
  for (const v of viewers) {
    if (v.at < v.next * 4) v.at += 0.5;
    if (v.asked <= v.next && v.asked * 4 < v.at + 60) asksFor(v.job, v.asked++);
  }
  await sleep(0);
}
/** Two viewers, the second one two minutes after the first. `speed`: of each film, alone at work and with the other one. This ends when something is given back. */
async function watchedTogether(runs: Converter[], o: Partial<TranscodeOptions>, speed: [alone: number, together: number], minutes: number) {
  const viewers: Viewer[] = [];
  const before = known(2);
  for (let sec = 0; sec < minutes * 60 && isDeepStrictEqual(known(2), before); sec += 0.5) {
    if (sec === 0 || sec === 120) viewers.push(viewer(runs, o));
    await watchOn(viewers, (_, working) => speed[working - 1]);
  }
  return viewers;
}

const SMALLER = { ...QUICKEST, smaller: beginning(720, 1080, HD)! };
for (const [what, level, o, speed, left] of [
  ['the size, at 3x', { height: 720 }, SMALLER, [5, 3], { faster: false, height: 1080 }],
  ['the faster setting, at 2.6x', FASTER, FASTER, [4, 2.6], NOTHING],
  ['the size, at 2.2x but quick enough alone', { height: 720 }, SMALLER, [6, 2.2], { faster: false, height: 720 }],
  ['the faster setting, at 1.5x but quick enough alone', FASTER, FASTER, [4, 1.5], { faster: true, height: null }],
] as [string, Partial<Level>, Partial<TranscodeOptions>, [number, number], Level][]) {
  const forgotten = !isDeepStrictEqual(left, { faster: false, height: null, ...level });
  test(`two films that are paused and go on by themselves, the second one two minutes later: ${what}: ${forgotten ? 'given back' : 'still remembered'}`, async () => {
    const runs = standIns();
    conversionTest.pause = 'signals';
    speedMemory.learn(CPU, KIND, level, 2, 1080);
    const viewers = await watchedTogether(runs, o, speed, 25);
    // They are never at work side by side for five minutes of film on end: a pause lies in between. What counts is what they
    // made side by side, all of it together, and nothing of what one of them made alone.
    const pauses = viewers.map(({ run }) => run.sent.filter((s) => s === 'SIGSTOP').length);
    assert.ok(Math.min(...pauses) > 1, `paused ${pauses} times`);
    const measured = viewers.map(({ job }) => spare(job).measured);
    assert.ok(measured.some(({ film }) => film >= PLENTY_S), `measured ${measured.map(({ film }) => film)} s`);
    for (const m of measured) if (m.film >= PLENTY_S) assert.equal(m.speed.toFixed(1), speed[1].toFixed(1));
    assert.deepEqual([known(2), viewers.flatMap(({ job }) => said(job, FORGOTTEN)).length, runs.length], [left, forgotten ? 1 : 0, 2]);
  });
}

test('a part is measured when the same ones were at work for the whole of it, not when something changed in the middle', async () => {
  const film = atWork(standIns(), QUICKEST);
  /** Makes a part, during which these things happen. How much film is measured then? */
  const part = async (...happens: (() => unknown)[]) => {
    pass(1000);
    for (const it of happens) {
      it();
      pass(1000);
    }
    film.run.part(film.job, film.next);
    allLook();
    await film.job.waitForSegment(film.next++);
    return spare(film.job).measured.film;
  };
  assert.deepEqual([await part(), await part(), await part()], [0, 4, 8]);
  let [works, over] = [true, () => {}];
  cleanup.push(() => over());
  assert.deepEqual([await part(() => over = otherConversion(CPU, () => works)), await part()], [0, 4], 'another one begins');
  assert.deepEqual([await part(() => works = false, () => works = true), await part()], [4, 8], 'it stands still for a moment');
  assert.deepEqual([await part(over), await part()], [0, 4], 'it is over');
});

for (const [what, o, speed, forgotten] of [
  ['a film of that size at 1.7x', {}, 1.7, true], ['at 1.5x', {}, 1.5, false], ['a smaller one', { maxHeight: 720 }, 2.4, false],
  ['one with a slower setting of its own at 1.7x', { preset: 'medium' }, 1.7, false], ['that one at 4.5x', { preset: 'medium' }, 4.5, true],
] as [string, Partial<TranscodeOptions>, number, boolean][]) {
  test(`the faster setting, and ${what}: ${forgotten ? 'forgotten' : 'still remembered'}`, async () => {
    const runs = standIns();
    speedMemory.learn(CPU, KIND, FASTER, 1, 1080);
    const film = atWork(runs, { ...FASTER, ...o });
    await sideBySide([film], ENOUGH + 5, speed);
    assert.deepEqual([known().faster, said(film.job, FORGOTTEN).length], [!forgotten, forgotten ? 1 : 0]);
    if (forgotten) assert.match(said(film.job, FORGOTTEN)[0], new RegExp(`Conversion ${film.job.id}: plenty to spare \\(${speed.toFixed(2)}x over 300 s\\), so the next films needn't begin with superfast \\(local:cpu, h264, 1 running\\)$`));
  });
}

test('a film that began smaller than it is and has plenty to spare: the next ones begin one step larger, and it stays as it is', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { faster: true, height: 480 }, 1, 1080);
  const smaller = beginning(480, 1080, HD)!;
  const film = atWork(runs, { ...FASTER, smaller });
  assert.deepEqual(sizes(runs), [[0, 'superfast', 480]]);
  await sideBySide([film], ENOUGH + 5, 2.3);
  assert.equal(known().height, 480);
  await sideBySide([film], 60, 4);
  assert.deepEqual([known(), runs.length, film.job.info!.height], [{ faster: true, height: 720 }, 1, 480]);
  assert.equal(said(film.job, FORGOTTEN).length, 1);
  assert.match(said(film.job, FORGOTTEN)[0], /: plenty to spare \(2\.50x over 396 s\), so the next films may begin larger than 480: 720 \(local:cpu, h264, 1 running\)$/);
  const next = atWork(runs, { ...FASTER, smaller: beginning(720, 1080, HD)! });
  film.job.stop();
  await sideBySide([next], ENOUGH, 3);
  assert.deepEqual(known(), { faster: true, height: 1080 });
});

test('a wide film gives back clean sizes, not those of its rounded pictures', async () => {
  const runs = standIns();
  for (const [remembered, made, left] of [[720, 534, 1080], [480, 360, 720], [360, 360, 720]]) {
    speedMemory.learn(CPU, KIND, { height: remembered }, 1, 1080);
    const film = atWork(runs, { ...QUICKEST, sourceWidth: 1920, sourceHeight: 800, smaller: beginning(remembered, 800, WIDE)! });
    await sideBySide([film], ENOUGH, 10);
    assert.deepEqual([runs.at(-1)!.height, known().height], [made, left]);
    film.job.stop();
    speedMemory.clear();
  }
});

test('a 720p film with plenty to spare at 480 has shown that 720 is fine, and nothing about a 1080p one', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 480 }, 1, 720);
  const film = atWork(runs, { ...QUICKEST, sourceWidth: 1280, sourceHeight: 720, smaller: beginning(480, 720, HD)! });
  await sideBySide([film], ENOUGH, 10);
  assert.deepEqual([known().height, beginning(known().height, 720, HD), beginning(known().height, 1080, HD)!.height], [720, null, 720]);
});

test('a film is as fast as all of it was: an easy opening doesn\'t count for the rest, nor do ten minutes of easy credits', async () => {
  // With FFmpeg 8.1.3 on one core: a logo on black and a hard, grainy scene, in superfast, at 1080 and at 720.
  for (const [easy, hard, level, o] of [[4.21, 1.03, { faster: true, height: null }, {}], [6.49, 1.42, { faster: true, height: 720 }, { smaller: beginning(720, 1080, HD)! }]] as const) {
    const runs = standIns();
    speedMemory.learn(CPU, KIND, level, 1, 1080);
    const film = atWork(runs, { ...FASTER, ...o });
    for (const [parts, speed] of [[12, easy], [300, hard], [150, easy]]) {
      await sideBySide([film], parts, speed);
      assert.deepEqual([known(), said(film.job, FORGOTTEN)], [level, []], `${speed}x`);
    }
    film.job.stop();
    speedMemory.clear();
  }
});

test('quick all the way: that is known once five minutes of film are measured, and not before', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { faster: true, height: 720 }, 1, 1080);
  const film = atWork(runs, { ...FASTER, smaller: beginning(720, 1080, HD)! });
  await sideBySide([film], ENOUGH - 1, 10);
  assert.equal(known().height, 720);
  await sideBySide([film], 1, 10);
  assert.deepEqual([known(), PLENTY_S], [{ faster: true, height: 1080 }, 300]);
});

test('what a film measured before something was learned there can\'t undo that, not even while it stands still', async () => {
  const runs = standIns();
  sharedDisk();
  conversionTest.pause = 'signals';
  const a = atWork(runs, { ...FASTER, preset: 'medium' });
  // Another film, which can't change its setting: it goes on in the same way when it has found out that it should have.
  const b = atWork(runs, { ...FMP4, preset: 'medium' });
  await sideBySide([a, b], ENOUGH, 4.2);
  // It gets so far ahead of its player that it is paused.
  for (let n = 0; n < 200 && !a.run.sent.length; n++) {
    pass(4000 / 4.2);
    for (const f of [a, b]) f.run.part(f.job, f.next++);
    allLook();
    await b.job.waitForSegment(b.next - 1);
  }
  Object.assign(b.job.opts.film!, { hand: short() });
  b.next = await playsOn(b.job, [b.run], b.next, 0.7, 8);
  assert.deepEqual([a.run.sent, runs.length, said(b.job, LEARNED).length], [['SIGSTOP'], 2, 1]);
  assert.deepEqual([known(2).faster, said(a.job, FORGOTTEN)], [true, []]);
  // Only what it measures from now on can.
  await a.job.waitForSegment(a.next - 1);
  await sideBySide([a, b], ENOUGH - 2, 4.2);
  assert.equal(known(2).faster, true);
  await sideBySide([a, b], 3, 4.2);
  assert.equal(known(2).faster, false);
});

test('nor can what the film itself measured before it learned that', async () => {
  const runs = standIns();
  sharedDisk();
  const job = watched(short(), { ...QUICKEST, maxHeight: null, bitrate: 8000, adaptive: true, smaller: beginning(720, 1080, HD)! });
  job.start(0);
  // (Nothing is known any more, so there is nothing to give back.)
  await sideBySide([{ job, run: runs[0], next: 0 }], 400, 10);
  await playsOn(job, runs, 400, 0.8, 60);
  assert.deepEqual([known(), said(job, LEARNED).length, said(job, FORGOTTEN)], [{ faster: false, height: 480 }, 1, []]);
});

test('a film gives back one thing, the size or the setting: the next one could be too slow with both', async () => {
  const runs = standIns();
  for (const [speeds, left] of [[[2.7, 2], { faster: true, height: 720 }], [[2, 8], { faster: false, height: 480 }]] as const) {
    speedMemory.learn(CPU, KIND, { faster: true, height: 480 }, 1, 480);
    const film = atWork(runs, { ...FASTER, smaller: beginning(480, 1080, HD)! });
    for (const speed of speeds) await sideBySide([film], ENOUGH + 5, speed);
    assert.deepEqual(known(), left);
    film.job.stop();
    speedMemory.clear();
  }
});

test('a picture that is as small for another reason says nothing about the remembered size, one that is larger only since it began two steps down does', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 360 }, 1, 480);
  const picked = atWork(runs, { ...QUICKEST, maxHeight: 480 });
  await sideBySide([picked], ENOUGH + 5, 5);
  picked.job.stop();
  assert.equal(known().height, 360);
  const big = atWork(runs, { ...QUICKEST, smaller: beginning(360, 1080, HD)! });
  assert.equal(runs.at(-1)!.height, 480);
  await sideBySide([big], ENOUGH, 5);
  assert.equal(known().height, 720);
});

test('a film that was lowered once more since it began gives nothing back', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, smaller: beginning(720, 1080, HD)! });
  job.start(0);
  const n = await playsOn(job, runs, 0, 0.8);
  assert.deepEqual([runs.at(-1)!.height, known().height], [480, 480]);
  await sideBySide([{ job, run: runs.at(-1)!, next: n }], ENOUGH + 5, 10);
  assert.equal(known().height, 480);
});

test('its own pauses are no reason to begin again: they aren\'t measured', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  speedMemory.learn(CPU, KIND, FASTER, 1, 1080);
  const film = atWork(runs, FASTER);
  await sideBySide([film], ENOUGH - 2, 2);
  film.job.hold(0);
  allLook();
  pass(60_000);
  film.job.release();
  assert.deepEqual([film.run.sent, known().faster], [['SIGSTOP', 'SIGCONT'], true]);
  await sideBySide([film], 2, 2);
  assert.equal(known().faster, false);
});

test('with no-keep-up nothing is forgotten', async () => {
  conversionTest.keepUp = false;
  const runs = standIns();
  speedMemory.learn(CPU, KIND, FASTER, 1, 1080);
  await sideBySide([atWork(runs, FASTER)], ENOUGH + 5, 5);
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
/** The first `parts` parts of a film, by whichever run is the latest then, each at the speed that this gives for it. Its player waits for each. */
async function madeAt(job: Job, runs: Converter[], parts: number, speed: (n: number, run: Converter) => number) {
  for (let n = 0; n < parts; ) {
    const run = runs.at(-1)!;
    asksFor(job, n);
    pass(4000 / speed(n, run));
    await sleep(1);
    await settled(job);
    if (runs.at(-1) !== run) continue;
    run.part(job, n);
    allLook();
    await job.waitForSegment(n++);
  }
}
/** What the log says about that. */
const cleared = () => recentLogLines(5000).filter((l) => /is forgotten: /.test(l));
/** Forgotten with a line in the log about the reason, and without one when there was nothing. */
function forgets(clears: () => void, why: RegExp) {
  const before = cleared().length;
  clears();
  const lines = cleared().slice(before);
  assert.equal(lines.length, 1, `${lines}`);
  assert.match(lines[0], why);
  clears();
  assert.equal(cleared().length, before + 1, 'nothing was left to forget');
}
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
  const presets = ['fast', 'faster'];
  forgets(() => void updateSettings({ transcoding: { ...usualTranscoding, preset: presets.shift() } }), /What films have shown about speed is forgotten: the transcoding settings have changed$/);
  assert.deepEqual([known().faster, told, getSettings().transcoding.preset], [false, 2, 'faster']);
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
    await sideBySide(both, ENOUGH + 5, 3);
    assert.deepEqual(known(2), { faster, height });
  });
}

test('a new hardware test: everything is forgotten; one from before that is loaded: nothing', () => {
  cleanup.push(() => setDetectReport(null));
  setDetectReport(report);
  learnAll(CPU, 'worker:a:cpu');
  loadDetectReport();
  assert.deepEqual([known().faster, known(1, 'worker:a:cpu').faster], [true, true]);
  forgets(() => setDetectReport(report), /What films have shown about speed is forgotten: there was a new hardware test$/);
  assert.deepEqual([known().faster, known(1, 'worker:a:cpu').faster], [false, false]);
});

test('a worker\'s new report: what is known of that worker is forgotten', () => {
  const [a, b] = ['A', 'B'].map((name) => reg.createWorker(`Report ${name}`).worker.id);
  cleanup.push(() => [a, b].forEach((id) => reg.deleteWorker(id)));
  const devices = [CPU, `worker:${a}:cpu`, `worker:${b}:cpu`];
  learnAll(...devices);
  forgets(() => reg.saveReport(a, report), /What films have shown about speed on worker Report A is forgotten: it has sent a new report$/);
  assert.deepEqual(devices.map((d) => known(1, d).faster), [true, false, true]);
});

test('a worker that connects again sends the report it has: only another one makes what is known of it old', () => {
  const { id } = reg.createWorker('Report again').worker;
  cleanup.push(() => reg.deleteWorker(id));
  const device = `worker:${id}:cpu`;
  const first = { ...report, ranAt: '2026-12-25T05:00:00.000Z' };
  /** As it comes in from the worker. */
  const sends = (r: object) => reg.saveReport(id, reg.normaliseReport(JSON.parse(JSON.stringify(r)))!);
  sends(first);
  learnAll(device);
  const lines = cleared().length;
  for (let i = 0; i < 3; i++) sends(first);
  assert.deepEqual([known(1, device).faster, cleared().length], [true, lines]);
  const another = { ...first, ranAt: '2026-12-25T06:00:00.000Z' };
  forgets(() => sends(another), /on worker Report again is forgotten: it has sent a new report$/);
  learnAll(device);
  forgets(() => sends({ ...another, ffmpeg: { ...report.ffmpeg, encoders: ['h264_nvenc'] } }), /on worker Report again is forgotten: it has sent a new report$/);
});

/** What a hardware test says about a card. `hevc`: null when its turn hasn't come yet. */
const card = (deviceKey: string, hevc: boolean | null = true, more: object = {}) => {
  const waits = hevc === null;
  const test = (works: boolean) => (waits ? { works: false, error: 'not tested', fps: null, skipped: true } : { works, error: null, fps: 200 });
  return {
    id: deviceKey, hwAccel: 'nvenc', label: 'NVIDIA NVENC', device: null, gpuIndex: Number(deviceKey.split(':')[1]), deviceName: 'RTX 3060', deviceKey, available: true, works: !waits, error: waits ? 'not tested' : null,
    encode: { h264: { ...test(true), encoder: 'h264_nvenc' }, hevc: { ...test(!!hevc), encoder: 'hevc_nvenc' }, av1: { ...test(false), encoder: 'av1_nvenc' } },
    decode: null, tenBit: null, overlay: null, toneMapping: { path: null, tried: [] }, fps: waits ? null : 200, recommended: false, notes: [], ...(waits ? { incomplete: true } : {}), ...more,
  };
};
/** A worker with these cards, and films that have shown how fast they are. `sends`: a report of the same hardware test comes in. */
function workerWith(name: string, ...cards: object[]) {
  const { id } = reg.createWorker(name).worker;
  cleanup.push(() => reg.deleteWorker(id));
  const sends = (...methods: object[]) => reg.saveReport(id, reg.normaliseReport(JSON.parse(JSON.stringify({ ...report, ranAt: '2026-12-25T05:00:00.000Z', methods })))!);
  sends(...cards);
  const keys = ['nvidia:1', 'nvidia:10', 'cpu'];
  learnAll(...keys.map((key) => `worker:${id}:${key}`));
  return { sends, methods: () => reg.workerReport(id)!.methods, faster: () => keys.map((key) => known(1, `worker:${id}:${key}`).faster) };
}

test('a worker\'s report that differs in one card: only that card\'s figures go', () => {
  const w = workerWith('One card', card('nvidia:1'), card('nvidia:10'));
  // Another card may be the recommended one now, and have another number.
  w.sends(card('nvidia:1', true, { recommended: true }), card('nvidia:10', true, { id: 'nvenc:2', gpuIndex: 2 }));
  assert.deepEqual(w.faster(), [true, true, true]);
  forgets(() => w.sends(card('nvidia:1', false), card('nvidia:10')), /What films have shown about speed on worker One card \(nvidia:1\) is forgotten: it has a new test result$/);
  assert.deepEqual(w.faster(), [false, true, true]);
  // Its key isn't always known. Then it goes by its number, as films do.
  w.sends(card('nvidia:1', false), card('nvidia:10', true, { deviceKey: null }));
  assert.deepEqual(w.faster(), [false, true, true]);
  w.sends(card('nvidia:1', false), card('nvidia:10', false, { deviceKey: null }));
  assert.deepEqual(w.faster(), [false, false, true]);
});

test('a worker\'s card with another driver is another one, but not when its driver only wasn\'t known before', () => {
  const w = workerWith('Drivers', card('nvidia:1'), card('nvidia:10', true, { driverVersion: '1' }));
  w.sends(card('nvidia:1', true, { driverVersion: '1' }), card('nvidia:10', true, { driverVersion: '1' }));
  assert.deepEqual([w.faster(), w.methods().map((m) => m.driverVersion)], [[true, true, true], ['1', '1']]);
  // (Everything else that its test says is the same.)
  w.sends(card('nvidia:1', true, { driverVersion: '1' }), card('nvidia:10', true, { driverVersion: '2' }));
  assert.deepEqual(w.faster(), [true, false, true]);
});

test('a card that a worker hasn\'t tried yet keeps its result', () => {
  const w = workerWith('Waits', card('nvidia:1'), card('nvidia:10', false));
  const before = w.methods();
  w.sends(card('nvidia:1', null), card('nvidia:10', null), card('nvidia:3', null));
  assert.deepEqual(w.methods().slice(0, 2), before);
  assert.deepEqual([w.methods()[2].works, w.methods()[2].incomplete], [false, true], 'nothing is known of a new one');
  assert.deepEqual(w.faster(), [true, true, true]);
  // It has another number by now.
  w.sends(card('nvidia:1', null, { id: 'nvenc:2', gpuIndex: 2 }));
  assert.deepEqual(w.methods(), [{ ...before[0], id: 'nvenc:2', gpuIndex: 2 }]);
});

test('a new test of one card on this server: only what is known of that card is forgotten', () => {
  cleanup.push(() => setDetectReport(null));
  const keys = ['nvidia:1', 'nvidia:10', 'cpu'];
  learnAll(...keys.map((key) => `local:${key}`), 'worker:a:nvidia:1');
  setDetectReport(report, []);
  forgets(() => setDetectReport(report, ['nvidia:1']), /What films have shown about speed on nvidia:1 is forgotten: there was a new hardware test$/);
  assert.deepEqual([...keys.map((key) => known(1, `local:${key}`).faster), known(1, 'worker:a:nvidia:1').faster], [false, true, true, true]);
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
    /** A channel in H.264, whatever it comes in. */
    watch: async (id: string) => {
      const r = await app.inject({ method: 'POST', url: `/api/v1/livetv/channels/${id}/play`, headers, payload: { reencode: 'always', forceHls: true } });
      assert.equal(r.statusCode, 200, r.body);
      return r.json() as PlaybackInfo;
    },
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

test('a film is too slow at another computer, and nobody would do better: the next one there begins smaller and says which computer that was, one here begins as ever', async (t) => {
  const runs = standIns();
  sharedDisk();
  const pc = await helping('PC', [processor({ fullHd: 5 })]);
  thisServer(t, [processor({ fullHd: 0.5 })]);
  const d = device();
  const first = await d.play(title(), { midFilmSize: true });
  runsShort(first);
  const n = await getsOn(first.job, runs, [pc], 0, 0.7);
  await getsOn(first.job, runs, [pc], n, 0.7);
  assert.deepEqual(pc.sizes(first.job).map(([, ...how]) => how), [['veryfast', 0], ['superfast', 0], ['superfast', 720]]);
  const line = 'Starting at 720p: PC could not keep up at 1080p';
  for (const adaptive of [false, true]) {
    const next = await d.play(title(), { adaptive });
    assert.deepEqual([pc.sizes(next.job), lines(next)], [[[0, 'superfast', 720]], [[line], [line]]], `Auto: ${adaptive}`);
    assert.deepEqual(next.job.info!.notes, ['Faster setting used: PC could not keep up'], `Auto: ${adaptive}`);
  }
  setUse(pc.id, 'never');
  const here = await d.play(title());
  assert.deepEqual([sizes(runs), lines(here), here.job.info!.notes], [[[0, 'veryfast', 0]], [[], []], undefined]);
});

for (const adaptive of [false, true]) {
  test(`a provider that sends its film more slowly than it plays${adaptive ? ', in Auto' : ''}: the next film from this server's own disk begins as ever`, async () => {
    const runs = standIns();
    const files = sharedDisk();
    const d = device();
    const o = adaptive ? { adaptive } : { midFilmSize: true };
    const provided = await d.play(title({ path: null, remote_url: 'http://127.0.0.1:9/film.mkv' }), o);
    assert.equal(provided.job.opts.input, 'http://127.0.0.1:9/film.mkv');
    runsShort(provided);
    const n = await playsOn(provided.job, runs, 0, 0.85);
    await playsOn(provided.job, runs, n, 0.85, 30);
    assert.deepEqual([runs.map((r) => r.preset), files.asked, known()], [['veryfast', 'superfast'], 0, NOTHING]);
    assert.deepEqual([said(provided.job, LEARNED), said(provided.job, /not passed on to the next films: it comes from an address/).length], [[], 1]);
    const own = await d.play(title(), o);
    assert.deepEqual([sizes(runs).at(-1)!.slice(0, 2), own.job.info!.height, own.job.info!.notes, lines(own)], [[0, 'veryfast'], 1080, undefined, [[], []]]);
    if (adaptive) assert.deepEqual(own.info.renditions!.map((r) => r.height), [1080, 720, 480, 360]);
  });
}

test('a film from an address with plenty to spare has shown what this server manages, as any other', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
  const it = await device().play(title({ path: null, remote_url: 'http://127.0.0.1:9/film.mkv' }));
  assert.deepEqual([sizes(runs).at(-1), lines(it)], [[0, 'veryfast', 720], [[LINE], [LINE]]]);
  await playsOn(it.job, runs, 0, 3, PLENTY_S / 4 + 2);
  assert.deepEqual([known(), said(it.job, FORGOTTEN).length], [{ faster: false, height: 1080 }, 1]);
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

test('the remembered speed is looked up for the machine that gets the film', async () => {
  cleanup.push(() => {
    setDetectReport(null);
    updateSettings({ transcoding: { ...usualTranscoding, mode: 'basic', targets: [], preferredCodecs: ['h264'], allowHevcEncoding: false } });
  });
  const cards = [1, 2].map((place) => ({ id: `card-${place}`, enabled: true, hwAccel: 'nvenc' as const, deviceKey: `pci:${place}`, gpuIndex: place }));
  const processor = { id: 'processor', enabled: true, hwAccel: 'none' as const, conditions: { codecs: ['hevc' as const] } };
  // The first card makes no HEVC. So the film is in H.264, although its player and the second card could do better.
  setDetectReport({ ...report, methods: [card('pci:1', false), card('pci:2', true)] } as unknown as HwDetectReport);
  const hevc = { ...KIND, codec: 'hevc' } as const;
  const runs = standIns();
  // (A processor makes H.264 only. One that is there for HEVC films settles the form of this one, and then doesn't get it.)
  for (const [first, targets] of [['the card', cards], ['the processor', [processor, ...cards]]] as const) {
    updateSettings({ transcoding: {
      ...usualTranscoding, mode: 'advanced', balancing: 'priority', softwareFallback: true, preferredCodecs: ['hevc', 'h264'], allowHevcEncoding: true, targets: [...targets],
    } });
    // (Only now: other settings make it forget all that.)
    speedMemory.learn('local:pci:1', KIND, { height: 720 }, 1, 1080);
    for (const [device, kind] of [['local:pci:1', hevc], ['local:pci:2', hevc], ['local:pci:2', KIND], [CPU, KIND]] as const) speedMemory.learn(device, kind, { height: 480 }, 1, 720);
    for (const adaptive of [false, true]) {
      const it = await device().play(title(), { adaptive, deviceProfile: { ...deviceProfile, videoCodecs: ['hevc'] } });
      const { entry, info, opts } = it.job;
      assert.deepEqual([entry.physicalKey, info!.videoCodec, runs.at(-1)!.height, lines(it)], ['local:pci:1', 'h264_nvenc', 720, [[LINE], [LINE]]], `First in the list: ${first}. Auto: ${adaptive}`);
      assert.deepEqual(opts.form, { codec: 'h264', segmentType: 'mpegts' });
      nothingPlays();
    }
  }
});

/** The list has a worker's device that can carry one film and no second, and after that this server's processor. Answers the device's key. */
function oneAtTheAttic(t: TestContext, its = processor({ fullHd: 1.6 }), o: object = {}, conditions = {}) {
  const { id, entries } = helper(t, 'Attic', [its]);
  cleanup.push(() => updateSettings({ transcoding: { ...usualTranscoding, mode: 'basic', targets: [], preferredCodecs: ['h264'], allowHevcEncoding: false } }));
  updateSettings({ transcoding: {
    ...usualTranscoding, mode: 'advanced', balancing: 'priority', softwareFallback: true, ...o, targets: [{ id: 'attic', enabled: true, hwAccel: its.hwAccel, deviceKey: its.deviceKey, workerId: id, conditions }],
  } });
  return entries()[0].physicalKey;
}
const atTheAttic = () => jobLoad.view().entry('attic');

for (const adaptive of [false, true]) {
  test(`what a start replaces doesn't count at a worker that couldn't carry one more film${adaptive ? ', in Auto' : ''}`, async (t) => {
    standIns();
    oneAtTheAttic(t);
    const [d, another] = [device(), device()];
    const [one, two] = [title(), title()];
    const at = async (who: typeof d, film: string, o: Partial<PlaybackRequest> = {}) => (await who.play(film, { adaptive, ...o })).job.entry.entryId;
    assert.deepEqual([await at(d, one), await at(d, two), atTheAttic()], ['attic', 'attic', 1], 'the next film');
    const smaller = { adaptive: false, deviceProfile: { ...deviceProfile, maxBitrate: 3000 } };
    assert.deepEqual([await at(d, two, { startMs: 600_000 }), await at(d, two, smaller), atTheAttic()], ['attic', 'attic', 1], 'the same film from another place, and in another quality');
    await d.prepare(one, { adaptive });
    assert.deepEqual([await at(d, one), atTheAttic()], ['attic', 1], 'a prepared one');
    // Another player's film replaces nothing there.
    assert.deepEqual([await at(another, one), atTheAttic()], [SOFTWARE_ENTRY, 1]);
    if (!adaptive) return;
    const { session } = await d.play(two, { adaptive });
    void session.abr!.segment(1, 0).catch(() => {});
    assert.deepEqual([session.abr!.activeId, (session.abr!.activeJob as Job).entry.entryId], [1, 'attic'], 'the next quality');
  });
}

test('the next film begins in the form and at the level of the worker that had the last one', async (t) => {
  standIns();
  const key = oneAtTheAttic(t, theirCard({ fullHd: 1.6 }), { preferredCodecs: ['hevc', 'h264'], allowHevcEncoding: true }, { codecs: ['hevc'] });
  speedMemory.learn(key, { ...KIND, codec: 'hevc' }, { height: 720 }, 1, 1080);
  const d = device();
  for (const film of ['the first', 'the next']) {
    const it = await d.play(title(), { deviceProfile: { ...deviceProfile, videoCodecs: ['hevc'] } });
    const line = 'Starting at 720p: Attic could not keep up at 1080p';
    assert.deepEqual([it.job.entry.entryId, it.job.opts.form, lines(it)], ['attic', { codec: 'hevc', segmentType: 'fmp4' }, [[line], [line]]], film);
  }
});

test('a muted preview replaces no film, so what its device plays counts at a worker', async (t) => {
  standIns();
  oneAtTheAttic(t);
  const d = device();
  const trailer = title();
  db.run("UPDATE items SET type = 'video', parent_id = ?, extra = ? WHERE id = ?", title(), JSON.stringify({ extraType: 'trailer' }), trailer);
  const previewAt = async () => (await d.play(trailer, { preview: true })).job.entry.entryId;
  assert.deepEqual([await previewAt(), await previewAt(), atTheAttic()], ['attic', 'attic', 1], 'it replaces the last preview');
  stopAllSessions();
  await d.play(title());
  assert.deepEqual([await previewAt(), atTheAttic()], [SOFTWARE_ENTRY, 1]);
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
    [[1440, 1080, 720], 1, ['Starting at 1440p: this server could not keep up at 2160p']],
    [[1080, 720], 2, ['Starting at 1080p: this server could not keep up at 1440p']],
  ]);
});

test('in Auto each size gives back what it has shown itself: one step above it', async () => {
  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 720 }, 1, 1080);
  for (const [measuredBandwidth, made, left] of [[2500, 480, 720], [undefined, 720, 1080]] as const) {
    const it = await device().play(title(), { adaptive: true, measuredBandwidth });
    await sideBySide([{ job: it.job, run: runs.at(-1)!, next: 0 }], ENOUGH, 3);
    assert.deepEqual([runs.at(-1)!.height, known().height], [made, left]);
    nothingPlays();
  }
});

for (const [width, height, inAuto, inOne] of [
  // Three slow films, and then quick ones: how high each of them begins.
  [3840, 2160, [2160, 1440, 1080, 1080, 1440, 2160], [1080, 720, 480, 480, 720, 1080]],
  [2560, 1440, [1440, 720, 720, 720, 1080, 1440], [1080, 720, 480, 480, 720, 1080]],
  [3840, 1600, [1440, 720, 720, 720, 1080, 1440], [1080, 712, 480, 480, 712, 1080]],
  [1920, 800, [720, 480, 360, 360, 480, 720], [800, 534, 360, 360, 534, 800]],
  [1920, 960, [720, 480, 360, 360, 480, 720], [960, 640, 426, 426, 640, 960]],
  [1920, 1038, [720, 480, 360, 360, 480, 720], [1038, 692, 462, 462, 692, 1038]],
] as [number, number, number[], number[]][]) {
  for (const adaptive of [true, false]) {
    test(`${width}x${height}${adaptive ? ' in Auto' : ' in one quality'}: after slow films a few quick ones are enough until they begin at their own size again`, async () => {
      const runs = standIns();
      sharedDisk();
      const d = device();
      const id = title({ width, height, bitrate: 40_000 });
      const source = { width, height };
      const begins: number[] = [];
      let all: number[] = [];
      const playsNext = async () => {
        const it = await d.play(id, { adaptive });
        begins.push(it.job.info!.height!);
        if (adaptive) {
          const left = it.info.renditions!.map((r) => r.height!);
          if (!all.length) all = left;
          assert.deepEqual([left[0], left], [begins.at(-1), all.slice(-left.length)], 'one of the film\'s sizes');
        }
        const [own, now] = [begins[0], begins.at(-1)!].map((h) => pictureSize(h, source));
        assert.ok((it.job.opts.smaller?.stepsDown ?? 0) <= 2 && now * 1.06 >= (own * 4) / 9, `${begins}: no more than two steps`);
        return it;
      };
      for (let film = 0; film < 3; film++) {
        const it = await playsNext();
        runsShort(it);
        await madeAt(it.job, runs, 24, () => 0.8);
      }
      for (let film = 0; film < 8; film++) {
        const it = await playsNext();
        if (begins.at(-1) === begins[0]) break;
        await sideBySide([{ job: it.job, run: runs.at(-1)!, next: 0 }], ENOUGH, 10);
      }
      assert.deepEqual(begins, adaptive ? inAuto : inOne);
    });
  }
}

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

const portOf = (server: { address(): unknown }) => (server.address() as AddressInfo).port;
/** A server on this machine, until the end of the test; answers its port. */
async function serves(answer: http.RequestListener): Promise<number> {
  const server = http.createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return portOf(server);
}
/** This server's own address. */
async function ownAddress(): Promise<string> {
  if (!app.server.listening) await app.listen({ port: 0, host: '127.0.0.1' });
  return `http://127.0.0.1:${portOf(app.server)}`;
}
/** A film from an address that doesn't answer: its conversion runs until it is ended. */
const silentFilm = async (o = {}) => title({ path: null, remote_url: `http://127.0.0.1:${await serves(() => {})}/film.mkv`, ...o });
/** How many conversions the processor has to do. */
const running = () => conversionsOn(CPU, {}).running - 1;

test('a converted download takes its share of the processor, for as long as it runs', async () => {
  const id = await silentFilm();
  const { token } = issueToken(user.id, { deviceId: 'memory-download', deviceName: 'Memory', platform: 'ios' } as any);
  assert.equal(running(), 0);
  const download = http.get(`${await ownAddress()}/api/v1/stream/download/${id}?quality=720p`, { headers: { authorization: `Bearer ${token}` } });
  download.on('error', () => {});
  await until('the download to begin', () => running() === 1);
  download.destroy();
  await until('its end', () => running() === 0);
});

test('so does what a TV is sent with Play To, unless its picture is only copied', async () => {
  // A TV that agrees to everything, and says where it is told to play from.
  let address = '';
  const tv = await serves((req, res) => {
    let body = '';
    req.on('data', (d) => void (body += d)).on('end', () => {
      address = body.match(/<CurrentURI>([^<]+)/)?.[1] ?? address;
      res.setHeader('content-type', 'text/xml');
      res.end('<Envelope><Body/></Envelope>');
    });
  });
  setKv('renderers.settings', { enabled: true, mdns: false, allowPublicHosts: false, streamBaseUrl: null });
  const avTransport = { serviceType: 'urn:schemas-upnp-org:service:AVTransport:1', controlUrl: `http://127.0.0.1:${tv}/control` };
  const it = renderers._test.fromDescription({
    udn: 'uuid:memory-tv', friendlyName: 'TV', manufacturer: null, modelName: null, deviceType: 'MediaRenderer:1', iconUrl: null,
    avTransport, renderingControl: null, connectionManager: null, groupRenderingControl: null, isSonos: false, rinconId: null,
  }, false);
  renderers._test.upsert(it);
  cleanup.push(() => renderers._test.reset());
  const { token } = issueToken(user.id, { deviceId: 'memory-remote', deviceName: 'Memory', platform: 'ios' } as any);
  const server = await ownAddress();
  for (const [codec, counts] of [['hevc', 1], ['h264', 0]] as const) {
    const asked: string[] = [];
    const film = await serves((req) => void asked.push(req.url!));
    const itemId = await silentFilm({ video_codec: codec, remote_url: `http://127.0.0.1:${film}/film.mkv` });
    const r = await app.inject({ method: 'POST', url: `/api/v1/renderers/${it.id}/play`, headers: { authorization: `Bearer ${token}` }, payload: { itemId } });
    assert.deepEqual([r.statusCode, r.json().method], [200, 'transcode'], r.body);
    assert.equal(running(), 0, 'the TV hasn\'t asked for it yet');
    const plays = http.get(server + new URL(address.replaceAll('&amp;', '&')).pathname);
    plays.on('error', () => {});
    await until('the converter to ask for its film', () => asked.length > 0);
    assert.equal(running(), counts, codec);
    plays.destroy();
    await until('its end', () => running() === 0);
  }
});

test('a channel that is converted counts once, however many watch it, and no more for the film that its only viewer goes on to', async () => {
  const channel = path.join(tmp, 'channel.ts');
  const made = spawnSync(config.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-c:a', 'aac', '-f', 'mpegts', '-y', channel], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  // (It goes on after that, for all that anybody knows.)
  const port = await serves((_req, res) => void res.writeHead(200, { 'content-type': 'video/mp2t' }).write(fs.readFileSync(channel)));
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('memory-tv', 'TV', 'm3u', 'http://127.0.0.1:9/x.m3u', 1, 1, ?)", now);
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES ('memory-channel', 'memory-tv', '1', 'Channel', ?)", `http://127.0.0.1:${port}/1.ts`);
  const [a, b] = [device(), device()];
  const { sessionId } = await a.watch('memory-channel');
  const job = live.liveJobBySession.get(sessionId)!;
  cleanup.push(() => job.stop());
  const { shared } = getSession(sessionId)!;
  assert.deepEqual([shared?.jobId, shared?.viewers(), running()], [job.id, 1, 1]);
  assert.deepEqual(atWorkOn(CPU), { count: 1, live: true });
  await b.watch('memory-channel');
  assert.deepEqual([shared?.viewers(), running()], [2, 1]);

  const runs = standIns();
  speedMemory.learn(CPU, KIND, { height: 720 }, 2, 1080);
  await a.play(title());
  await b.play(title());
  assert.deepEqual(sizes(runs).map(([, , height]) => height), [720, 720], 'the other one still watches; and then the film of that one runs');
  nothingPlays();
  assert.equal(shared?.viewers(), 0);
  const again = await a.watch('memory-channel');
  assert.equal(live.liveJobBySession.get(again.sessionId), job, 'it was kept ready');
  await a.play(title());
  assert.equal(runs.at(-1)!.height, 0, 'nobody else watches');
  nothingPlays();
  assert.equal(shared?.viewers(), 0);
});

test('in Auto the line names sizes of the player\'s own list; in one quality those of the dashboard', async () => {
  standIns();
  for (const [o, remembered, inAuto, inOne] of [
    [WIDE, 720, '480p: this server could not keep up at 720p', '720p: this server could not keep up at 1080p'],
    [{ width: 1920, height: 960 }, 360, '360p: this server could not keep up at 480p', '480p: this server could not keep up at 540p'],
    [{ width: 1332, height: 720 }, 360, '360p: this server could not keep up at 480p', '360p: this server could not keep up at 480p'],
    [{ ...UHD, bitrate: 40_000 }, 720, '1080p: this server could not keep up at 1440p', '720p: this server could not keep up at 1080p'],
  ] as const) {
    speedMemory.learn(CPU, { ...KIND, above1080: 'bitrate' in o }, { height: remembered }, 1, 1080);
    const id = title(o);
    for (const [adaptive, line] of [[true, inAuto], [false, inOne]] as const) {
      const it = await device().play(id, { adaptive });
      assert.deepEqual(lines(it), [[`Starting at ${line}`], [`Starting at ${line}`]], `${o.width}x${o.height}`);
      nothingPlays();
    }
    speedMemory.clear();
  }
});

test('fMP4 with a slower setting: a film that needed the faster one after all, and a smaller picture, passes on both', async () => {
  setting({ preset: 'medium' });
  const runs = standIns();
  sharedDisk();
  const d = device();
  const film = () => d.play(title({}, 'eac3'), { deviceProfile: { ...deviceProfile, audioCodecs: ['aac', 'eac3'] } });
  const first = await film();
  runsShort(first);
  await playsOn(first.job, runs, 0, 0.7, 8);
  // Its beginning is easy for long enough to forget the setting, and then it gets hard.
  const second = await film();
  await sideBySide([{ job: second.job, run: runs.at(-1)!, next: 0 }], ENOUGH, 4.2);
  assert.deepEqual(known(), NOTHING);
  runsShort(second);
  await playsOn(second.job, runs, ENOUGH, 0.8, 60);
  assert.deepEqual(known(), { faster: true, height: 720 });
  await film();
  assert.deepEqual(sizes(runs), [[0, 'medium', 0], [0, 'superfast', 0], [0, 'superfast', 720]]);
});

/**
 * How fast this film is converted, by its scene, setting and height: about nine tenths of what FFmpeg 8.1.3 does on one core, so this
 * server is a little too slow for it.
 */
const SPEEDS: Record<'easy' | 'hard', Record<string, number>> = {
  easy: { 'superfast 0': 3.8, 'superfast 720': 5.8, 'superfast 480': 7, 'veryfast 0': 2.9, 'veryfast 720': 4.5, 'veryfast 480': 6 },
  hard: { 'superfast 0': 0.93, 'superfast 720': 1.28, 'superfast 480': 2, 'veryfast 0': 0.56, 'veryfast 720': 0.82, 'veryfast 480': 1.4 },
};
for (const [what, opening, credits] of [['an easy opening', 12, 0], ['easy credits', 0, 12], ['both', 12, 12]] as const) {
  test(`seven films one after the other, each with ${what}: from the second on all begin at the same level, and none has to change`, async () => {
    const runs = standIns();
    sharedDisk();
    const d = device();
    const all: unknown[] = [];
    for (let film = 0; film < 7; film++) {
      const it = await d.play(title(), { midFilmSize: true });
      runsShort(it);
      const first = runs.length - 1;
      await madeAt(it.job, runs, opening + 80 + credits, (n, { preset, height }) => SPEEDS[n < opening || n >= opening + 80 ? 'easy' : 'hard'][`${preset} ${height}`]);
      all.push(sizes(runs.slice(first)).map(([, ...how]) => how));
    }
    assert.deepEqual(all, [[['veryfast', 0], ['superfast', 0], ['superfast', 720]], ...Array.from({ length: 6 }, () => [['superfast', 720]])]);
  });
}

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

/* ------------------------- what films show of a device's speed ------------------------- */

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
