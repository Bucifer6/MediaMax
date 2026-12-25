// Unit tests for the client ABR controller and bandwidth estimator (run: npm test -w web).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AbrController, BandwidthEstimator, Ewma, HELP_MS, RESTART_ABR, SEGMENT_ABR, converterNews, renditionLevels, renditionMode, restartLevels, restartMode, restartTooSoon, stepRefused, type AbrLevel, type ConverterNews, type StreamLevel } from '../src/player/abr.ts';

const MBPS = 1e6;
const ladder: AbrLevel[] = [
  { bitrate: 9.2 * MBPS, label: '1080p' },
  { bitrate: 4.5 * MBPS, label: '720p' },
  { bitrate: 1.8 * MBPS, label: '480p' },
  { bitrate: 1.0 * MBPS, label: '360p' },
];

/** Run the controller once a second for `secs` with a fixed input; returns the decisions. */
function run(c: AbrController, from: number, secs: number, input: { bw: number; buf: number; dropped?: number }) {
  const out: { t: number; level: number; reason: string }[] = [];
  for (let t = from; t < from + secs * 1000; t += 1000) {
    const d = c.update({ now: t, bandwidth: input.bw, bufferS: input.buf, droppedRatio: input.dropped ?? 0, playing: true });
    if (d) out.push({ t, level: d.level, reason: d.reason });
  }
  return out;
}

test('EWMA: bias-corrected and weighted by duration', () => {
  const e = new Ewma(3);
  e.sample(1, 10);
  assert.equal(Math.round(e.estimate), 10, 'first sample is not pulled towards zero');
  e.sample(3, 20);
  assert.ok(e.estimate > 15 && e.estimate < 20);
});

test('estimator: takes the lower of fast and slow averages, ignores tiny transfers', () => {
  const b = new BandwidthEstimator();
  assert.equal(b.estimate, null);
  b.add(1000, 1); // too small: latency-dominated
  assert.equal(b.estimate, null);
  for (let i = 0; i < 10; i++) b.add(2_500_000, 1000); // 20 Mbps
  assert.ok(Math.abs(b.estimate! - 20 * MBPS) < 0.5 * MBPS);
  b.add(250_000, 1000); // one 2 Mbps segment
  const afterDrop = b.estimate!;
  assert.ok(afterDrop < 18 * MBPS, 'a drop shows quickly (fast EWMA)');
  b.add(2_500_000, 1000);
  assert.ok(b.estimate! < 20 * MBPS && b.estimate! >= afterDrop * 0.9, 'a single spike back up is not trusted fully (slow EWMA)');
});

test('controller sorts levels and fits the estimate with the safety share', () => {
  const c = new AbrController(ladder, 3);
  assert.deepEqual(c.levels.map((l) => l.label), ['360p', '480p', '720p', '1080p']);
  assert.equal(c.fit(6 * MBPS), 2, '6 Mbps × 0.8 = 4.8 ≥ 4.5 → 720p');
  assert.equal(c.fit(0.5 * MBPS), 0);
});

test('steps down on sustained low throughput (after the hold time), not on a blip', () => {
  const c = new AbrController(ladder, 3, SEGMENT_ABR, 0);
  // 2 s of low bandwidth with a healthy buffer: nothing yet.
  assert.deepEqual(run(c, 1000, 2, { bw: 5 * MBPS, buf: 20 }), []);
  // Recovers: the hold resets.
  assert.deepEqual(run(c, 3000, 2, { bw: 30 * MBPS, buf: 20 }), []);
  // Sustained: switches after downHoldMs to the level that fits.
  const d = run(c, 5000, 5, { bw: 6 * MBPS, buf: 20 });
  assert.equal(d.length, 1);
  assert.equal(c.levels[d[0].level].label, '720p');
  assert.equal(d[0].t - 5000, SEGMENT_ABR.downHoldMs);
});

test('emergency: nearly empty buffer drops immediately, possibly several levels', () => {
  const c = new AbrController(ladder, 3, SEGMENT_ABR, 0);
  const d = c.update({ now: 1000, bandwidth: 1.5 * MBPS, bufferS: 1, playing: true });
  assert.equal(c.levels[d!.level].label, '360p');
  assert.equal(d!.reason, 'buffer');
});

