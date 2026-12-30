// Making room with real jobs: who takes part, what a held conversion does, and what a session tells of its player.
// The converters are the fake one (fake-converter.mjs). The rule by itself: room.test.ts; with a real converter: room-converter.test.ts.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PlaybackInfo, PlaybackRequest } from '@mediamax/shared';
import type { FilmFor } from '../src/services/room.ts';
import type { FakeEnv } from './film-fake.ts';
import type { Job } from './film-jobs.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { RenditionManager } = await import('../src/services/abr.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { getSession, partAsked, stopAllSessions, stopSession, warmSlots, warmTuning } = await import('../src/services/playback.ts');
const { lookAtRoom, roomTried } = await import('../src/services/room.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { converterSpawn, filmTiming } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { PAUSE_WORDS, begins, listenedTo, removeAll, sleep, until } = await import('./film-fake.ts');
const { CARD, FILM, ask, cleanup, filmJob, onCard, said, stuckAfter, workerJob } = await import('./film-jobs.ts');

/* ---------------------------------- the jobs ---------------------------------- */

/** How long the clock has been put forward: 20 s are over at once. */
let forward = 0;
const clock = filmTiming.now;
const putForward = (ms: number) => {
  forward += ms;
  filmTiming.now = () => clock() + forward;
};
afterEach(() => {
  conversionTest.pause = null;
  // Nobody has used up anything when the next one begins. (film-jobs.ts has put the clock back.)
  putForward(120_000);
});

/** What the test says that a player has in hand, and how often it was asked. */
class Hand {
  asked = 0;
  constructor(public startedAt: number, public ms: number | null) {}
  value() {
    this.asked++;
    return this.ms;
  }
  nothingSent = false;
  next() { return null; }
}
type Who = Omit<FilmFor, 'hand'> & { hand: Hand };
/** Whose film it is: that of a new viewer, who began to watch so many seconds ago. */
let viewers = 0;
const who = (secondsAgo: number, inHand: number | null = null): Who => ({ viewer: `viewer-${++viewers}`, handCounts: true, midFilm: false, hand: new Hand(filmTiming.now() - secondsAgo * 1000, inHand === null ? null : inHand * 1000) });
const film = (w: Who, o = {}) => filmJob({ film: w as unknown as FilmFor, ...o });
/** One that has played for a while, and has so many parts already. */
async function watched(parts: number, runs: { fake: { parts: number[] } }, w = who(600)) {
  const job = film(w);
  job.start(0);
  await ask(job, 0);
  if (parts) await until(`part ${parts - 1}`, () => runs.fake.parts.includes(parts - 1));
  return job;
}
const room = (word: string) => recentLogLines(5000).filter((l) => l.includes('Room: ') && l.includes(word)).map((l) => l.slice(l.indexOf('Room: ')));

for (const way of ['keys', 'signals'] as const) {
  const [pause, goOn] = PAUSE_WORDS[way];

  test(`a film starts: the one that is 20 s ahead of its player stands still until the new one has its first 8 s (${way})`, async () => {
    const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 500, FAKE_PART_MS: 50, FAKE_SLOW_AT: '1:1500' }));
    conversionTest.pause = way;
    const far = await watched(5, f);
    assert.deepEqual(f.runs[0].sent, []);
    const it = film(who(0));
    it.start(0);
    assert.deepEqual(f.runs[0].sent, []);
    await sleep(0);
    assert.deepEqual(f.runs[0].sent, [pause], 'at once');
    await ask(it, 0);
    assert.deepEqual(f.runs[0].sent, [pause], 'also while its first part is played');
    await until('the end of it', () => f.runs[0].sent.length > 1);
    assert.ok(fs.existsSync(it.segmentPath(1)));
    assert.deepEqual([f.runs[0].sent, f.runs[1].sent, f.runs.length], [[pause, goOn], [], 2]);
    const [held, on] = room(far.id);
    assert.match(held, new RegExp(`^Room: ${far.id} is held for ${it.id} \\(\\d+ s ahead, unknown in hand\\)$`));
    assert.match(on, new RegExp(`^Room: ${far.id} is let go, held for ${it.id} until now \\(nobody needs room any more\\)$`));
    assert.equal(room(far.id).length, 2);
    assert.match(room(it.id)[0], new RegExp(`^Room: ${it.id} asks for it \\(0 s after a start, 0 s ahead, unknown in hand\\)$`));
    assert.deepEqual(said(far, /paused|goes on/), [], 'said once');
  });

  test(`held, and far ahead as well: it goes on only when neither is so any more (${way})`, async () => {
    const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 10 } : { FAKE_FIRST_MS: 60_000 }));
    conversionTest.pause = way;
    // (More may never come: from here on it is paused.)
    const far = await watched(45, f);
    await until('the pause', () => f.runs[0].sent.length > 0);
    assert.equal(said(far, /paused after part/).length, 1);
    const it = film(who(0));
    it.start(0);
    await sleep(600);
    assert.deepEqual([f.runs[0].sent, room(far.id)], [[pause], []], 'it has nothing to give');
    // Its player gets near: it would go on now.
    const newest = () => Math.max(...f.fake.parts);
    await sleep(100);
    await ask(far, newest() - 10);
    assert.deepEqual(f.runs[0].sent, [pause], 'without going on in between');
    assert.match(room(far.id)[0], new RegExp(`${far.id} is held for ${it.id}`));
    // The viewer goes back: far ahead again.
    await ask(far, 0);
    await until('the other reason', () => room(far.id).length === 2);
    assert.match(room(far.id)[1], /it stands still anyway/);
    it.stop();
    await sleep(0);
    assert.deepEqual(f.runs[0].sent, [pause]);
    await ask(far, newest() - 10);
    assert.deepEqual(f.runs[0].sent, [pause, goOn]);
  });
}

