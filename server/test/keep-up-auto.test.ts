// A film in Auto on a server that is a little too slow: what its player is told about the converter with each part, and what the
// next films learn when it goes on with a smaller size before the server has done anything. The player chooses the size itself,
// always. The rules by themselves: keep-up.test.ts. With stand-in converters (film-stand-in.ts).
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONVERTER_HEADER, type ConverterWord, type PlaybackInfo, type PlaybackRequest } from '@mediamax/shared';
import { PLENTY_S, speedMemory, type WorkKind } from '../src/services/keepUp.ts';
import type { FilmFor } from '../src/services/room.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { Job } from './film-jobs.ts';
import type { Computer, Hand as PlayerHand } from './film-stand-in.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { RenditionManager, createRenditionManager } = await import('../src/services/abr.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { getSession, stopAllSessions, warmTuning } = await import('../src/services/playback.ts');
const { changeTargets, getSettings, updateSettings } = await import('../src/services/settings.ts');
const { disk } = await import('../src/services/readTest.ts');
const { littleInHand } = await import('../src/services/room.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { processor, thisServer } = await import('./computers.ts');
const { removeAll, sleep, until } = await import('./film-fake.ts');
const { FilmInHand } = await import('../src/services/filmInHand.ts');
const reg = await import('../src/services/workers/registry.ts');
const { FILM, FMP4, cleanup, said, sourceFile, workerJob } = await import('./film-jobs.ts');
const { BIG, Hand, QUICKEST, allLook, filmOf, helping, pass, settled, sharedDisk, short, sizes, standIns, time } = await import('./film-stand-in.ts');

const CPU = 'local:cpu';
const KIND: WorkKind = { codec: 'h264', above1080: false, hdr: false, burnIn: false };
const known = (device = CPU) => speedMemory.level(device, KIND, 1);
const NOTHING = { faster: false, height: null };
const ON_720 = { faster: false, height: 720 };
const LEARNED = /remembered for the next films/;
afterEach(() => speedMemory.clear());

const LADDER = [1080, 720, 480, 360].map((height, id) => ({ id, height, width: (height * 16) / 9, videoKbps: [8000, 4000, 1500, 720][id], bandwidth: [9, 4.5, 1.8, 1][id] * 1e6, label: `${height}p` }));
let films = 0;
/** A 1080p film in Auto, whose player has `hand` left. */
function auto(o: Partial<TranscodeOptions> = {}, hand: PlayerHand = short(), manager: Partial<ConstructorParameters<typeof RenditionManager>[0]> = {}) {
  const runs = standIns();
  const film: FilmFor = filmOf(hand);
  let m = createRenditionManager(`film-${process.pid}-word-${++films}`, { ...FILM, ...BIG, ...QUICKEST, sourceWidth: 1920, film, ...o }, LADDER, 0, 0, { otherEncoders: () => 0 });
  if (Object.keys(manager).length) {
    const { o: usual } = m;
    m.stop();
    runs.length = 0;
    m = new RenditionManager({ ...usual, ...manager });
  }
  cleanup.push(() => m.stop());
  const words: (ConverterWord | null)[] = [];
  let next = 0;
  /** The next parts, in this size and at this many times the film's speed. What was said with each of them. */
  const gets = async (id: number, count: number, speed: number, first = next) => {
    next = first;
    for (const end = next + count; next < end; next++) {
      const part = m.segment(id, next);
      const job = m.activeJob as Job;
      await settled(job);
      pass(4000 / speed);
      await settled(job);
      runs.at(-1)!.part(job, next);
      allLook();
      await part;
      words.push(m.converterWord(id));
    }
    return words.splice(0);
  };
  return { m, runs, film, gets, job: () => m.activeJob as Job };
}
/**
 * The same for a film at another computer, whose runs say that they wait for this: up to `most` parts, or until the film goes on elsewhere. What was
 * said with each part, and the next one.
 */
async function getsFrom(pc: Computer, { m }: ReturnType<typeof auto>, id: number, speed: number, waitsFor: 'network' | 'converter', { first = 0, most = 20 } = {}) {
  const words: (ConverterWord | null)[] = [];
  let next = first;
  while (next < first + most) {
    const part = m.segment(id, next);
    const job = m.activeJob as Job;
    if (next === first) pc.says(job, waitsFor);
    for (let gone = 0; gone < 4000 / speed && job.entry.workerId; gone += 500) {
      pass(500);
      await sleep(1);
    }
    if (!job.entry.workerId) break;
    await pc.part(job, next++);
    allLook();
    if (!job.entry.workerId) break;
    await part;
    words.push(m.converterWord(id));
  }
  return { words, next };
}
/** The disk's answer has come, if it was asked. */
const answered = () => sleep(20);

/* --------------------------------- what the next films learn -------------------------------- */

test('the player leaves 1080p after three parts at 0.9x: the next films begin with 720p, and that is said once', async () => {
  const files = sharedDisk();
  const it = auto();
  await it.gets(0, 3, 0.9);
  const left = it.job();
  assert.deepEqual([known(), files.asked], [NOTHING, 0], 'the server alone hasn\'t seen enough');
  await it.gets(1, 1, 2);
  await answered();
  assert.deepEqual([known(), files.asked, files.open], [ON_720, 1, 0]);
  assert.equal(said(left, LEARNED).length, 1);
  assert.match(said(left, /left this size/)[0], /its player left this size while the converter was slower than the film \(0\.90x over 8 s\): smaller picture \(720p\) from the next film on$/);
  assert.deepEqual(sizes(it.runs), [[0, 'superfast', 0], [3, 'superfast', 720]], 'the server itself changes nothing');
});

test('with the faster setting still to come the next films begin with that, and keep their size', async () => {
  const files = sharedDisk();
  const it = auto({ preset: undefined });
  await it.gets(0, 3, 0.9);
  await it.gets(1, 1, 2);
  await answered();
  assert.deepEqual([known(), files.asked], [{ faster: true, height: null }, 0]);
});

test('one size further down: that one was too much as well', async () => {
  sharedDisk();
  const it = auto();
  await it.gets(0, 3, 0.8);
  await it.gets(1, 3, 0.9);
  await it.gets(2, 1, 2);
  await answered();
  assert.deepEqual(known(), { faster: false, height: 480 });
});

for (const [what, o, hand, speeds, to] of [
  ['its converter keeps up, so it is the connection that is slow', {}, short(), [1.05, 1.05, 1.05, 1.05], 1],
  ['only one part has been measured', {}, short(), [0.9, 0.9], 1],
  ['it still has 12 s in hand', {}, new Hand(12), [0.9, 0.9, 0.9], 1],
  ['the film comes from an address', { input: 'http://127.0.0.1:9/film.mkv' }, short(), [0.9, 0.9, 0.9], 1],
  ['the same with the faster setting still to come', { input: 'http://127.0.0.1:9/film.mkv', preset: undefined }, short(), [0.9, 0.9, 0.9], 1],
  ['the converter has caught up', {}, short(), [0.9, 0.9, 0.9, 3], 1],
] as [string, Partial<TranscodeOptions>, PlayerHand, number[], number][]) {
  test(`the player goes to a smaller size, but ${what}: nothing is learned`, async () => {
    const files = sharedDisk();
    const it = auto(o, hand);
    for (const speed of speeds) await it.gets(0, 1, speed);
    await it.gets(to, 1, 2);
    await answered();
    assert.deepEqual([known(), files.asked], [NOTHING, 0]);
  });
}

test('after a pause the converter is well ahead: a player that goes to a smaller size then teaches nothing, however slow it was', async () => {
  const files = sharedDisk();
  const it = auto();
  assert.deepEqual(await it.gets(0, 3, 0.9), [null, null, 'slow']);
  for (let n = 3; n < 12; n++) {
    pass(4000 / 0.9);
    it.runs.at(-1)!.part(it.job(), n);
    allLook();
  }
  // Those are all finished, so its connection is what it waits for.
  assert.deepEqual(await it.gets(0, 2, 100), [null, null]);
  const words = it.gets(1, 1, 2);
  await answered();
  assert.deepEqual([known(), files.asked], [NOTHING, 0]);
  await words;
});

test('a player with enough in hand throws most of it away for the smaller size: what it had counts, not what is left', async () => {
  const files = sharedDisk();
  for (const [secondsInHand, learned] of [[25, NOTHING], [6, ON_720]] as const) {
    const hand = new FilmInHand(4000, 0);
    const it = auto({}, hand as unknown as PlayerHand);
    await it.gets(0, 3, 0.9);
    const now = filmTiming.now();
    hand.sent(0, 40_000);
    hand.position(40_000 - secondsInHand * 1000, false, 1, now);
    // As partAsked does with the request.
    hand.changed(Math.max(12_000, 40_000 - secondsInHand * 1000 + 4000), now);
    assert.equal(littleInHand(hand.value(now)), true);
    await it.gets(1, 1, 2);
    await answered();
    assert.deepEqual(known(), learned, `${secondsInHand} s`);
    it.m.stop();
  }
  assert.equal(files.asked, 1);
});

test('in fMP4 the player asks for the header of the smaller size first: what it has by then counts, not what it had at its last skip', async () => {
  sharedDisk();
  for (const [atTheSkip, atTheEnd, learned] of [[3, 25, NOTHING], [25, 6, ON_720]] as const) {
    const hand = new FilmInHand(4000, 0);
    const it = auto({ ...FMP4 }, hand as unknown as PlayerHand);
    hand.sent(0, 40_000);
    hand.position(40_000 - atTheSkip * 1000, false, 1, filmTiming.now());
    hand.changed(40_000, filmTiming.now());
    await it.gets(0, 3, 0.9);
    const left = it.job();
    hand.sent(0, 40_000);
    hand.position(40_000 - atTheEnd * 1000, false, 1, filmTiming.now());
    it.m.init(1).catch(() => {});
    assert.notEqual(it.job(), left);
    await answered();
    assert.deepEqual(known(), learned, `${atTheEnd} s`);
    it.m.stop();
  }
});

test('the size that was left had plenty to spare before the server got busy, and nobody learns anything: it stays too much', async () => {
  sharedDisk();
  const it = auto();
  const { transcoding } = getSettings();
  cleanup.push(() => updateSettings({ transcoding }));
  updateSettings({ transcoding: { ...transcoding, preset: 'fast' } });
  await it.gets(0, 250, 10);
  assert.equal((await it.gets(0, 45, 0.9)).at(-1), 'slow');
  assert.deepEqual(new Set(await it.gets(1, 3, 1.2)), new Set([null]));
  assert.deepEqual(known(), NOTHING);
});

test('a player that never says where it is: its leaving counts', async () => {
  sharedDisk();
  const it = auto({}, new Hand(null, false));
  await it.gets(0, 3, 0.9);
  await it.gets(1, 1, 2);
  await answered();
  assert.deepEqual(known(), ON_720);
});

test('going up teaches nothing, nor does leaving with no-keep-up', async () => {
  sharedDisk();
  const up = auto();
  await up.gets(1, 3, 0.9);
  await up.gets(0, 1, 2);
  await answered();
  assert.deepEqual(known(), NOTHING);
  up.m.stop();
  conversionTest.keepUp = false;
  const it = auto();
  assert.deepEqual(await it.gets(0, 3, 0.9), [null, null, null]);
  await it.gets(1, 1, 2);
  await answered();
  assert.deepEqual(known(), NOTHING);
});

test('the file can\'t be read fast enough: nothing is learned, and a larger size may be tried again', async () => {
  const files = sharedDisk();
  files.mbps = 0.05;
  const it = auto();
  await it.gets(0, 3, 0.9);
  const left = it.job();
  await it.gets(1, 1, 2);
  await until('the disk\'s answer', () => said(left, /reading/).length > 0, 3000);
  assert.deepEqual([known(), await it.gets(1, 1, 2)], [NOTHING, ['free']]);
});

test('the transcoding settings have changed since the film began: nothing is learned', async () => {
  sharedDisk();
  const it = auto({ preset: undefined });
  const { transcoding } = getSettings();
  cleanup.push(() => updateSettings({ transcoding }));
  updateSettings({ transcoding: { ...transcoding, preset: 'fast' } });
  await it.gets(0, 3, 0.9);
  await it.gets(1, 1, 2);
  await answered();
  assert.deepEqual(known(), NOTHING);
});

test('the transcoding settings have changed since the film began, but before this size did: nothing is learned from that either', async () => {
  sharedDisk();
  const it = auto();
  await it.gets(0, 1, 2);
  const { transcoding } = getSettings();
  cleanup.push(() => updateSettings({ transcoding }));
  updateSettings({ transcoding: { ...transcoding, preset: 'fast' } });
  await it.gets(1, 3, 0.9);
  const left = it.job();
  await it.gets(2, 1, 2);
  await answered();
  assert.deepEqual([known(), said(left, /not passed on to the next films: the transcoding settings have changed since it began/).length], [NOTHING, 1]);
});

/** This server itself changes the list of Advanced mode: a computer's device comes in. */
function deviceComesIn() {
  changeTargets((list) => [...list, { id: 'its-card', enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:1', workerId: 'garage' }]);
  assert.equal(getSettings().transcoding.targets!.length, 1);
  cleanup.push(() => changeTargets(() => []));
}

test('a computer\'s device has come onto the list of Advanced mode since the film began: the next films learn from it as ever', async () => {
  sharedDisk();
  const it = auto();
  await it.gets(0, 3, 0.9);
  const left = it.job();
  deviceComesIn();
  await it.gets(1, 1, 2);
  await answered();
  assert.deepEqual([known(), said(left, LEARNED).length, said(left, /not passed on to the next films/).length], [ON_720, 1, 0]);
});

test('the same with a size that began only after the device had come in', async () => {
  sharedDisk();
  const it = auto();
  await it.gets(0, 1, 2);
  deviceComesIn();
  await it.gets(1, 3, 0.9);
  const left = it.job();
  await it.gets(2, 1, 2);
  await answered();
  assert.deepEqual([known(), said(left, LEARNED).length, said(left, /not passed on to the next films/).length], [{ faster: false, height: 480 }, 1, 0]);
});

test('a computer\'s device has come in, and the smaller size has plenty to spare: the next films may begin larger again', async () => {
  sharedDisk();
  const it = auto();
  await it.gets(0, 3, 0.9);
  deviceComesIn();
  await it.gets(1, 1, 3);
  await answered();
  assert.deepEqual(known(), ON_720);
  // (A run's first part isn't measured.)
  await it.gets(1, PLENTY_S / 4 + 1, 3);
  assert.deepEqual([known(), said(it.job(), /plenty to spare/).length], [{ faster: false, height: 1080 }, 1]);
});

test('on a worker that doesn\'t say what it waits for nothing is learned, since the connection to it can be slow', async () => {
  const files = sharedDisk();
  standIns();
  const w = await workerJob('auto-worker', { ...BIG, ...QUICKEST, adaptive: true, film: filmOf(short()) });
  w.job.start(0);
  for (let n = 0; n < 4; n++) {
    const part = w.job.waitForSegment(n);
    pass(4000 / 0.8);
    await w.put(n, 'a part'.padEnd(300));
    allLook();
    await part;
  }
  assert.equal(w.job.converterWord(null), null);
  w.job.leftForSmaller();
  await answered();
  assert.deepEqual([known('worker:auto-worker'), files.asked], [NOTHING, 0]);
});

test('the line to its worker is what is slow: the player isn\'t told that help is coming, nor that a larger size may be tried', async () => {
  for (const [waitsFor, word] of [['network', null], ['converter', 'helping']] as const) {
    standIns();
    const name = `auto-${waitsFor}`;
    const w = await workerJob(name, { ...BIG, adaptive: true, film: filmOf(short()) }, { runs: [] });
    w.job.start(0);
    reg.onWorkerMessage(w.worker.id, { type: 'job.alive', jobId: w.starts()[0].jobId, waitsFor });
    for (let n = 0; n < 3; n++) {
      const part = w.job.waitForSegment(n);
      pass(4000 / 0.8);
      await w.put(n, 'a part'.padEnd(300));
      allLook();
      await part;
    }
    assert.equal(w.job.converterWord(1440), word, waitsFor);
  }
});

test('a card that takes one film at a time: the size that is left is stopped at once, and the next films learn of it all the same', async () => {
  const files = sharedDisk();
  const it = auto({}, short(), { maxActive: 1 });
  await it.gets(0, 3, 0.9);
  const left = it.job();
  // The disk answers only after that.
  let answer!: () => void;
  files.hang = new Promise((resolve) => answer = resolve);
  const part = it.m.segment(1, 3);
  part.catch(() => {});
  assert.deepEqual([left.killed, known()], [true, NOTHING]);
  answer();
  await answered();
  assert.deepEqual([known(), files.open], [ON_720, 0]);
});

test('a share that doesn\'t answer: nothing is learned from that, and nobody waits for it', async () => {
  const files = sharedDisk();
  files.hang = new Promise(() => {});
  disk.now = () => performance.now();
  const usual = disk.ms;
  disk.ms = 30;
  cleanup.push(() => { disk.ms = usual; });
  const it = auto({ input: sourceFile() });
  await it.gets(0, 3, 0.9);
  await it.gets(1, 1, 2);
  await sleep(80);
  assert.deepEqual(known(), NOTHING);
});

/* ------------------------------------- the word ------------------------------------ */

test('nothing faster is left: slow with the second measured part, and in the smaller size nothing until there is plenty to spare', async () => {
  sharedDisk();
  const it = auto();
  assert.deepEqual(await it.gets(0, 4, 0.9), [null, null, 'slow', 'slow']);
  await it.gets(1, 1, 3);
  await answered();
  // (A run's first part isn't measured.)
  const enough = PLENTY_S / 4;
  assert.deepEqual(new Set(await it.gets(1, enough - 1, 3)), new Set([null]));
  assert.deepEqual(known(), ON_720);
  assert.deepEqual(await it.gets(1, 2, 3).then((w) => w.at(-1)), 'free');
  assert.deepEqual([known(), said(it.job(), /plenty to spare/).length], [{ faster: false, height: 1080 }, 1], 'for the next films as well');
});

test('only a little too slow, at 0.95x: the player is told before that is sure; the next films learn nothing, and it may try again', async () => {
  const files = sharedDisk();
  const it = auto();
  assert.deepEqual(await it.gets(0, 3, 0.95), [null, null, 'slow']);
  assert.deepEqual(await it.gets(1, 3, 1.3), ['free', 'free', 'free']);
  await answered();
  assert.deepEqual([known(), files.asked], [NOTHING, 0]);
});

test('not so much to spare: the larger size stays too much', async () => {
  sharedDisk();
  const it = auto();
  await it.gets(0, 3, 0.9);
  assert.deepEqual(new Set(await it.gets(1, PLENTY_S / 4 + 5, 2.2)), new Set([null]));
  assert.deepEqual(known(), ON_720);
});

test('the next films only learn the faster setting, which can\'t come in this one: the larger size stays too much all the same', async () => {
  sharedDisk();
  const it = auto({ ...FMP4, preset: 'medium' });
  await it.gets(0, 3, 0.9);
  assert.deepEqual(new Set(await it.gets(1, PLENTY_S / 4, 3)), new Set([null]));
  assert.deepEqual(known(), { faster: true, height: null });
  assert.equal((await it.gets(1, 2, 3)).at(-1), 'free', 'until there is plenty to spare');
});

test('the faster setting: help is on its way until it has come and 8 s are measured with it', async () => {
  sharedDisk();
  const it = auto({ preset: undefined });
  const said = await it.gets(0, 5, 0.9);
  assert.deepEqual(said, [null, null, 'helping', 'helping', 'helping']);
  assert.deepEqual(sizes(it.runs).map(([, preset]) => preset), ['veryfast', 'superfast']);
  const after = await it.gets(0, 6, 1.3);
  assert.equal(after[0], 'helping');
  assert.deepEqual([after.at(-1), after.includes('slow')], [null, false]);
});

test('with the faster setting it is still too slow: then that is said', async () => {
  sharedDisk();
  const it = auto({ preset: undefined });
  const words = await it.gets(0, 9, 0.8);
  assert.equal(words.at(-1), 'slow');
  assert.deepEqual(words.filter((w, i) => w !== words[i - 1]), [null, 'helping', 'slow']);
});

test('fMP4 with a slower setting, which can\'t change in this film: slow', async () => {
  sharedDisk();
  const it = auto({ ...FMP4, preset: 'medium' });
  assert.equal(it.job().segmentType, 'fmp4');
  assert.deepEqual((await it.gets(0, 4, 0.8)).slice(-2), ['slow', 'slow']);
});

test('a converter that keeps up: only that a larger size is fine, and not in the largest', async () => {
  const it = auto();
  assert.deepEqual(new Set(await it.gets(0, 20, 1.05)), new Set([null]));
  assert.deepEqual(new Set(await it.gets(1, 20, 1.05)), new Set(['free']));
  assert.deepEqual(known(), NOTHING);
});

for (const [waitsFor, what] of [['converter', 'a slow helper'], ['network', 'a helper with a slow line']] as const) {
  test(`Auto on ${what}: the player waits, and the film moves in its size`, async (t) => {
    sharedDisk();
    const its = processor({ fullHd: 5 });
    const pc = await helping('PC', [its]);
    thisServer(t, [processor({ fullHd: 2.5 })]);
    const it = auto();
    const job = it.job();
    assert.equal(job.entry.workerId, pc.id);
    const { words, next: n } = await getsFrom(pc, it, 0, 0.8, waitsFor);
    assert.deepEqual([it.job() === job, job.entry.workerId, pc.starts().length], [true, null, 1]);
    // (A run's first part isn't measured, and one says nothing yet.)
    assert.deepEqual(words.slice(0, 4), [null, null, 'helping', 'helping']);
    assert.ok(!words.includes('slow'));
    assert.deepEqual(new Set(await it.gets(0, 6, 1.3, n)), new Set([null]));
    assert.deepEqual([sizes(it.runs), job.info!.height, known(`worker:${pc.id}:cpu`)], [[[n, 'superfast', 0]], 1080, NOTHING]);
  });
}

for (const [waitsFor, what, word, learned, back] of [
  ['converter', 'a slow helper: the player is told so, and when it goes down a size the next films there begin with that', 'slow', ON_720, null],
  ['network', 'a helper with a slow line: nothing is said, learned or held against the larger size', null, NOTHING, 'free'],
] as const) {
  test(`Auto, nobody would do better than ${what}`, async (t) => {
    sharedDisk();
    const pc = await helping('PC', [processor({ fullHd: 5 })]);
    thisServer(t, [processor({ fullHd: 0.5 })]);
    const it = auto();
    assert.equal(it.job().entry.workerId, pc.id);
    const { words, next } = await getsFrom(pc, it, 0, 0.8, waitsFor, { most: 4 });
    assert.deepEqual(words, [null, null, word, word]);
    // It goes on with the next size, which that computer makes as well, and fast enough.
    const smaller = await getsFrom(pc, it, 1, 2, 'converter', { first: next, most: 4 });
    assert.deepEqual([it.job().entry.workerId, pc.sizes(it.job())], [pc.id, [[next, 'superfast', 720]]]);
    assert.deepEqual(new Set(smaller.words), new Set([back]));
    assert.deepEqual([known(`worker:${pc.id}:cpu`), known()], [learned, NOTHING]);
  });
}

const AT_PC = ['Faster setting used: PC could not keep up'];
test('a film in Auto begins with the faster setting, since another computer couldn\'t keep up: each quality says which one, wherever it is made', async () => {
  const it = auto({ preset: 'veryfast', faster: true, tooSlowAt: 'PC' });
  for (const id of [0, 1]) {
    await it.gets(id, 2, 2);
    assert.deepEqual([it.runs.length, it.runs.at(-1)!.preset, it.job().info!.notes], [id + 1, 'superfast', AT_PC]);
  }
});

test('a quality gets the faster setting, since another computer couldn\'t keep up: made anew it has that from the start, and still says which one', async (t) => {
  sharedDisk();
  const pc = await helping('PC', [processor({ fullHd: 5 })]);
  thisServer(t, [processor({ fullHd: 0.2 })]);
  const it = auto({ preset: 'veryfast' });
  const { next } = await getsFrom(pc, it, 0, 0.8, 'converter', { most: 6 });
  const before = it.job();
  assert.deepEqual([pc.sizes(before).map(([, preset]) => preset), before.info!.notes], [['veryfast', 'superfast'], AT_PC]);
  await getsFrom(pc, it, 1, 2, 'converter', { first: next, most: 2 });
  assert.equal(it.job().info!.notes, undefined, 'the other quality has its own');
  // The one that the player has left is stopped after a while.
  time.jumped += 9000;
  it.m.reapIdle();
  await getsFrom(pc, it, 0, 2, 'converter', { first: next + 2, most: 1 });
  assert.deepEqual([before.killed, pc.sizes(it.job()), it.job().info!.notes], [true, [[next + 2, 'superfast', 0]], AT_PC]);
});

test('Auto on a server that is too slow, and nobody is there who would do better: the player is told so, as without other computers', async (t) => {
  sharedDisk();
  const pc = await helping('PC', [processor({ fullHd: 0.5 })]);
  thisServer(t, [processor({ fullHd: 2.5 })]);
  const it = auto();
  assert.equal(it.job().entry.workerId, null);
  assert.deepEqual(await it.gets(0, 4, 0.9), [null, null, 'slow', 'slow']);
  assert.deepEqual(pc.starts(), []);
});

/* ----------------------------------- through the server ---------------------------------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-auto-'));
warmTuning.minIntervalMs = 0;
const user = await createUser({ username: 'auto', password: 'pw-123456', isAdmin: true });
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(tmp);
});
const now = new Date().toISOString();
db.insert('libraries', { id: 'auto-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let titles = 0;
function title(): string {
  const id = `auto-${++titles}`;
  const file = path.join(tmp, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('items', { id, library_id: 'auto-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: 7_200_000, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 12_000, hdr: 0, video_range: 'null', subs: '[]',
    width: 1920, height: 1080, video_codec: 'h264', audio: JSON.stringify([{ index: 1, codec: 'dts', language: 'eng', title: null, channels: 2, default: true, formatLabel: 'DTS' }]),
  });
  return id;
}
const { token } = issueToken(user.id, { deviceId: 'auto', deviceName: 'Auto', platform: 'web' } as any);
const headers = { authorization: `Bearer ${token}` };
async function plays(o: Partial<PlaybackRequest>) {
  const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${title()}`, headers, payload: { startMs: 0, deviceProfile: { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac'] }, ...o } });
  assert.equal(r.statusCode, 200, r.body);
  const info = r.json() as PlaybackInfo;
  const session = getSession(info.sessionId)!;
  Object.assign(session.job!.opts.film!, { hand: Object.assign(session.job!.opts.film!.hand, { value: () => 5000 }) });
  const get = (file: string) => app.inject({ url: `${info.url.split('?')[0].replace(/[^/]+$/, '')}${file}`, headers });
  return { info, session, get };
}
const wordOf = (r: { headers: Record<string, unknown> }) => r.headers[CONVERTER_HEADER.toLowerCase()];

test('the player gets the word with each part of a film in Auto, and the next film begins without the size it left', async () => {
  sharedDisk();
  const usual = getSettings().transcoding;
  cleanup.push(() => updateSettings({ transcoding: usual }));
  updateSettings({ transcoding: { ...usual, preset: 'superfast' } });
  const runs = standIns();
  const it = await plays({ adaptive: true });
  assert.deepEqual(it.info.renditions!.map((r) => r.height), [1080, 720, 480, 360]);
  const words: unknown[] = [];
  for (const [n, quality] of [0, 0, 0, 1].entries()) {
    const file = it.get(`r${quality}_seg${n}.ts`);
    await until('its run', () => runs.at(-1)!.height === (quality ? 720 : 0), 3000);
    pass(4000 / 0.9);
    runs.at(-1)!.part(it.session.abr!.activeJob as Job, n);
    allLook();
    const r = await file;
    assert.equal(r.statusCode, 200);
    words.push(wordOf(r));
  }
  assert.deepEqual(words, [undefined, undefined, 'slow', undefined]);
  for (const list of ['master.m3u8', 'r1.m3u8']) assert.equal(wordOf(await it.get(list)), undefined);
  assert.deepEqual((await plays({ adaptive: true })).info.renditions!.map((r) => r.height), [720, 480, 360]);
});

test('a film in one quality has no word: its size is the server\'s to change', async () => {
  const runs = standIns();
  const it = await plays({ adaptive: false });
  for (let n = 0; n < 4; n++) {
    const file = it.get(`seg${n}.ts`);
    await sleep(20);
    pass(4000 / 0.9);
    runs.at(-1)!.part(it.session.job!, n);
    allLook();
    const r = await file;
    assert.deepEqual([r.statusCode, wordOf(r)], [200, undefined]);
  }
});

test('a web app at another address can read the word', async () => {
  const r = await app.inject({ url: '/api/v1/system/info', headers: { origin: 'https://app.example.com' } });
  assert.match(String(r.headers['access-control-expose-headers']), new RegExp(CONVERTER_HEADER));
});