test('steps up one level at a time, only after the dwell time, hold time and with buffer', () => {
  const c = new AbrController(ladder, 0, SEGMENT_ABR, 0);
  // Great bandwidth but a thin buffer: stays.
  assert.deepEqual(run(c, 0, 30, { bw: 50 * MBPS, buf: 5 }), []);
  const d = run(c, 30000, 60, { bw: 50 * MBPS, buf: 20 });
  assert.deepEqual(d.map((x) => c.levels[x.level].label), ['480p', '720p', '1080p']);
  for (let i = 1; i < d.length; i++) assert.ok(d[i].t - d[i - 1].t >= SEGMENT_ABR.minDwellMs, 'dwell between ups');
});

test('no flapping: hysteresis band between up and down thresholds', () => {
  const c = new AbrController(ladder, 2, SEGMENT_ABR, 0); // 720p
  // 7 Mbps: fits 720p (×0.8 = 5.6 ≥ 4.5) but not enough to go up (×0.65 = 4.55 < 9.2) nor to go down.
  assert.deepEqual(run(c, 0, 300, { bw: 7 * MBPS, buf: 25 }), []);
  // Oscillating bandwidth around the 1080p threshold for 10 minutes: few switches.
  let switches = 0;
  for (let t = 0; t < 600; t++) {
    const bw = (t % 20 < 10 ? 16 : 10) * MBPS;
    if (c.update({ now: 300000 + t * 1000, bandwidth: bw, bufferS: 25, playing: true })) switches++;
  }
  assert.ok(switches <= 6, `${switches} switches`);
});

test('flaps lengthen the dwell time', () => {
  const c = new AbrController(ladder, 1, SEGMENT_ABR, 0);
  run(c, 0, 40, { bw: 50 * MBPS, buf: 20 }); // up
  const before = c.dwellMs;
  run(c, 40000, 10, { bw: 2 * MBPS, buf: 20 }); // quick down after up = flap
  assert.ok(c.flaps >= 1);
  assert.ok(c.dwellMs > before);
});

test('dropped frames cap the level below the current one for a while', () => {
  const c = new AbrController(ladder, 3, SEGMENT_ABR, 0);
  const d = c.update({ now: 1000, bandwidth: 100 * MBPS, bufferS: 30, droppedRatio: 0.3, playing: true });
  assert.equal(d!.reason, 'dropped-frames');
  assert.equal(c.levels[c.current].label, '720p');
  assert.deepEqual(run(c, 2000, 50, { bw: 100 * MBPS, buf: 30 }), [], 'stays capped during the penalty');
  const later = run(c, 2000 + SEGMENT_ABR.droppedPenaltyMs, 60, { bw: 100 * MBPS, buf: 30 });
  assert.equal(c.levels[later.at(-1)!.level].label, '1080p');
});

test('buffer safety net: a near-empty buffer steps down even when the estimate lags', () => {
  const c = new AbrController(ladder, 3, SEGMENT_ABR, 0);
  // Estimate still says 50 Mbps (the slow segment hasn't finished), but the buffer is empty.
  assert.equal(c.update({ now: 11000, bandwidth: 50 * MBPS, bufferS: 0.5, playing: true }), null, 'not on the first tick');
  const d = c.update({ now: 13500, bandwidth: 50 * MBPS, bufferS: 0.4, playing: true });
  assert.equal(c.levels[d!.level].label, '720p');
  assert.equal(d!.immediate, true);
  // Not again right away: the new level gets time to deliver.
  assert.equal(c.update({ now: 20000, bandwidth: 50 * MBPS, bufferS: 0.2, playing: true }), null);
  assert.equal(c.levels[c.update({ now: 24000, bandwidth: 50 * MBPS, bufferS: 0.2, playing: true })!.level].label, '480p');
  // With a low estimate the drop goes straight to the fitting level, immediately.
  const e = new AbrController(ladder, 3, SEGMENT_ABR, 0).update({ now: 1000, bandwidth: 2 * MBPS, bufferS: 1, playing: true });
  assert.equal(e!.immediate, true);
});

test('paused / unknown bandwidth never switches', () => {
  const c = new AbrController(ladder, 3, SEGMENT_ABR, 0);
  assert.equal(c.update({ now: 10000, bandwidth: null, bufferS: 0, playing: true }), null);
  assert.equal(c.update({ now: 20000, bandwidth: 0.1 * MBPS, bufferS: 0, playing: false }), null);
});