test('the film that asked is stopped, or its converter fails or can\'t be started: whoever was held goes on at once', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : run === 3 ? { FAKE_FIRST_MS: 500, FAKE_FAIL_AT: 0 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  const stopped = film(who(0));
  stopped.start(0);
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p']);
  stopped.stop();
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  const failing = film(who(0));
  failing.start(0);
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p']);
  await until('its end', () => f.fake.ends.some((e) => e.from === 0 && e.code));
  await until('the other to go on', () => f.runs[0].sent.length === 4, 1000);
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p', 'u']);
  assert.equal(failing.failed, null, 'it will be tried again when somebody asks');
  converterSpawn.run = (_file, args, o) => spawn(path.resolve('/no/such/converter'), args, o);
  const never = film(who(0));
  never.start(0);
  // (Before the system's answer: it looks like any other start.)
  lookAtRoom();
  await until('the end of that one', () => !!never.failed);
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p', 'u', 'p', 'u']);
});

test('a request waits all through a hold: with 60 s in hand its player doesn\'t notice, and nobody takes it for a run that is stuck', async () => {
  // (A run gets three times as long as its slowest part so far.)
  stuckAfter(1000, 10_000);
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 600 } : { FAKE_FIRST_MS: 3500, FAKE_PART_MS: 20 }));
  conversionTest.pause = 'keys';
  const w = who(600, 60);
  const other = await watched(1, f, w);
  const waiting = ask(other, 2);
  await sleep(50);
  const it = film(who(0));
  it.start(0);
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p']);
  await until('the key to be read', () => f.fake.keys.length === 1);
  await sleep(100);
  const made = f.fake.parts.length;
  await sleep(2700);
  assert.deepEqual([f.runs[0].sent, f.fake.parts.length, f.fake.parts.includes(2)], [['p'], made, false]);
  await ask(it, 1);
  assert.ok(await waiting > 3000);
  assert.deepEqual([f.runs[0].sent.slice(0, 2), f.runs.length, other.failed, other.info!.hwFallback], [['p', 'u'], 2, null, null]);
  assert.match(room(other.id)[0], /\(\d+ s ahead, 60 s in hand, a player waits for it\)/);
});

test('a new film gets the first 8 s ahead of its player: one more part that he takes doesn\'t hold the others again, the last one does', async () => {
  // Parts of 1 s. The new one stops at part 12: with that he decides how much is ahead of him.
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 20 } : { FAKE_FIRST_MS: 500, FAKE_PART_MS: 20, FAKE_HANG_AT: 12 }));
  conversionTest.pause = 'keys';
  const w = who(600);
  const far = film(w, { segmentSeconds: 1 });
  far.start(0);
  await ask(far, 0);
  await until('part 40', () => f.fake.parts.includes(40));
  const it = film(who(0), { segmentSeconds: 1 });
  it.start(0);
  await until('all there is of it', () => fs.existsSync(it.segmentPath(11)));
  await until('the other one to go on', () => f.runs[0].sent.length === 2);
  putForward(2000);
  // 8 to 4 s ahead of him.
  for (let n = 4; n <= 8; n++) await ask(it, n);
  lookAtRoom();
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  await ask(it, 9);
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p']);
});