test('restart mode: source on top, steps below it, calmer timings', () => {
  const lv = restartLevels(12000, null);
  assert.deepEqual(lv.map((l) => l.label), ['360p', '480p', '720p', '1080p', 'Original']);
  assert.equal(lv.at(-1)!.kbps, null);
  assert.deepEqual(restartLevels(3000, null).map((l) => l.label), ['360p', '480p', 'Original']);
  assert.deepEqual(restartLevels(12000, 4000).map((l) => l.label), ['360p', '480p', '720p'], 'cap removes the original');
  assert.ok(RESTART_ABR.minDwellMs > SEGMENT_ABR.minDwellMs);
  // Direct play of a 12 Mbps file on a 6 Mbps link → 720p transcode after the hold.
  const c = new AbrController(lv, lv.length - 1, RESTART_ABR, 0);
  const d = run(c, 0, 10, { bw: 6 * MBPS, buf: 10 });
  assert.equal(lv[d[0].level].label, '720p');
});

/* A 9 Mbps copy plays because the connection was too slow for the main file of 60 Mbps. */
const kinds = (levels: AbrLevel[]) => (levels as StreamLevel[]).map((l) => l.kind);
const copyPlays = { method: 'direct', sourceBitrate: 9_000, maxBitrate: null } as const;

/** What Auto goes to one after the other while the bandwidth stays the same. */
function goesTo(m: { levels: StreamLevel[]; current: number }, bw: number, secs = 600) {
  const c = new AbrController(m.levels, m.current, RESTART_ABR, 0);
  return run(c, 0, secs, { bw: bw * MBPS, buf: 25 }).map((d) => (c.levels[d.level] as StreamLevel).kind);
}

test('the main file is one level above the copy that plays, for a connection fast enough for it', () => {
  const m = restartMode(copyPlays, 60_000, 30 * MBPS)!;
  assert.deepEqual(kinds(m.levels), ['step', 'step', 'step', 'step', 'original', 'main']);
  assert.equal(Math.round(m.levels.at(-1)!.bitrate), 66 * MBPS);
  assert.equal(m.levels[m.current].kind, 'original', 'the copy plays as it is');
  assert.deepEqual(goesTo(m, 30), []);
  assert.deepEqual(goesTo(m, 120), ['main']);
  assert.equal(restartMode({ ...copyPlays, method: 'remux' }, 60_000, null)!.current, 4);
});

test('a copy converted for a slow connection goes back to the copy first', () => {
  const m = restartMode({ ...copyPlays, method: 'transcode' }, 60_000, 3 * MBPS)!;
  assert.equal(m.levels[m.current].label, '480p');
  assert.deepEqual(goesTo(m, 20), ['step', 'step', 'original']);
  // Converted though the connection is fast: that isn't the main file playing.
  const fast = restartMode({ ...copyPlays, method: 'transcode' }, 60_000, 200 * MBPS)!;
  assert.equal(fast.levels[fast.current].kind, 'original');
  assert.deepEqual(goesTo(fast, 120), ['main']);
});

test('no main file to go to: the levels are those of the file that plays', () => {
  const m = restartMode(copyPlays, null, 120 * MBPS)!;
  assert.deepEqual(kinds(m.levels), ['step', 'step', 'step', 'step', 'original']);
  assert.equal(m.current, 4);
  assert.deepEqual(goesTo(m, 120), []);
  assert.deepEqual(restartLevels(9_000, null, 60_000).map((l) => l.kbps), [720, 1500, 4000, 8000, null, null]);
  assert.deepEqual(kinds(restartLevels(9_000, 20_000, 60_000)), ['step', 'step', 'step', 'step', 'original'], 'a set limit holds for the main file too');
  assert.equal(restartMode({ method: 'direct', sourceBitrate: null, maxBitrate: 500 }, null, null), null, 'nothing to choose from');
  assert.deepEqual(restartMode({ method: 'direct', sourceBitrate: 700, maxBitrate: null }, 60_000, null)!.current, 0, 'a copy smaller than every step');
});