for (const held of [true, false]) {
  test(`a graphics card that fails after a few seconds of work: ${held ? 'the time its film was held doesn\'t count, the next way is tried at once' : 'had it worked for all that time, the same card would be tried again'}`, async (t) => {
    const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 500, FAKE_FAIL_AT: 4 } : { FAKE_FIRST_MS: 60_000 }));
    conversionTest.pause = 'keys';
    const job = film(who(600, 60));
    onCard(job);
    job.start(0);
    await ask(job, 0);
    const it = film(who(0));
    onCard(it);
    if (held) {
      it.start(0);
      await until('the key to be read', () => f.fake.keys.length === 1);
      // Stopped before its program is there it would never be counted among the runs below.
      await until('the other film\'s program', () => f.fake.runs.length === 2);
      await sleep(100);
    }
    // 10.5 s go by: longer than the first seconds in which a failure is the card's fault.
    const now = Date.now;
    t.mock.method(Date, 'now', () => now() + 10_500);
    putForward(10_500);
    it.stop();
    await sleep(0);
    assert.deepEqual(f.runs[0].sent, held ? ['p', 'u'] : []);
    await until('the end of its run', () => f.fake.ends.some((e) => e.code));
    if (held) {
      await begins('the next one', f.fake, 3, 2000);
      assert.deepEqual([f.fake.runs[2].from, job.info!.hwAccel], [4, 'none']);
      assert.match(job.info!.hwFallback ?? '', /nvenc failed, used software: Conversion failed!/);
    } else {
      await until('what is made of it', () => said(job, /to be tried again when somebody waits/).length === 1);
      assert.deepEqual([f.runs.length, job.info!.hwAccel, job.info!.hwFallback], [1, 'nvenc', null]);
    }
  });
}

test('a converter that doesn\'t answer the key is still at work: it uses up nobody\'s 20 s, and gives no room', async () => {
  const f = listenedTo((run) => [{ FAKE_PART_MS: 100, FAKE_NO_KEYS: 1 }, { FAKE_FIRST_MS: 60_000 }, { FAKE_PART_MS: 50 }][run - 1]);
  conversionTest.pause = 'keys';
  await watched(5, f);
  const it = film(who(600, 5));
  it.start(0);
  const given = new AbortController();
  const waiting = assert.rejects(it.waitForSegment(0, undefined, given.signal), { code: 'segment_superseded' });
  const tried = () => roomTried(it.id, filmTiming.now());
  assert.deepEqual([f.runs[0].sent, tried()], [['p'], true]);
  await until('the key to be read', () => f.fake.keys.length === 1);
  const made = f.fake.parts.length;
  await sleep(500);
  assert.ok(f.fake.parts.length > made);
  putForward(25_000);
  lookAtRoom();
  assert.deepEqual([f.runs[0].sent, tried()], [['p'], true]);
  // One that knows the key.
  const other = film(who(600));
  other.start(0);
  await ask(other, 0);
  await until('4 of its parts', () => fs.existsSync(other.segmentPath(3)));
  lookAtRoom();
  assert.deepEqual([f.runs[2].sent, tried()], [['p'], true]);
  await until('its answer', () => !tried());
  given.abort();
  await waiting;
});

test('without film in hand a request ends the hold; so does whatever takes the film out of its player\'s hands', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const w = who(600);
  const far = await watched(6, f, w);
  const it = film(who(0));
  it.start(0);
  await until('the key to be read', () => f.fake.keys.length === 1);
  await sleep(100);
  const next = Math.max(...f.fake.parts) + 1;
  await ask(far, next);
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  // (Somebody who has just been let go is left alone for a moment.)
  putForward(2000);
  w.hand.ms = 30_000;
  const waiting = ask(far, next + 1);
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p']);
  w.hand.ms = 16_000;
  await waiting;
  assert.deepEqual(f.runs[0].sent.slice(0, 4), ['p', 'u', 'p', 'u']);
});