test('a stream in several qualities: the original when only the speed was against it, and the main file above that', () => {
  const variants = [{ bitrate: 1.8 * MBPS, height: 480 }, { bitrate: 4.5 * MBPS, height: 720 }];
  const limited = { bandwidthLimited: true, sourceBitrate: 9_000 };
  assert.deepEqual(kinds(renditionLevels(variants, limited, 60_000)), ['variant', 'variant', 'original', 'main']);
  assert.deepEqual(kinds(renditionLevels(variants, limited, null)), ['variant', 'variant', 'original']);
  assert.deepEqual(kinds(renditionLevels(variants, { bandwidthLimited: false, sourceBitrate: 9_000 }, 60_000)), ['variant', 'variant', 'main']);
  assert.deepEqual(renditionLevels(variants, limited, null).map((l) => l.index), [0, 1, undefined]);
});

test('a stream with a single quality left, since the server can\'t manage more: still the way up to the original and the main file', () => {
  const one = [{ bitrate: 4.5 * MBPS, height: 720 }];
  const [limited, fast] = [true, false].map((bandwidthLimited) => ({ bandwidthLimited, sourceBitrate: 9_000 }));
  assert.deepEqual(kinds(renditionMode(one, limited, null)!), ['variant', 'original']);
  assert.deepEqual(kinds(renditionMode(one, fast, 60_000)!), ['variant', 'main']);
  assert.equal(renditionMode(one, fast, null), null, 'nothing to choose from');
  assert.equal(renditionMode([], limited, 60_000), null, 'the playlist isn\'t read yet');
  assert.equal(renditionMode([...one, { bitrate: 1.8 * MBPS, height: 480 }], fast, null)!.length, 2);
});

/** A step up is decided `since` ms after the last restart: whether it is dropped, and the steps decided in the minute after that. */
const soonAfter = (mainKbps: number | null, since: number) => {
  const m = restartMode({ ...copyPlays, method: 'transcode' }, mainKbps, 3 * MBPS)!;
  const c = new AbrController(m.levels, m.current, RESTART_ABR, 0);
  const at = 60_000;
  const before = c.current;
  const d = { level: before + 1, direction: 'up' as const, reason: 'bandwidth' as const };
  c.setCurrent(d.level, at); // as update() does with a step it decides
  const dropped = restartTooSoon({ c, levels: m.levels }, before, d, at, at - since);
  return { dropped, stays: c.current === before, next: run(c, at + 1000, 60, { bw: 20 * MBPS, buf: 25 }).map((x) => x.level - before) };
};

test('a step up that came too soon after the last one is decided again later, when the main file is above', () => {
  assert.deepEqual(soonAfter(60_000, 30_000), { dropped: true, stays: true, next: [1] });
  assert.deepEqual(soonAfter(60_000, 60_000), { dropped: false, stays: false, next: [2] });
});

test('without a main file above, steps are as they were', () => {
  assert.deepEqual(soonAfter(null, 30_000), { dropped: true, stays: false, next: [2] });
  assert.deepEqual(soonAfter(null, 60_000), { dropped: false, stays: false, next: [2] });
});

/** When (s) Auto makes its steps up in ten minutes on a fast connection. `made`: what a step leads to. */
const stepsUp = (levels: StreamLevel[], from: number, made: (m: { c: AbrController; levels: StreamLevel[] }, now: number) => AbrController) => {
  const m = { c: new AbrController(levels, from, RESTART_ABR, 0), levels };
  const at: number[] = [];
  for (let now = 0; now < 600_000; now += 1000) {
    const before = m.c.current;
    const d = m.c.update({ now, bandwidth: 120 * MBPS, bufferS: 25, playing: true });
    if (!d || restartTooSoon(m, before, d, now, at.length ? at.at(-1)! * 1000 : -Infinity)) continue;
    at.push(now / 1000);
    m.c = made(m, now);
  }
  return at;
};

test('the main file refused in passing is tried again, no more often than any other step up is made', () => {
  const { levels, current } = restartMode(copyPlays, 60_000, null)!;
  // The copy plays on, or had to be started again: that is a new stream.
  const refused = stepsUp(levels, current, (m, now) => {
    stepRefused(m, now);
    assert.equal((m.c.levels[m.c.current] as StreamLevel).kind, 'original', 'the copy is what plays');
    return m.c;
  });
  assert.deepEqual(stepsUp(levels, current, (_m, now) => new AbrController(levels, current, RESTART_ABR, now)), refused);
  assert.deepEqual(refused.slice(0, 3), [45, 135, 225]);
  // From the lowest quality up to the main file, every step a new stream.
  const steps = stepsUp(levels, 0, (m, now) => new AbrController(levels, m.c.current, RESTART_ABR, now));
  assert.deepEqual(steps, refused.slice(0, 5));
});

test('a refusal leaves Auto where it is when it hasn\'t gone up to the main file', () => {
  const { levels, current } = restartMode(copyPlays, 60_000, null)!;
  const c = new AbrController(levels, current, RESTART_ABR, 0);
  for (const now of [1000, 2000]) stepRefused({ c, levels }, now);
  assert.equal(c.current, current);
});

test('a step down waits 15 s after the last restart and is never put back', () => {
  const m = restartMode(copyPlays, 60_000, null)!;
  const c = new AbrController(m.levels, 0, RESTART_ABR, 0);
  const d = { level: 0, direction: 'down' as const, reason: 'bandwidth' as const };
  assert.deepEqual([14_000, 15_000].map((since) => restartTooSoon({ c, levels: m.levels }, 4, d, 60_000, 60_000 - since)), [true, false]);
  assert.equal(c.current, 0);
});

/* A stream that the server converts while it plays: what it says about its converter with each part (ConverterWord). */
const converted = (o = { bandwidthLimited: false, sourceBitrate: 12_000 }) =>
  renditionLevels([...ladder].reverse().map((l) => ({ bitrate: l.bitrate, height: Number.parseInt(l.label, 10) })), o, null);
/** Once a second from `from` (s) on, on a fast connection: `said` and `buf` at each second. The steps, up to `secs` later. */
function told(c: AbrController, from: number, secs: number, said: (t: number) => ConverterNews, buf: (t: number) => number, bw = 60) {
  const out: [number, string, string, boolean][] = [];
  for (let t = from; t < from + secs; t++) {
    const d = c.update({ now: t * 1000, bandwidth: bw * MBPS, bufferS: buf(t), playing: true, converter: said(t) });
    if (d) out.push([t, c.levels[d.level].label, d.reason, !!d.immediate]);
  }
  return out;
}

test('help is on its way: the size stays for 20 s with an almost empty buffer, then it goes down as ever', () => {
  const c = new AbrController(converted(), 3);
  // Almost empty from second 20 on; the step would come 2 s later.
  assert.deepEqual(told(c, 0, 60, () => 'helping', (t) => (t < 20 ? 10 : 1)), [[22 + HELP_MS / 1000, '720p', 'buffer', true]]);
  assert.deepEqual(told(new AbrController(converted(), 3), 0, 23, () => null, (t) => (t < 20 ? 10 : 1)), [[22, '720p', 'buffer', true]], 'without a word');
});

test('the help has come, and the buffer needs a moment to fill: nothing more is said, and the size stays all the same', () => {
  const c = new AbrController(converted(), 3);
  assert.deepEqual(told(c, 0, 80, (t) => (t < 30 ? 'helping' : null), (t) => (t < 20 ? 10 : t < 38 ? 1 : 12)), []);
  // Long after that nobody helps any more.
  assert.deepEqual(told(c, 80, 10, () => null, () => 1), [[82, '720p', 'buffer', true]]);
});

test('help that comes later in the film gets its 20 s as well, but not again and again while the buffer stays low', () => {
  const c = new AbrController(converted(), 3);
  const low = (t: number) => (t % 100 >= 20 && t % 100 < 35 ? 1 : 10);
  assert.deepEqual(told(c, 0, 300, () => 'helping', low), []);
  const thin = new AbrController(converted(), 3);
  // Two seconds with next to nothing at second 26, 32 and so on.
  assert.deepEqual(told(thin, 0, 60, () => 'helping', (t) => (t < 20 ? 10 : t % 6 < 3 ? 1 : 4)), [[50, '720p', 'buffer', true]], 'never more than 4 s in hand');
});

test('it is slow and nothing makes it faster: one size down, without throwing away what is loaded, though it was helped before', () => {
  const c = new AbrController(converted(), 3);
  assert.deepEqual(told(c, 0, 40, (t) => (t < 25 ? 'helping' : 'slow'), (t) => (t < 20 ? 10 : 1)).slice(0, 1), [[25, '720p', 'converter', false]]);
});