test('a request that has waited for 20 s gets its part, although another film still asks', async () => {
  const f = listenedTo(() => ({ FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const other = film(who(600, 60));
  other.start(0);
  const given = new AbortController();
  const waiting = assert.rejects(other.waitForSegment(0, undefined, given.signal), { code: 'segment_superseded' });
  putForward(15_000);
  const it = film(who(0));
  it.start(0);
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p']);
  putForward(4000);
  lookAtRoom();
  assert.deepEqual(f.runs[0].sent, ['p']);
  putForward(1100);
  lookAtRoom();
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  assert.match(room(other.id)[1], /a player has waited for it for 20 s/);
  assert.equal(roomTried(it.id, filmTiming.now()), true);
  given.abort();
  await waiting;
  lookAtRoom();
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  putForward(2000);
  lookAtRoom();
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p'], 'it has its answer, and 2 s have gone by');
});

test('a prepared film is held at once while somebody starts another; after Play it asks itself', async () => {
  const f = listenedTo(() => ({ FAKE_FIRST_MS: 1500, FAKE_PART_MS: 50 }));
  conversionTest.pause = 'keys';
  const it = film(who(0));
  it.start(0);
  const prepared = film(who(0));
  prepared.start(0);
  prepared.hold(2);
  await sleep(0);
  assert.deepEqual(f.runs.map((r) => r.sent), [[], ['p']]);
  assert.deepEqual(room(prepared.id).map((l) => l.replace(/.* is held for .* \(/, '(')), ['(nobody watches it)']);
  await sleep(600);
  assert.deepEqual(f.runs.map((r) => r.sent), [[], ['p']], 'a run without a part yet is held, not ended');
  prepared.release();
  await sleep(0);
  assert.deepEqual(f.runs.map((r) => r.sent), [[], ['p', 'u']]);
  assert.equal(room(`${prepared.id} asks`).length, 1);
});

test('a prepared film that has its first parts already is not held for anybody', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 20 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const prepared = film(who(0));
  prepared.start(0);
  prepared.hold(2);
  await until('the pause', () => f.runs[0].sent.length > 0);
  const it = film(who(0));
  it.start(0);
  await sleep(600);
  assert.deepEqual([f.runs[0].sent, room(prepared.id), roomTried(it.id, filmTiming.now())], [['p'], [], true]);
});

test('a quality that the player has left makes the parts that are still waited for, and is ended then: the one it plays never holds it', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const w = who(0);
  const one = await watched(6, f, w);
  const other = film(w);
  other.start(0);
  await sleep(600);
  assert.deepEqual(f.runs[0].sent, [], 'two qualities of one film');
  const next = Math.max(...f.fake.parts) + 1;
  const waiting = [next, next + 1, next + 2].map((n) => one.waitForSegment(n));
  one.setWanted(false);
  assert.deepEqual(f.runs[0].sent, []);
  await Promise.all(waiting);
  // Nobody waits for it any more, and its own job hasn't looked yet.
  lookAtRoom();
  await until('its end', () => said(one, /the player has left this quality/).length > 0);
  assert.deepEqual([f.runs[0].sent, room(one.id).filter((l) => l.includes('held'))], [['SIGKILL'], []]);
  assert.equal(room(`${other.id} asks`).length, 1);
});

test('another film doesn\'t hold such a quality either: it has its parts to make, and is over then', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 300 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const one = await watched(1, f);
  film(who(0)).start(0);
  const waiting = [2, 3].map((n) => one.waitForSegment(n));
  one.setWanted(false);
  await waiting[0];
  assert.deepEqual(f.runs[0].sent, []);
  await waiting[1];
  await until('its end', () => said(one, /the player has left this quality/).length > 0);
  assert.deepEqual([f.runs[0].sent.at(-1), f.runs[0].sent.includes('u')], ['SIGKILL', false]);
});

test('a job takes part from its first start until it is stopped: a dropped prepared one, and a quality that is not used any more', async () => {
  listenedTo();
  conversionTest.pause = 'keys';
  /** Whether it is asked how it is getting on. */
  const takesPart = (w: Who) => {
    const before = w.hand.asked;
    lookAtRoom();
    return w.hand.asked > before;
  };
  const w = who(0);
  const job = film(w);
  assert.equal(takesPart(w), false);
  job.start(0);
  job.hold(2);
  assert.equal(takesPart(w), true);
  job.stop();
  assert.equal(takesPart(w), false);

  const both = who(0);
  const jobs: Job[] = [];
  const abr = new RenditionManager({
    sessionId: 'room', ladder: [0, 1].map((id) => ({ id, height: 720, width: 1280, videoKbps: 4000, bandwidth: 5e6, label: `${id}` })), startRendition: 0, startSegment: 0,
    durationSec: FILM.durationSec!, segmentSeconds: 4, maxActive: 2, idleMs: 400, createJob: () => (jobs.push(film(both)), jobs.at(-1)!),
  });
  cleanup.push(() => abr.stop());
  await abr.segment(0, 0);
  await abr.segment(1, 1);
  await abr.segment(1, 2);
  const asked = () => {
    const before = both.hand.asked;
    lookAtRoom();
    return both.hand.asked - before;
  };
  await until('the first one to be stopped', () => jobs[0].killed, 5000);
  assert.deepEqual([jobs.length, jobs[1].killed, asked()], [2, false, 1]);
  abr.stop();
  assert.equal(asked(), 0);
});

test('where only one converter may run for a player, the old quality ends before the new one starts: whoever is held stays so', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 300, FAKE_PART_MS: 2000 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  const w = who(0);
  const abr = new RenditionManager({
    sessionId: 'one', ladder: [0, 1].map((id) => ({ id, height: 720, width: 1280, videoKbps: 4000, bandwidth: 5e6, label: `${id}` })), startRendition: 0, startSegment: 0,
    durationSec: FILM.durationSec!, segmentSeconds: 4, maxActive: 1, idleMs: 20_000, createJob: () => film(w),
  });
  cleanup.push(() => abr.stop());
  await abr.segment(0, 0);
  // (As partAsked notes it, before the manager hears of it.)
  w.hand.startedAt = filmTiming.now();
  await abr.segment(1, 1);
  assert.deepEqual(f.runs.map((r) => r.sent), [['p'], ['SIGKILL'], []]);
});

test('a job that is nobody\'s film takes no part: it neither asks nor gives', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 50 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const download = filmJob();
  download.start(0);
  await ask(download, 0);
  await until('part 6', () => f.fake.parts.includes(6));
  const it = film(who(0));
  it.start(0);
  await sleep(0);
  assert.deepEqual([f.runs[0].sent, roomTried(it.id, filmTiming.now()), roomTried(download.id, filmTiming.now())], [[], true, null]);
});

test('everything made that it can make, or a run that is over: nothing to hold', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 50 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const done = film(who(600), { durationSec: 40 });
  done.start(0);
  await ask(done, 0);
  await until('its last part', () => f.fake.parts.includes(9));
  const it = film(who(0));
  it.start(0);
  await sleep(600);
  assert.deepEqual([f.runs[0].sent.includes('p'), room(done.id)], [false, []]);
});

test('a film on a card isn\'t held for one on the processor or on another card of the same computer', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const other = film(who(600, 60));
  onCard(other);
  other.start(0);
  await ask(other, 0);
  const onProcessor = film(who(0));
  onProcessor.start(0);
  await sleep(0);
  assert.deepEqual([f.runs[0].sent, roomTried(onProcessor.id, filmTiming.now())], [[], true], 'it asks, and nobody there can give it any');
  // (The same kind of card, so only the card itself tells them apart.)
  const onOtherCard = film(who(0));
  Object.assign(onOtherCard, { chain: [{ ...CARD, entryId: 'card-2', physicalKey: 'local:card-2' }], hw: CARD.hw });
  onOtherCard.start(0);
  await sleep(0);
  assert.deepEqual([f.runs[0].sent, roomTried(onOtherCard.id, filmTiming.now())], [[], true], 'nor for one on another card');
  // It could give way: to one on its own card.
  const onSameCard = film(who(0));
  onCard(onSameCard);
  onSameCard.start(0);
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p']);
  onSameCard.stop();
  await sleep(0);
  assert.deepEqual([f.runs[0].sent, ...[onProcessor, onOtherCard].map((o) => roomTried(o.id, filmTiming.now()))], [['p', 'u'], true, true], 'the other two still ask');
});