test('then no larger size until the server has plenty to spare; the original needs no converter', () => {
  const c = new AbrController(converted(), 3);
  assert.equal(told(c, 0, 23, () => 'slow', (t) => (t < 20 ? 10 : 1)).length, 1);
  assert.deepEqual(told(c, 23, 600, () => null, () => 30), []);
  assert.deepEqual(told(c, 623, 30, () => 'free', () => 30).map(([, label]) => label), ['1080p']);
  const original = new AbrController(converted({ bandwidthLimited: true, sourceBitrate: 12_000 }), 3);
  assert.equal(told(original, 0, 23, () => 'slow', (t) => (t < 20 ? 10 : 1)).length, 1);
  assert.deepEqual(told(original, 23, 300, () => null, () => 30).map(([, , reason]) => (original.levels[original.current] as StreamLevel).kind + reason), ['originalbandwidth']);
  assert.deepEqual(told(new AbrController(converted(), 2), 0, 60, () => null, () => 30).map(([, label]) => label), ['1080p'], 'a size it has gone down to because of the connection');
});

test('from a small size straight to the original: a step that can\'t be made leaves Auto where it was, to be decided again', () => {
  // (The larger sizes in between need the server's word.)
  const up = (o: Parameters<typeof renditionLevels>[1], mainKbps: number | null) => {
    const levels = renditionLevels([...ladder].reverse().map((l) => ({ bitrate: l.bitrate, height: Number.parseInt(l.label, 10) })), o, mainKbps);
    const c = new AbrController(levels, 3);
    assert.equal(told(c, 0, 23, () => 'slow', (t) => (t < 20 ? 10 : 1)).length, 1);
    const before = c.current;
    let now = 23_000;
    let d = null;
    for (; !d && now < 600_000; now += 1000) d = c.update({ now, bandwidth: 120 * MBPS, bufferS: 30, playing: true });
    assert.deepEqual([levels[before].label, d?.level], ['720p', levels.length - 1]);
    return { c, levels, before, now, d: d! };
  };
  const soon = up({ bandwidthLimited: true, sourceBitrate: 12_000 }, null);
  assert.equal(restartTooSoon(soon, soon.before, soon.d, soon.now, soon.now - 30_000), true);
  assert.equal(soon.c.current, soon.before);
  assert.equal(told(soon.c, soon.now / 1000, 60, () => null, () => 30).length, 1);
  const refused = up({ bandwidthLimited: false, sourceBitrate: 12_000 }, 60_000);
  stepRefused(refused, refused.now);
  assert.equal(refused.c.current, refused.before);
});

test('a slow connection goes as ever, whatever the converter does', () => {
  for (const said of ['helping', 'slow', 'free', null] as const) {
    const c = new AbrController(converted(), 3);
    const d = c.update({ now: 11_000, bandwidth: 1.5 * MBPS, bufferS: 1, playing: true, converter: said });
    assert.deepEqual([c.levels[d!.level].label, d!.reason, d!.immediate], ['360p', 'buffer', true], `${said}`);
  }
  // A part is coming in slowly, but the estimate doesn't know that yet.
  const c = new AbrController(converted(), 3);
  assert.deepEqual(told(c, 0, 30, (t) => (t < 21 ? 'helping' : 'connection'), (t) => (t < 20 ? 10 : 1)), [[22, '720p', 'buffer', true]]);
  assert.equal(told(c, 30, 60, () => null, () => 30).length, 1, 'and up again without a word');
});

test('what the server says counts for the size that it is about, and not when the connection holds the part up', () => {
  const [level, original] = [converted()[3], converted({ bandwidthLimited: true, sourceBitrate: 12_000 }).at(-1)!];
  assert.equal(level.index, 3);
  const news = (l: number, inflight: { bytes: number; ms: number } | null = null, now = level) => converterNews({ level: l, word: 'helping' }, now, inflight);
  assert.deepEqual([news(3), news(2), news(3, null, original)], ['helping', null, null]);
  assert.deepEqual([converterNews(null, level, null), converterNews({ level: 3, word: 'slow' }, undefined, null)], [null, null]);
  // 9.2 Mbps are needed.
  const at = (mbps: number, ms: number) => news(3, { bytes: (mbps * MBPS * ms) / 8000, ms });
  assert.deepEqual([at(5, 900), at(5, 1500), at(20, 1500), at(0, 1500)], ['helping', 'connection', 'helping', 'connection']);
});