test('workers: only films on the same device make room for each other; one that can\'t be paused doesn\'t', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  /** A film on a worker's processor that has 20 s ahead, and one that starts there; what the first one is sent. */
  const there = async (name: string, hello: { platform: string; version: string }) => {
    const sent: any[] = [];
    const w = await workerJob(name, { film: who(600) as unknown as FilmFor });
    const connect = (m: unknown) => void sent.push(m);
    reg.attach(w.worker.id, { type: 'hello', host: 'h', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', ...hello }, connect, () => {});
    cleanup.push(() => reg.detach(w.worker.id, connect));
    const it = film(who(0));
    Object.assign(it, { chain: (w.job as unknown as { chain: unknown[] }).chain });
    w.job.start(0);
    for (let n = 0; n < 6; n++) fs.writeFileSync(w.job.segmentPath(n), `part ${n}`);
    await ask(w.job, 0);
    const local = film(who(0));
    local.start(0);
    await sleep(0);
    const signals = () => sent.filter((m) => m.type === 'job.signal').map((m) => m.signal);
    assert.deepEqual([f.runs[0].sent.at(-1), signals()], ['p', []], 'one that starts on this server');
    local.stop();
    await sleep(0);
    assert.equal(f.runs[0].sent.at(-1), 'u');
    // (It asks until the end.)
    const onItsCard = film(who(0));
    Object.assign(onItsCard, { chain: [{ ...CARD, workerId: w.worker.id, physicalKey: `worker:${name}:card` }], hw: CARD.hw });
    onItsCard.start(0);
    await sleep(0);
    assert.deepEqual([w.job.busy, signals(), roomTried(onItsCard.id, filmTiming.now())], [true, [], true], 'one that starts on the worker\'s card');
    it.start(0);
    await sleep(0);
    assert.equal(f.runs[0].sent.at(-1), 'u');
    const during = signals();
    it.stop();
    await sleep(0);
    return [during, signals().filter((s) => s !== 'SIGKILL')];
  };
  assert.deepEqual(await there('Attic', { platform: 'linux', version: '1.0.40' }), [['SIGSTOP'], ['SIGSTOP', 'SIGCONT']]);
  assert.deepEqual(await there('Study', { platform: 'win32', version: '1.0.57-beta.1' }), [['SIGSTOP'], ['SIGSTOP', 'SIGCONT']]);
  assert.deepEqual(await there('Cellar', { platform: 'win32', version: '1.0.56' }), [[], []]);
});

/** So long after its start that a film no longer asks because of that, and with nothing used up of its viewer's 20 s. */
const longAgo = () => {
  putForward(20_000);
  lookAtRoom();
  putForward(60_000);
  lookAtRoom();
};

/* --------------------------------- the sessions --------------------------------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-room-'));
updateSettings({ transcoding: { segmentSeconds: 4, maxConcurrent: 100, hwAccel: 'none' } as any });
warmTuning.minIntervalMs = 0;
const user = await createUser({ username: 'room', password: 'pw-123456', isAdmin: true });
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(tmp);
});
afterEach(() => {
  stopAllSessions();
  for (const e of warmSlots.entries()) warmSlots.drop(e.device);
});

const now = new Date().toISOString();
db.insert('libraries', { id: 'room-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** A film, a song or a trailer that has to be converted. Nothing reads it: the converter is a fake one. */
function title(type: 'movie' | 'track' | 'trailer' = 'movie'): string {
  const id = `room-${++films}`;
  const file = path.join(tmp, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('items', {
    id, library_id: 'room-lib', type: type === 'trailer' ? 'video' : type, title: 'Film', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now,
    ...(type === 'trailer' ? { parent_id: title(), extra: '{"extraType":"trailer"}' } : {}),
  });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: 7_200_000, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 12_000, hdr: 0, video_range: 'null', subs: '[]',
    ...(type === 'track' ? {} : { width: 1920, height: 1080, video_codec: 'h264' }),
    audio: JSON.stringify([{ index: 1, codec: 'dts', language: 'eng', title: null, channels: 2, default: true, formatLabel: 'DTS' }]),
  });
  return id;
}
const deviceProfile = { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac'] };
let devices = 0;
/** A device, and what it asks the server for. */
function device(platform = 'web') {
  const { token } = issueToken(user.id, { deviceId: `room-${++devices}`, deviceName: 'Room', platform } as any);
  const post = async (url: string, o: Partial<PlaybackRequest>) => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${url}`, headers: { authorization: `Bearer ${token}` }, payload: { startMs: 0, deviceProfile, ...o } });
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  return {
    prepare: (id: string, o: Partial<PlaybackRequest> = {}) => post(`${id}/prepare`, o),
    play: async (id: string, o: Partial<PlaybackRequest> = {}) => getSession((await post(id, o) as PlaybackInfo).sessionId)!,
    get: async (session: { id: string }, file: string) => assert.equal((await app.inject({ url: `/api/v1/stream/hls/${session.id}/${file}`, headers: { authorization: `Bearer ${token}` } })).statusCode, 200, file),
  };
}

test('a film in play says whose it is; what a phone or a TV in Auto has in hand doesn\'t count', async () => {
  listenedTo(() => ({ FAKE_PART_MS: 50 }));
  const id = title();
  const counts: unknown[] = [];
  for (const [platform, adaptive] of [['web', true], ['web', false], ['androidtv', true], ['androidtv', false], ['ios', true]] as const) {
    const s = await device(platform).play(id, { adaptive });
    const { film } = s.job!.opts;
    assert.ok(film && film.hand === s.hand);
    assert.deepEqual([film.viewer, film.midFilm], [s.ctx.deviceRowId, false]);
    counts.push([platform, !!s.abr, film.handCounts]);
  }
  assert.deepEqual(counts, [['web', true, true], ['web', false, true], ['androidtv', true, false], ['androidtv', false, true], ['ios', true, false]]);
});

test('31 s in hand and a player that asks: held for a web player in Auto and a TV with a fixed quality, not for a TV in Auto', async () => {
  const f = listenedTo((run) => (run <= 3 ? { FAKE_PART_MS: 600 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  const id = title();
  const all = [await device().play(id, { adaptive: true }), await device('androidtv').play(id, { adaptive: false }), await device('androidtv').play(id, { adaptive: true })];
  putForward(60_000);
  for (const s of all) {
    s.hand!.sent(0, 36_000);
    s.hand!.position(5000, false, 1, filmTiming.now());
  }
  lookAtRoom();
  assert.equal(room(all[0].job!.id).length, 1, 'only that it asked');
  await device().play(id, { adaptive: false });
  await sleep(0);
  assert.deepEqual(f.runs.map((r) => r.sent), [['p'], ['p'], [], []]);
});

test('a TV in Auto that runs short asks like any other, although what it has in hand is no reason to give way', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  const d = device('androidtv');
  const s = await d.play(title(), { adaptive: true });
  longAgo();
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  const given = new AbortController();
  const waiting = assert.rejects(s.job!.waitForSegment(0, undefined, given.signal));
  s.hand!.sent(0, 15_000);
  for (const [at, held] of [[5000, false], [5001, true]] as const) {
    s.hand!.position(at, false, 1, filmTiming.now());
    lookAtRoom();
    assert.equal(f.runs[0].sent.length === 3, held, `${15_000 - at} ms in hand`);
  }
  assert.match(room(`${s.job!.id} asks`)[1], /running short/);
  given.abort();
  await waiting;
});

test('a film that was prepared 30 s before Play asks like any other, and says who plays it how', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 1500 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  const d = device('androidtv');
  const id = title();
  assert.equal((await d.prepare(id, { adaptive: false })).warm, 'job');
  const { job } = warmSlots.entries()[0].job.spawned;
  await sleep(0);
  assert.deepEqual([f.runs.map((r) => r.sent), room(job.id)], [[[], []], []], 'nobody watches it yet');
  putForward(30_000);
  const s = await d.play(id, { adaptive: false });
  await sleep(0);
  assert.ok(s.job === job && s.hand === job.opts.film!.hand);
  assert.deepEqual(f.runs.map((r) => r.sent), [['p'], []]);
  assert.match(room(job.id)[0], /asks for it \(0 s after a start/);
});

test('a player says that it can take another size of the picture at any time: only true counts, and it changes nothing about the start', async () => {
  listenedTo(() => ({ FAKE_PART_MS: 50 }));
  const d = device();
  const id = title();
  const says = async (midFilmSize?: unknown) => (await d.play(id, { midFilmSize } as Partial<PlaybackRequest>)).job!.opts.film!.midFilm;
  assert.deepEqual([await says(true), await says(false), await says('true'), await says(1), await says(null), await says()], [true, false, false, false, false, false]);
  // A prepared film takes what Play says, and Play takes the prepared film whatever that says.
  for (const [prepared, played] of [[undefined, true], [true, undefined]] as const) {
    assert.equal((await d.prepare(id, { midFilmSize: prepared })).warm, 'job');
    const { job } = warmSlots.entries()[0].job.spawned;
    assert.equal(job.opts.film!.midFilm, !!prepared);
    const s = await d.play(id, { midFilmSize: played });
    assert.ok(s.job === job, 'the prepared one');
    assert.equal(job.opts.film!.midFilm, !!played);
  }
});

test('a player says that every part may bring its own header: only true counts, in Auto as well, and it changes nothing about the start', async () => {
  listenedTo(() => ({ FAKE_PART_MS: 50 }));
  const d = device();
  const id = title();
  const says = async (headerPerPart?: unknown, adaptive?: boolean) => (await d.play(id, { headerPerPart, adaptive } as Partial<PlaybackRequest>)).job!.opts.film!.headerPerPart;
  assert.deepEqual([await says(true), await says(false), await says('true'), await says(1), await says(null), await says()], [true, false, false, false, false, false]);
  assert.equal(await says(true, true), true);
  // What Play says counts, not what the page said that prepared the film.
  for (const [prepared, played] of [[undefined, true], [true, undefined]] as const) {
    assert.equal((await d.prepare(id, { headerPerPart: prepared })).warm, 'job');
    const { job } = warmSlots.entries()[0].job.spawned;
    assert.equal(job.opts.film!.headerPerPart, !!prepared);
    const s = await d.play(id, { headerPerPart: played });
    assert.ok(s.job === job, 'the prepared one');
    assert.equal(job.opts.film!.headerPerPart, !!played);
  }
});

test('in Auto the player stays in charge of the size, also when the film has one quality only: the server doesn\'t change it in the middle', async (t) => {
  listenedTo(() => ({ FAKE_PART_MS: 50 }));
  updateSettings({ streaming: { adaptive: false } as any });
  t.after(() => updateSettings({ streaming: { adaptive: true } as any }));
  const d = device();
  const id = title();
  for (const adaptive of [true, false]) {
    const asks = { adaptive, midFilmSize: true };
    const alone = await d.play(id, asks);
    assert.deepEqual([!!alone.abr, alone.job!.opts.film!.midFilm], [false, !adaptive], `adaptive ${adaptive}`);
    assert.equal((await d.prepare(id, asks)).warm, 'job');
    const { job } = warmSlots.entries()[0].job.spawned;
    const prepared = await d.play(id, asks);
    assert.ok(prepared.job === job, 'the prepared one');
    assert.deepEqual([!!prepared.abr, job.opts.film!.midFilm], [false, !adaptive], `adaptive ${adaptive}, prepared`);
  }
});

test('every start has its own: nothing of it stays with the plan, which is kept for the next one', async () => {
  listenedTo(() => ({ FAKE_PART_MS: 50 }));
  const d = device();
  const id = title();
  const [first, second] = [await d.play(id), await d.play(id)];
  assert.notEqual(first.job!.opts.film, second.job!.opts.film);
  assert.equal(second.job!.opts.film!.hand, second.hand);
});

test('all qualities of a film share what is known of it', async () => {
  listenedTo(() => ({ FAKE_PART_MS: 20 }));
  const d = device();
  const s = await d.play(title(), { adaptive: true });
  const [one, other] = [s.abr!.activeId, s.abr!.ladder.find((r) => r.id !== s.abr!.activeId)!.id];
  const { job } = s;
  await d.get(s, `r${one}_seg0.ts`);
  await d.get(s, `r${other}_seg1.ts`);
  assert.notEqual(s.job, job);
  assert.ok(s.job!.opts.film === job!.opts.film && s.job!.opts.film!.hand === s.hand);
});

test('one player alone that has three parts open when it changes quality gets them as if nobody made room', async () => {
  const f = listenedTo(() => ({ FAKE_FIRST_MS: 300, FAKE_PART_MS: 300 }));
  conversionTest.pause = 'keys';
  const d = device('ios');
  const s = await d.play(title(), { adaptive: true });
  const [one, other] = [s.abr!.activeId, s.abr!.ladder.find((r) => r.id !== s.abr!.activeId)!.id];
  await d.get(s, `r${one}_seg0.ts`);
  const open = [1, 2, 3].map((n) => d.get(s, `r${one}_seg${n}.ts`));
  await sleep(50);
  open.push(d.get(s, `r${other}_seg4.ts`));
  await Promise.all(open);
  await sleep(600);
  const { log } = f.fake;
  assert.deepEqual([f.runs.length, f.runs.map((r) => r.sent), log.filter((l) => l.event === 'key')], [2, [['SIGKILL'], []], []]);
  assert.deepEqual(log.filter((l) => l.event === 'part' && l.from === 0 && l.part! <= 3).map((l) => l.part), [0, 1, 2, 3]);
});

test('a session is stopped while its qualities are held: they get nothing but their end, the one that the player has left first', async () => {
  const f = listenedTo((run) => [{ FAKE_SLOW_AT: '1:60000' }, { FAKE_PART_MS: 300 }, { FAKE_FIRST_MS: 60_000 }][run - 1]);
  conversionTest.pause = 'keys';
  const ended: number[] = [];
  const d = device();
  const s = await d.play(title(), { adaptive: true });
  const [one, other] = [s.abr!.activeId, s.abr!.ladder.find((r) => r.id !== s.abr!.activeId)!.id];
  await d.get(s, `r${one}_seg0.ts`);
  // It goes to another quality, and still waits for a part of the first one.
  const waiting = assert.rejects(s.abr!.segment(one, 1), { code: 'stream_stopped' });
  await d.get(s, `r${other}_seg2.ts`);
  f.runs.forEach((r, i) => {
    const kill = r.p.kill.bind(r.p);
    r.p.kill = (signal) => {
      if (signal === 'SIGKILL') ended.push(i);
      return kill(signal);
    };
  });
  // With so much in hand both give way to somebody else.
  s.hand!.sent(0, 60_000);
  s.hand!.position(1000, false, 1, filmTiming.now());
  film(who(0)).start(0);
  await sleep(0);
  assert.deepEqual(f.runs.map((r) => r.sent), [['p'], ['p'], []]);
  stopSession(s.id);
  await waiting;
  assert.deepEqual([f.runs.map((r) => r.sent), ended], [[['p', 'SIGKILL'], ['p', 'SIGKILL'], []], [0, 1]]);
});

test('all sessions are stopped, the one that asks first: the one that is held doesn\'t go on before its end', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_FIRST_MS: 60_000 } : { FAKE_PART_MS: 100 }));
  conversionTest.pause = 'keys';
  const id = title();
  await device().play(id, { adaptive: false });
  const other = await device().play(id, { adaptive: false });
  putForward(5000);
  other.hand!.sent(0, 60_000);
  other.hand!.position(1000, false, 1, filmTiming.now());
  lookAtRoom();
  assert.deepEqual(f.runs.map((r) => r.sent), [[], ['p']]);
  stopAllSessions();
  await sleep(0);
  assert.deepEqual(f.runs.map((r) => r.sent), [['SIGKILL'], ['p', 'SIGKILL']]);
});

test('a skip, and another quality, are a new start: the film asks again', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 300, FAKE_PART_MS: 30 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  const d = device();
  const s = await d.play(title(), { adaptive: false });
  await until('the other film to go on', () => f.runs[0].sent.length === 2);
  putForward(60_000);
  await sleep(600);
  assert.equal(f.runs[0].sent.length, 2);
  await d.get(s, 'seg300.ts');
  assert.deepEqual(f.runs[0].sent.slice(0, 3), ['p', 'u', 'p']);
  assert.equal(room(`${s.job!.id} asks`).length, 2);
});

test('a skip counts from the moment on when the server hears of it, before the request waits for its part', async () => {
  const f = listenedTo((run) => (run === 1 ? { FAKE_PART_MS: 100 } : { FAKE_FIRST_MS: 60_000 }));
  conversionTest.pause = 'keys';
  await watched(5, f);
  const s = await device().play(title(), { adaptive: false });
  longAgo();
  assert.deepEqual(f.runs[0].sent, ['p', 'u']);
  partAsked(s, { part: 1, quality: null });
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p', 'u'], 'the next part is no skip');
  partAsked(s, { part: 300, quality: null });
  await sleep(0);
  assert.deepEqual(f.runs[0].sent, ['p', 'u', 'p']);
});

test('a song and a trailer preview take no part, nor does copied video', async () => {
  listenedTo(() => ({ FAKE_PART_MS: 20 }));
  const d = device();
  const song = await d.play(title('track'));
  assert.ok(song.job && !song.job.opts.film);
  const preview = await d.play(title('trailer'), { preview: true });
  assert.ok(preview.job && !preview.job.opts.film);
  const remux = await d.play(title(), { deviceProfile: { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac', 'dts'] } });
  assert.deepEqual([remux.method, remux.job!.opts.film], ['remux', undefined]);
});
