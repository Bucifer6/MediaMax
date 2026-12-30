// Instant play: warm slots (adoption, expiry, caps), the decision cache, and POST /playback/:id/prepare end to end
// (no session / history leak, warm job adopted by the next start, metered / busy / direct cases). And who converts a prepared film:
// that is asked again at Play.
import { test, after, afterEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { HwMethodResult, ServerSettings } from '@mediamax/shared';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { PlaySession } from '../src/services/playback.ts';
import type { TranscodeJob } from '../src/services/transcoder.ts';

const { WarmSlots, PlanCache, canWarm, bandwidthBucket, stableJson } = await import('../src/services/warmup.ts');

/* ------------------------------ unit: WarmSlots ------------------------------ */

function fakeJob(name: string) {
  return { name, stopped: 0, isDead: false, stop() { this.stopped++; }, dead() { return this.isDead; } };
}
function harness(maxJobs = 2, ttlMs = 40000) {
  let now = 1000;
  const timers: { fn: () => void; at: number; cancelled: boolean }[] = [];
  const events: string[] = [];
  const slots = new WarmSlots<ReturnType<typeof fakeJob>>({
    maxJobs, ttlMs, now: () => now,
    schedule: (fn, ms) => {
      const t = { fn, at: now + ms, cancelled: false };
      timers.push(t);
      return { cancel: () => { t.cancelled = true; } };
    },
    onEvent: (ev, e) => events.push(`${ev}:${e.device}`),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers) if (!t.cancelled && t.at <= now) {
      t.cancelled = true;
      t.fn();
    }
  };
  const put = (device: string, key: string, kind: 'remux' | 'transcode' = 'remux', job = fakeJob(`${device}:${key}`)) =>
    ({ entry: slots.put({ key, device, userId: 'u', itemId: 'i', kind, job, startSegment: 0 }), job });
  return { slots, advance, put, events };
}

test('a warm job is adopted by a start with the same key, and is not stopped', () => {
  const h = harness();
  const { job } = h.put('dev1', 'k1');
  const got = h.slots.take('dev1', 'k1');
  assert.equal(got?.job, job);
  assert.equal(job.stopped, 0);
  assert.equal(h.slots.size, 0);
  h.advance(60000);
  assert.equal(job.stopped, 0, 'adopted jobs are not expired by the warm timer');
});

test('an unused warm job expires after the TTL; prepare again keeps it alive', () => {
  const h = harness(2, 40000);
  const { job } = h.put('dev1', 'k1');
  h.advance(30000);
  assert.ok(h.slots.refresh('dev1', 'k1'), 'refresh while still warm');
  h.advance(30000);
  assert.equal(job.stopped, 0, 'refreshed: still alive 60 s after creation');
  h.advance(11000);
  assert.equal(job.stopped, 1, 'stopped 40 s after the last refresh');
  assert.equal(h.slots.take('dev1', 'k1'), null);
  assert.deepEqual(h.events, ['expired:dev1']);
});

test('start with another key (or another item) stops the warm job instead of adopting it', () => {
  const h = harness();
  const { job } = h.put('dev1', 'k1');
  assert.equal(h.slots.take('dev1', 'k2'), null);
  assert.equal(job.stopped, 1);
  assert.equal(h.slots.size, 0);
});

test('a dead warm job (ffmpeg failed) is not adopted', () => {
  const h = harness();
  const { job } = h.put('dev1', 'k1');
  job.isDead = true;
  assert.equal(h.slots.take('dev1', 'k1'), null);
  assert.equal(job.stopped, 1);
});

test('caps: one warm job per device, N server-wide', () => {
  const h = harness(2);
  const a = h.put('dev1', 'k1');
  const b = h.put('dev1', 'k2');
  assert.equal(a.job.stopped, 1, 'a second prepare on the same device replaces the first');
  assert.equal(h.slots.size, 1);
  h.put('dev2', 'k3');
  assert.equal(h.slots.hasRoom('dev3'), false);
  const c = h.put('dev3', 'k4');
  assert.equal(c.entry, null, 'server-wide cap reached');
  assert.equal(h.slots.hasRoom('dev1'), true, 'a device can always replace its own slot');
  assert.equal(b.job.stopped, 0);
});

test('reclaim frees transcoder capacity from other devices, oldest first', () => {
  const h = harness(5);
  const a = h.put('dev1', 'k1', 'transcode');
  h.advance(10);
  const b = h.put('dev2', 'k2', 'transcode');
  h.advance(10);
  const r = h.put('dev3', 'k3', 'remux');
  assert.equal(h.slots.reclaim(1, 4), 0, 'there is room for all');
  // 2 real transcodes after the new start, max 3: one warm transcode must go (the oldest, dev1).
  assert.equal(h.slots.reclaim(2, 3), 1);
  assert.equal(a.job.stopped, 1);
  assert.equal(b.job.stopped, 0);
  assert.equal(r.job.stopped, 0, 'remuxes do not use the transcoder budget');
  // The starting device's own warm job is never reclaimed.
  assert.equal(h.slots.reclaim(3, 3, 'dev2'), 0);
  assert.equal(h.slots.reclaim(3, 3), 1);
  assert.equal(b.job.stopped, 1);
});

test('canWarm: never warm a transcode when the transcoder is busy', () => {
  assert.deepEqual(canWarm('transcode', { runningTranscodes: 1, warmTranscodes: 0, maxConcurrent: 2, slotFree: true }), { ok: true });
  assert.deepEqual(canWarm('transcode', { runningTranscodes: 2, warmTranscodes: 0, maxConcurrent: 2, slotFree: true }), { ok: false, reason: 'busy' });
  assert.deepEqual(canWarm('transcode', { runningTranscodes: 1, warmTranscodes: 1, maxConcurrent: 2, slotFree: true }), { ok: false, reason: 'busy' });
  assert.deepEqual(canWarm('transcode', { runningTranscodes: 0, warmTranscodes: 0, maxConcurrent: 2, slotFree: true, elsewhere: true, comfortable: false }), { ok: false, reason: 'busy' });
  assert.deepEqual(canWarm('remux', { runningTranscodes: 9, warmTranscodes: 0, maxConcurrent: 2, slotFree: true }), { ok: true });
  assert.deepEqual(canWarm('remux', { runningTranscodes: 0, warmTranscodes: 0, maxConcurrent: 2, slotFree: false }), { ok: false, reason: 'capacity' });
});

test('PlanCache: TTL, validation, LRU size, invalidation', () => {
  let now = 0;
  let valid = true;
  const c = new PlanCache<{ id: string }>({ ttlMs: 1000, maxEntries: 2, now: () => now, validate: () => valid });
  c.set('a', { id: 'a' });
  assert.equal(c.get('a')?.id, 'a');
  now = 1500;
  assert.equal(c.get('a'), null, 'expired');
  c.set('a', { id: 'a' });
  valid = false;
  assert.equal(c.get('a'), null, 'invalidated by the validator');
  valid = true;
  c.set('a', { id: 'a' });
  c.set('b', { id: 'b' });
  c.get('a');
  c.set('c', { id: 'c' });
  assert.equal(c.get('b'), null, 'least recently used dropped');
  assert.ok(c.get('a') && c.get('c'));
  assert.equal(c.invalidate((p) => p.id === 'a'), 1);
  assert.equal(c.size, 1);
});

test('key helpers: bandwidth jitter shares a bucket; key order does not matter', () => {
  assert.equal(bandwidthBucket(30000), bandwidthBucket(31000));
  assert.notEqual(bandwidthBucket(30000), bandwidthBucket(20000));
  assert.equal(bandwidthBucket(null), null);
  assert.equal(stableJson({ b: 1, a: [1, { y: 2, x: undefined, z: null }] }), stableJson({ a: [1, { z: null, y: 2 }], b: 1 }));
});

/* --------------------------- integration: prepare --------------------------- */

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { authenticate, createUser, issueToken } = await import('../src/services/auth.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { listSessions, getSession, warmSlots, planCache, stopAllSessions, stopSession, warmTuning } = await import('../src/services/playback.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { buildApp } = await import('../src/app.ts');
const { jobLoad, softwareTarget, worksOn } = await import('../src/services/gpuSelect.ts');
const { lastChoices } = await import('../src/services/placing.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const { workerName } = await import('../src/services/workers/registry.ts');
const { card, entriesOf, helper, processor, report, takesPlace, thisServer } = await import('./computers.ts');
const { fakeConverter, lacking, listenedTo, until } = await import('./film-fake.ts');
const { pass } = await import('./film-jobs.ts');

const user = await createUser({ username: 'warmuser', password: 'pw-123456' });
warmTuning.minIntervalMs = 0;
const tokA = issueToken(user.id, { deviceId: 'warm-a', deviceName: 'A', platform: 'web' }).token;
const tokB = issueToken(user.id, { deviceId: 'warm-b', deviceName: 'B', platform: 'web' }).token;
const tokC = issueToken(user.id, { deviceId: 'warm-c', deviceName: 'C', platform: 'web' }).token;
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-warm-'));
const mk = (name: string, vcodec: string[], size = '320x240') => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=24:d=20`, '-f', 'lavfi', '-i', 'sine=d=20', '-shortest', '-pix_fmt', 'yuv420p', ...vcodec, '-c:a', 'aac', path.join(root, name)]).status, 0);
mk('Direct One (2021).mp4', ['-c:v', 'libx264', '-preset', 'ultrafast']);
mk('Remux One (2021).mkv', ['-c:v', 'libx264', '-preset', 'ultrafast']);
mk('Transcode One (2021).mkv', ['-c:v', 'mpeg4'], '1280x720');
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('warm-movies', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
await scanLibrary('warm-movies');
const idOf = (prefix: string) => db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'warm-movies' AND title LIKE ?", `${prefix}%`)!.id;
const historyCount = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history WHERE user_id = ?', user.id)!.n;
const prepare = (tok: string, itemId: string, body: object = {}) => app.inject({ method: 'POST', url: `/api/v1/playback/${itemId}/prepare`, headers: auth(tok), payload: body });
const start = (tok: string, itemId: string, body: object = {}) => app.inject({ method: 'POST', url: `/api/v1/playback/${itemId}`, headers: auth(tok), payload: body });
const stopSessionReq = (tok: string, sid: string) => app.inject({ method: 'DELETE', url: `/api/v1/playback/sessions/${sid}`, headers: auth(tok) });

test('prepare (remux) warms a job without a session, history or stream-limit use; start adopts it', async () => {
  const id = idOf('Remux One');
  const h0 = historyCount();
  const r = await prepare(tokA, id, { startMs: 0 });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().method, 'remux');
  assert.equal(r.json().warm, 'job');
  assert.equal(listSessions().length, 0, 'no session from prepare');
  assert.equal(historyCount(), h0, 'no history from prepare');
  assert.equal(warmSlots.size, 1);
  const warmJobId = warmSlots.entries()[0].job.spawned.job.id;
  // Preparing again (still hovering) keeps the same job.
  assert.equal((await prepare(tokA, id, { startMs: 0 })).json().warm, 'job');
  assert.equal(warmSlots.entries()[0].job.spawned.job.id, warmJobId);

  const s = await start(tokA, id, { startMs: 0 });
  assert.equal(s.statusCode, 200, s.body);
  const sid = s.json().sessionId;
  assert.equal(getSession(sid)?.job?.id, warmJobId, 'the warm job became the session job');
  assert.equal(warmSlots.size, 0);
  assert.equal(historyCount(), h0 + 1);
  // The adopted stream plays.
  const m = await app.inject({ method: 'GET', url: `/api/v1/stream/hls/${sid}/master.m3u8`, headers: auth(tokA) });
  assert.equal(m.statusCode, 200);
  assert.match(m.body, /#EXTINF/);
  assert.match(m.body, /^#EXT-X-START:TIME-OFFSET=0\.000,PRECISE=YES$/m);
  await stopSessionReq(tokA, sid);
});

test('Start Over discards a remux prepared a few seconds into the film', async () => {
  const id = idOf('Remux One');
  await prepare(tokA, id, { startMs: 3000 });
  const warm = warmSlots.entries()[0].job.spawned;
  assert.equal(warm.streamStartMs, 3000);
  const s = await start(tokA, id, { startMs: 0 });
  assert.equal(s.statusCode, 200, s.body);
  assert.equal(s.json().streamStartMs, 0);
  assert.equal(warm.job.killed, true);
  await stopSessionReq(tokA, s.json().sessionId);
});

// Jellyfin apps play from media time 0 and seek themselves: a remux (a growing playlist) can't be seeked ahead.
const setPosition = (itemId: string, ms: number) => db.run(
  'INSERT INTO user_data (user_id, item_id, position_ms) VALUES (?, ?, ?) ON CONFLICT(user_id, item_id) DO UPDATE SET position_ms = excluded.position_ms',
  user.id, itemId, ms,
);

test('fullTimeline: a resumed remux-able item with no startMs is transcoded', async () => {
  const id = idOf('Remux One');
  setPosition(id, 5000);
  const s = await start(tokA, id, { fullTimeline: true });
  assert.equal(s.statusCode, 200, s.body);
  assert.equal(s.json().method, 'transcode');
  assert.equal(s.json().streamStartMs, 0);
  await stopSessionReq(tokA, s.json().sessionId);
  setPosition(id, 0);
});

test('fullTimeline: the same item from position 0 is transcoded too', async () => {
  const id = idOf('Remux One');
  setPosition(id, 0);
  const s = await start(tokA, id, { fullTimeline: true });
  assert.equal(s.statusCode, 200, s.body);
  assert.equal(s.json().method, 'transcode');
  await stopSessionReq(tokA, s.json().sessionId);
});

test('without fullTimeline the same resumed request still remuxes', async () => {
  const id = idOf('Remux One');
  setPosition(id, 5000);
  const s = await start(tokA, id, {});
  assert.equal(s.statusCode, 200, s.body);
  assert.equal(s.json().method, 'remux');
  await stopSessionReq(tokA, s.json().sessionId);
  setPosition(id, 0);
});

test('noDirectPlay: a direct-playable item is remuxed', async () => {
  const id = idOf('Direct One');
  const d = await start(tokA, id, {});
  assert.equal(d.json().method, 'direct', 'control: direct without the flag');
  await stopSessionReq(tokA, d.json().sessionId);
  const s = await start(tokA, id, { noDirectPlay: true });
  assert.equal(s.statusCode, 200, s.body);
  assert.equal(s.json().method, 'remux');
  await stopSessionReq(tokA, s.json().sessionId);
});

test('a start with a different request does not adopt the warm job (and stops it)', async () => {
  const id = idOf('Remux One');
  await prepare(tokA, id, {});
  const warm = warmSlots.entries()[0].job.spawned.job;
  const s = await start(tokA, id, { audioStreamIndex: 99, forceTranscode: true });
  assert.equal(s.statusCode, 200, s.body);
  assert.notEqual(getSession(s.json().sessionId)?.job?.id, warm.id);
  assert.equal(warm.killed, true, 'unused warm job stopped');
  assert.equal(warmSlots.size, 0);
  await stopSessionReq(tokA, s.json().sessionId);
});

test('prepare: direct play only caches the decision and returns a preload URL; metered clients get no job', async () => {
  const d = await prepare(tokA, idOf('Direct One'));
  assert.equal(d.statusCode, 200, d.body);
  assert.equal(d.json().method, 'direct');
  assert.equal(d.json().warm, 'decision');
  assert.match(d.json().preloadUrl, /^\/api\/v1\/stream\/direct\/.+\?token=/);
  const m = await prepare(tokA, idOf('Remux One'), { metered: true });
  assert.equal(m.json().warm, 'decision');
  assert.equal(m.json().reason, 'metered');
  assert.equal(warmSlots.size, 0);
  assert.equal(listSessions().length, 0);
});

test('prepare never warms a transcode while the transcoder is busy; a real start reclaims warm capacity', async () => {
  const prev = getSettings().transcoding;
  updateSettings({ transcoding: { ...prev, maxConcurrent: 1 } });
  try {
    const t = idOf('Transcode One');
    // Device A warms a transcode (transcoder idle).
    const w = await prepare(tokA, t);
    assert.equal(w.json().method, 'transcode');
    assert.equal(w.json().warm, 'job');
    // Device B starts a real transcode: A's warm job gives way instead of B getting "server busy".
    const s = await start(tokB, t);
    assert.equal(s.statusCode, 200, s.body);
    assert.equal(warmSlots.size, 0, 'warm transcode reclaimed');
    // Now the transcoder is busy: A only gets the decision.
    const busy = await prepare(tokA, t, { startMs: 4000 });
    assert.equal(busy.json().warm, 'decision');
    assert.equal(busy.json().reason, 'busy');
    await stopSessionReq(tokB, s.json().sessionId);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
  }
});

test('encoders running outside play sessions (downloads, TVs, live re-encodes) count against the transcode limit', async () => {
  const { countEncoders, encoderLoad } = await import('../src/services/playback.ts');
  const prev = getSettings().transcoding;
  updateSettings({ transcoding: { ...prev, maxConcurrent: 1 } });
  let others = 1;
  countEncoders('test-elsewhere', () => others);
  try {
    assert.equal(encoderLoad(), 1);
    const t = idOf('Transcode One');
    // (Not B: it has played this title a moment ago, and a film that is already playing is never refused.)
    const busy = await start(tokC, t);
    assert.equal(busy.statusCode, 503, busy.body);
    assert.equal(busy.json().error, 'transcoder_busy');
    assert.equal((await prepare(tokA, t)).json().reason, 'busy', 'nor warmed');
    others = 0;
    const s = await start(tokB, t);
    assert.equal(s.statusCode, 200, s.body);
    await stopSessionReq(tokB, s.json().sessionId);
  } finally {
    others = 0;
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
  }
});

test('adaptive transcode: the warm rendition manager is adopted', async () => {
  const t = idOf('Transcode One');
  const body = { adaptive: true, measuredBandwidth: 20000, startMs: 0 };
  assert.equal((await prepare(tokA, t, body)).json().warm, 'job');
  const warm = warmSlots.entries()[0].job.spawned;
  assert.ok(warm.abr, 'adaptive warm job');
  const s = await start(tokA, t, body);
  assert.equal(s.statusCode, 200, s.body);
  assert.equal(getSession(s.json().sessionId)?.abr, warm.abr);
  assert.ok(s.json().renditions?.length > 1);
  await stopSessionReq(tokA, s.json().sessionId);
});

test('decision cache: reused by start, invalidated by settings changes and a rescanned file', async () => {
  const id = idOf('Direct One');
  planCache.invalidate();
  await prepare(tokA, id);
  assert.equal(planCache.size, 1);
  const [key] = [...(planCache as any).map.keys()];
  assert.ok(planCache.get(key), 'cached');
  // Settings change: a new settings object, every plan is stale.
  updateSettings({ transcoding: { ...getSettings().transcoding } });
  assert.equal(planCache.get(key), null, 'stale after a settings change');
  await prepare(tokA, id);
  assert.ok(planCache.get(key));
  // The file was rescanned (new mtime / probe data).
  db.run("UPDATE media SET mtime = COALESCE(mtime, 0) + 1 WHERE item_id = ?", id);
  assert.equal(planCache.get(key), null, 'stale after the media row changed');
  // A different device (or request) has its own plan.
  await prepare(tokA, id);
  await prepare(tokB, id);
  assert.equal(planCache.size, 2);
  assert.equal(listSessions().length, 0);
});

test('a device flicking through items does not churn encoders (one new warm job per second)', async () => {
  warmTuning.minIntervalMs = 1000;
  await new Promise((r) => setTimeout(r, 1100)); // past earlier tests' warm jobs on this device
  try {
    assert.equal((await prepare(tokA, idOf('Remux One'), { startMs: 0 })).json().warm, 'job');
    const r = await prepare(tokA, idOf('Transcode One'), { startMs: 0 });
    assert.equal(r.json().warm, 'decision');
    assert.equal(r.json().reason, 'capacity');
    // The same item again only refreshes the warm job (no new encoder): allowed.
    assert.equal((await prepare(tokA, idOf('Remux One'), { startMs: 0 })).json().warm, 'job');
  } finally {
    warmTuning.minIntervalMs = 0;
    warmSlots.clear();
  }
});

/* --------------------------- integration: who converts it, asked again at Play --------------------------- */

// From here on the converter is a fake one (film-fake.ts), and the computer that helps this server is made up (computers.ts).

afterEach(() => {
  stopAllSessions();
  warmSlots.clear();
});

let films = 0;
/** A film that no player here takes as it is, or a song. `media`: what else is known of its file. */
function film(type: 'movie' | 'track' = 'movie', media: Record<string, unknown> = {}): string {
  const id = `warm-film-${++films}`;
  const file = path.join(root, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  const now = new Date().toISOString();
  db.insert('items', { id, library_id: 'warm-movies', type, title: 'Film', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now });
  const { size, mtimeMs } = fs.statSync(file);
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: 7_200_000, size, mtime: Math.floor(mtimeMs), probed_at: now, container: 'mkv', bitrate: 8000, hdr: 0, video_range: 'null', subs: '[]',
    ...(type === 'track' ? {} : { width: 1920, height: 1080, video_codec: 'vc1' }), audio: JSON.stringify([{ index: 1, codec: 'eac3', language: 'eng', title: null, channels: 6, default: true, formatLabel: 'E-AC-3' }]), ...media,
  });
  return id;
}

/** Its trailer, which is shown without sound beside what plays. */
function trailer(): string {
  const id = film();
  db.run("UPDATE items SET type = 'video', parent_id = ?, extra = '{\"extraType\":\"trailer\"}' WHERE id = ?", film(), id);
  return id;
}

let players = 0;
function player() {
  const { token } = issueToken(user.id, { deviceId: `warm-player-${++players}`, deviceName: 'Player', platform: 'web' });
  const { deviceRowId } = authenticate(token)!;
  const asks = { startMs: 0, deviceProfile: { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] } };
  return {
    /** The conversion that is prepared, or `reason`: why there is none. */
    prepares: async (id: string, o: object = {}): Promise<{ job: TranscodeJob | null; reason: string | null }> => {
      const { warm, reason } = (await prepare(token, id, { ...asks, ...o })).json();
      return { job: warm === 'job' ? warmSlots.entries().find((e) => e.device === deviceRowId)!.job.spawned.job : null, reason };
    },
    /** Its session. null: the server is busy. */
    plays: async (id: string, o: object = {}): Promise<PlaySession | null> => {
      const r = await start(token, id, { ...asks, ...o });
      if (r.statusCode === 503 && r.json().error === 'transcoder_busy') return null;
      assert.equal(r.statusCode, 200, r.body);
      return getSession(r.json().sessionId)!;
    },
    gets: async (session: PlaySession, file: string) => (await app.inject({ url: `/api/v1/stream/hls/${session.id}/${file}`, headers: auth(token) })).statusCode,
  };
}
/** Which computer converts it, and with what. null: nobody. */
const where = (its: { job: TranscodeJob | null } | null) => (its?.job ? `${its.job.entry.workerId ? workerName(its.job.entry.workerId) : 'here'} ${its.job.entry.hw}` : null);

type Helper = ReturnType<typeof helper>;
type Transcoding = ServerSettings['transcoding'];
const BY_RULE = ['Basic', 'Automatic'] as const;
/** How a film gets to the computer that helps: by what everybody has to spare, in Basic mode and with Automatic, or by a list, where that computer comes first. */
const WAYS = [...BY_RULE, 'a list'] as const;
/**
 * This server has a processor, so many times as fast as a film plays, and another computer helps it, with the device `its`. `maxJobs`: how many films its
 * entry takes, in a list and with Automatic.
 */
function house(t: TestContext, way: typeof WAYS[number], fullHd: number, its: HwMethodResult, { maxJobs, ...more }: Partial<Transcoding> & { maxJobs?: number } = {}) {
  const pc = helper(t, 'PC', [its], { use: 'auto', keepsRuns: true });
  const targets = [{ id: 'pc', enabled: true, workerId: pc.id, hwAccel: its.hwAccel, deviceKey: its.deviceKey, maxJobs }, { id: 'here', enabled: true, hwAccel: 'none' as const, deviceKey: 'cpu' }];
  thisServer(t, [processor({ fullHd })], {
    maxConcurrent: 10, segmentSeconds: 4, ...(way === 'Basic' ? {} : { mode: 'advanced', balancing: way === 'Automatic' ? 'automatic' : 'priority', softwareFallback: true, targets }), ...more,
  });
  return { ...pc, device: { ...pc.entries()[0], entryId: 'pc' } };
}
/** Films of others are converted there from now on. Answers what ends them. */
const othersAt = (t: TestContext, at: ResolvedTarget, n: number) => {
  const ids = Array.from({ length: n }, () => takesPlace(t, at));
  return () => ids.forEach((id) => jobLoad.delete(id));
};

for (const way of WAYS) {
  for (const [what, happens] of [
    ['goes away', (pc: Helper) => pc.leaves()], ['is paused', (pc: Helper) => pc.is({ paused: true })], ['is never to help any more', (pc: Helper) => setUse(pc.id, 'never')],
  ] as const) {
    test(`${way}: the computer of a prepared film ${what} before Play: a new start elsewhere, no wait`, async (t) => {
      const fake = fakeConverter();
      const pc = house(t, way, 2.5, processor({ fullHd: 5 }));
      const [d, id] = [player(), film()];
      const prepared = await d.prepares(id);
      assert.equal(where(prepared), 'PC none');
      happens(pc);
      const session = (await d.plays(id))!;
      assert.deepEqual([where(session), prepared.job!.killed, fake.begun], ['here none', true, 1]);
      assert.equal(await d.gets(session, 'seg0.ts'), 200);
    });
  }
}

for (const way of WAYS) {
  test(`${way}: the computer of a prepared film gets other films before Play: ${way === 'a list' ? 'it goes on there, as ever' : 'with two of them another device does better, and it begins anew there; with one it still does well enough, and goes on'}`, async (t) => {
    const fake = fakeConverter();
    const pc = house(t, way, 2, processor({ fullHd: 2.5 }));
    for (const n of [2, 1]) {
      const goesOn = way === 'a list' || n === 1;
      const [d, id] = [player(), film()];
      const prepared = await d.prepares(id);
      assert.equal(where(prepared), 'PC none');
      const end = othersAt(t, pc.device, n);
      const { begun } = fake;
      const session = (await d.plays(id))!;
      assert.deepEqual([where(session), session.job === prepared.job, prepared.job!.killed, fake.begun - begun], goesOn ? ['PC none', true, false, 0] : ['here none', false, true, 1], `${n} more`);
      stopSession(session.id);
      end();
    }
  });
}

for (const way of BY_RULE) {
  for (const [at, here, there] of [['here none', 2.5, 0.9], ['PC none', 0.5, 2.5]] as const) {
    test(`${way}: the machine of a prepared film (${at}) has less than that needs by now, and nobody does better: Play takes it over, and it isn't started twice`, async (t) => {
      const fake = fakeConverter();
      const pc = house(t, way, here, processor({ fullHd: there }));
      const [d, id] = [player(), film()];
      const { job } = await d.prepares(id);
      assert.equal(where({ job }), at);
      othersAt(t, job!.entry, 2);
      const begun = [fake.begun, pc.runs.length];
      const session = (await d.plays(id))!;
      assert.deepEqual([session.job === job, job!.killed, fake.begun, pc.runs.length], [true, false, ...begun]);
    });
  }

  test(`${way}: this server gets two films before Play, and a computer that isn't comfortable either does better by now: a prepared film begins anew there`, async (t) => {
    fakeConverter();
    house(t, way, 2.5, processor({ fullHd: 1.2 }));
    const [d, id] = [player(), film()];
    const prepared = await d.prepares(id);
    assert.equal(where(prepared), 'here none');
    othersAt(t, softwareTarget(), 2);
    assert.deepEqual([where(await d.plays(id)), prepared.job!.killed], ['PC none', true]);
  });

  test(`${way}: this server is above its limit by now, and a computer has room again: the viewer's next film was prepared here, and begins anew there, though this server would do it well`, async (t) => {
    fakeConverter();
    const pc = house(t, way, 20, processor({ fullHd: 5 }), { maxConcurrent: 2 });
    pc.is({ paused: true });
    const [d, next] = [player(), film()];
    assert.equal(where(await d.plays(film())), 'here none');
    const prepared = await d.prepares(next);
    assert.equal(where(prepared), 'here none');
    othersAt(t, softwareTarget(), 2);
    pc.is({});
    assert.deepEqual([where(await d.plays(next)), prepared.job!.killed], ['PC none', true]);
  });

  test(`${way}: nobody who has room does a prepared film well enough by now: refused like any new film, and what was prepared ends`, async (t) => {
    fakeConverter();
    const pc = house(t, way, 2.5, processor({ fullHd: 5 }), { maxConcurrent: 1 });
    const [d, id] = [player(), film()];
    const prepared = await d.prepares(id);
    assert.equal(where(prepared), 'PC none');
    othersAt(t, softwareTarget(), 1);
    const end = othersAt(t, pc.device, 5);
    assert.deepEqual([await d.plays(id), prepared.job!.killed], [null, true]);
    end();
    assert.equal(where(await d.plays(id)), 'PC none');
  });

  test(`${way}: a film is prepared only where that is comfortable, and what its device plays goes on there until Play`, async (t) => {
    fakeConverter();
    house(t, way, 1.2, processor({ fullHd: 2.5 }));
    const [d, next] = [player(), film()];
    assert.equal(where(await d.plays(film())), 'PC none');
    // (Until Play there would be two films at that computer.)
    const { job, reason } = await d.prepares(next);
    assert.deepEqual([where({ job }), reason], [null, 'busy']);
    assert.equal(where(await d.plays(next)), 'PC none');
    stopAllSessions();
    assert.equal(where(await d.prepares(film())), 'PC none');
  });

  test(`${way}: a film goes to another computer: what others have prepared goes on, though this server is full with it; it ends for a film that is converted here`, async (t) => {
    fakeConverter();
    const pc = house(t, way, 2.5, card({ fullHd: 10 }), { maxConcurrent: 1 });
    pc.is({ paused: true });
    const prepared = await player().prepares(film());
    assert.equal(where(prepared), 'here none');
    pc.is({});
    assert.deepEqual([where(await player().plays(film())), prepared.job!.killed], ['PC nvenc', false]);
    pc.is({ paused: true });
    assert.deepEqual([where(await player().plays(film())), prepared.job!.killed], ['here none', true]);
  });

  test(`${way}: the memory that a prepared film has at its computer isn't missing for that film at Play`, async (t) => {
    fakeConverter();
    const pc = house(t, way, 2.5, processor({ fullHd: 5 }));
    pc.is({ freeMemory: 0.9e9 });
    const [d, id] = [player(), film()];
    const { job } = await d.prepares(id);
    assert.equal(where({ job }), 'PC none');
    pc.is({ freeMemory: 0.3e9 });
    assert.equal(where(await player().plays(film())), 'here none', 'another film');
    assert.equal((await d.plays(id))!.job, job);
  });
}

test('the last place of a card is held by a prepared film, by the limit of its entry: the real start gets it, and only that film ends', async (t) => {
  fakeConverter();
  const pc = house(t, 'Automatic', 2.5, card({ fullHd: 100 }), { maxJobs: 1 });
  pc.is({ paused: true });
  const elsewhere = await player().prepares(film());
  pc.is({});
  const there = await player().prepares(film());
  assert.deepEqual([where(elsewhere), where(there)], ['here none', 'PC nvenc']);
  assert.equal(where(await player().plays(film())), 'PC nvenc');
  assert.deepEqual([elsewhere.job!.killed, there.job!.killed], [false, true]);
  assert.equal(where(await player().plays(film())), 'here none', 'a film that plays keeps its place');
});

test('the last places of a card are held by prepared films, by NVIDIA\'s limit: each real start gets one, and the oldest of them ends', async (t) => {
  fakeConverter();
  const pc = house(t, 'Basic', 2.5, card({ fullHd: 100 }));
  othersAt(t, pc.device, 10);
  const [first, second] = [await player().prepares(film()), await player().prepares(film())];
  assert.deepEqual([where(first), where(second)], ['PC nvenc', 'PC nvenc']);
  for (const ended of [[true, false], [true, true]]) {
    assert.equal(where(await player().plays(film())), 'PC nvenc');
    assert.deepEqual([first.job!.killed, second.job!.killed], ended);
  }
  assert.equal(where(await player().plays(film())), 'here none', 'films that play keep their places');
});

test('NVIDIA\'s limit holds for all its cards in a computer: a real start gets the last place at one of them from a prepared film at the other', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 1000 }), card({ fullHd: 100, key: 'pci:2', gpuIndex: 1 })], { use: 'auto' });
  thisServer(t, [processor({ fullHd: 2.5 })], { maxConcurrent: 10 });
  const [fast, other] = pc.entries();
  othersAt(t, fast, 10);
  const { job } = await player().prepares(film());
  assert.equal(job!.entry.entryId, other.entryId, 'the other one has more to spare');
  othersAt(t, other, 1);
  const session = (await player().plays(film()))!;
  assert.deepEqual([session.job!.entry.entryId, job!.killed], [fast.entryId, true]);
});

/** The other computer is the only one in the list, and takes one film. */
function onlyThatOne(t: TestContext, way: 'Automatic' | 'a list') {
  const pc = house(t, way, 2.5, processor({ fullHd: 5 }), { maxConcurrent: 1, maxJobs: 1 });
  const { transcoding } = getSettings();
  updateSettings({ transcoding: { ...transcoding, softwareFallback: false, targets: transcoding.targets!.filter(({ id }) => id === 'pc') } });
  return pc;
}

test('a list: a prepared film holds the only place, and nobody else takes films: the real start gets it, and isn\'t refused', async (t) => {
  fakeConverter();
  onlyThatOne(t, 'a list');
  const prepared = await player().prepares(film());
  const another = await player().prepares(film());
  assert.deepEqual([where(prepared), where(another), another.reason], ['PC none', null, 'busy']);
  assert.deepEqual([where(await player().plays(film())), prepared.job!.killed], ['PC none', true]);
  assert.equal(await player().plays(film()), null, 'a film that plays keeps its place');
});

test('a list: the only entry is full with films that play too, and a film that was playing already goes there all the same: no prepared one ends for that', async (t) => {
  fakeConverter();
  const pc = onlyThatOne(t, 'a list');
  pc.leaves();
  const [d, id] = [player(), film()];
  assert.equal(where(await d.plays(id)), 'here none', 'nobody else is there');
  pc.comes();
  const prepared = await player().prepares(film());
  assert.equal(where(prepared), 'PC none');
  othersAt(t, pc.device, 1);
  assert.deepEqual([where(await d.plays(id)), prepared.job!.killed], ['PC none', false]);
});

test('a song that is converted takes the last place on this server from a prepared film, as a film does', async (t) => {
  fakeConverter();
  thisServer(t, [processor()], { maxConcurrent: 1, segmentSeconds: 4 });
  const prepared = await player().prepares(film());
  assert.equal(where(prepared), 'here none');
  assert.ok(await player().plays(film('track')));
  assert.equal(prepared.job!.killed, true);
});

/** This server alone, with a list: its processor takes so many films there, and behind that it stands once more, as the last resort. */
const alone = (t: TestContext, { maxJobs = 1, ...more }: Partial<Transcoding> & { maxJobs?: number } = {}) => thisServer(t, [processor()], {
  maxConcurrent: 10, segmentSeconds: 4, mode: 'advanced', balancing: 'priority', softwareFallback: true, targets: [{ id: 'one-film', enabled: true, hwAccel: 'none', deviceKey: 'cpu', maxJobs }], ...more,
});
/** Its entry, and whether it has ended. */
const ofList = ({ job }: { job: TranscodeJob | null }) => [job!.entry.entryId, job!.killed];

test('a list without other computers: a prepared film keeps the place at its entry, as ever, and the real start goes to the next one', async (t) => {
  fakeConverter();
  alone(t);
  const { job } = await player().prepares(film());
  const session = (await player().plays(film()))!;
  assert.deepEqual([job!.entry.entryId, session.job!.entry.entryId, job!.killed], ['one-film', 'software', false]);
});

for (const [what, limit, asked, media] of [['one film', 1, {}, {}], ['two films, in Auto', 2, { adaptive: true }, {}], ['one film, of unknown length', 1, {}, { duration_ms: 0 }]] as const) {
  test(`a list without other computers: its entry takes as many as this server (${what}), and a prepared film holds the last place: that ends for the real start, which gets the place, as ever`, async (t) => {
    fakeConverter();
    alone(t, { maxConcurrent: limit, maxJobs: limit });
    othersAt(t, { ...softwareTarget(), entryId: 'one-film' }, limit - 1);
    const prepared = await player().prepares(film('movie', media), asked);
    assert.deepEqual(ofList(prepared), ['one-film', false]);
    const session = (await player().plays(film(), asked))!;
    assert.deepEqual([ofList(session), ofList(prepared)], [['one-film', false], ['one-film', true]]);
    assert.equal(await player().plays(film()), null, 'a film that plays keeps its place');
  });
}

test('Basic mode without other computers: this server takes as many as NVIDIA\'s limit, and a prepared film holds the last place at the card: the real start gets it, as ever', { skip: lacking('h264_nvenc') }, async (t) => {
  fakeConverter();
  const gpu = card();
  thisServer(t, [gpu, processor()], { hwAccel: 'nvenc', maxConcurrent: 12, segmentSeconds: 4 });
  othersAt(t, entriesOf(report([gpu]))[0], 11);
  const prepared = await player().prepares(film());
  assert.equal(where(prepared), 'here nvenc');
  assert.deepEqual([where(await player().plays(film())), prepared.job!.killed], ['here nvenc', true]);
});

test('a list without other computers: at this server\'s limit only the oldest prepared film ends, so the entry that a younger one holds stays full, as ever', async (t) => {
  fakeConverter();
  alone(t, { maxConcurrent: 2 });
  const end = othersAt(t, { ...softwareTarget(), entryId: 'one-film' }, 1);
  const oldest = await player().prepares(film());
  end();
  const younger = await player().prepares(film());
  assert.deepEqual([oldest, younger].map(ofList), [['software', false], ['one-film', false]]);
  const starts = async () => ofList((await player().plays(film()))!);
  assert.deepEqual([await starts(), ...[oldest, younger].map(ofList)], [['software', false], ['software', true], ['one-film', false]]);
  assert.deepEqual([await starts(), ofList(younger)], [['one-film', false], ['one-film', true]]);
});

test('a list with another computer behind this server: the only place here is held by a prepared film: the real start gets it, as ever, and the next one goes to that computer', async (t) => {
  fakeConverter();
  house(t, 'a list', 2.5, processor({ fullHd: 5 }), { maxConcurrent: 1 });
  const { transcoding } = getSettings();
  const [pc, here] = transcoding.targets!;
  updateSettings({ transcoding: { ...transcoding, targets: [{ ...here, maxJobs: 1 }, pc] } });
  const prepared = await player().prepares(film());
  assert.equal(where(prepared), 'here none');
  assert.deepEqual([where(await player().plays(film())), prepared.job!.killed], ['here none', true]);
  assert.equal(where(await player().plays(film())), 'PC none');
});

test('a list: a film goes to the other computer, which comes first: what is prepared here goes on, though this server is full with it', async (t) => {
  fakeConverter();
  const pc = house(t, 'a list', 2.5, processor({ fullHd: 5 }), { maxConcurrent: 1 });
  pc.is({ paused: true });
  const prepared = await player().prepares(film());
  assert.equal(where(prepared), 'here none');
  pc.is({});
  assert.deepEqual([where(await player().plays(film())), prepared.job!.killed], ['PC none', false]);
});

test('a list without other computers, at this server\'s limit: a muted trailer preview leaves the place to the film that its own device has prepared, and takes it from another one\'s, as ever', async (t) => {
  fakeConverter();
  alone(t, { maxConcurrent: 1 });
  const d = player();
  const prepared = await d.prepares(film());
  const first = (await d.plays(trailer(), { preview: true }))!;
  assert.deepEqual([first, prepared].map(ofList), [['software', false], ['one-film', false]]);
  stopSession(first.id);
  alone(t, { maxConcurrent: 2, maxJobs: 2 });
  const younger = await player().prepares(film());
  const second = (await d.plays(trailer(), { preview: true }))!;
  assert.deepEqual([second, prepared, younger].map(ofList), [['one-film', false], ['one-film', false], ['one-film', true]]);
});

test('a list: its only entry, which is full, takes what comes on a server alone, as ever: a muted trailer preview goes there too, and what its own device has prepared goes on. So does what somebody else has: to end that would make no room', async (t) => {
  fakeConverter();
  alone(t, { softwareFallback: false });
  const d = player();
  const [own, theirs] = [await d.prepares(film()), await player().prepares(film())];
  const preview = (await d.plays(trailer(), { preview: true }))!;
  assert.deepEqual([preview, own, theirs].map(ofList), Array(3).fill(['one-film', false]));
});

for (const [way, adaptive] of [['Basic', false], ['Automatic', true]] as const) {
  test(`${way}: the last place of a card is held by a film that a viewer has prepared${adaptive ? ', in Auto' : ''}: a muted trailer preview on the same page is made elsewhere, and Play takes the film over; from a film of somebody else it gets the place`, async (t) => {
    fakeConverter();
    const pc = house(t, way, 2.5, card({ fullHd: 100 }));
    othersAt(t, pc.device, 10);
    const end = othersAt(t, pc.device, 1);
    const [d, id] = [player(), film()];
    const { job } = await d.prepares(id, { adaptive });
    assert.equal(where({ job }), 'PC nvenc');
    const preview = (await d.plays(trailer(), { preview: true }))!;
    assert.deepEqual([where(preview), job!.killed], ['here none', false]);
    stopSession(preview.id);
    const session = (await d.plays(id, { adaptive }))!;
    assert.equal(session.job, job);
    stopSession(session.id);
    end();
    const [own, theirs] = [await d.prepares(film(), { adaptive }), await player().prepares(film())];
    assert.deepEqual([own, theirs].map(where), ['PC nvenc', 'PC nvenc']);
    assert.deepEqual([where(await d.plays(trailer(), { preview: true })), own.job!.killed, theirs.job!.killed], ['PC nvenc', false, true]);
  });
}

for (const way of ['Automatic', 'a list'] as const) {
  test(`${way}: a film that a viewer has prepared holds the only place, and nobody else takes films: a muted trailer preview is refused, and the film goes on`, async (t) => {
    fakeConverter();
    onlyThatOne(t, way);
    const [d, id] = [player(), film()];
    const { job } = await d.prepares(id);
    assert.equal(where({ job }), 'PC none');
    assert.deepEqual([await d.plays(trailer(), { preview: true }), job!.killed], [null, false]);
    assert.equal((await d.plays(id))!.job, job);
  });
}

for (const [way, at] of [['Automatic', 'here none'], ['a list', 'PC none']] as const) {
  test(`${way}: the only place of an entry (${at}) is held by a prepared film, and nobody knows how long that is: the real start gets the place, and that film ends`, async (t) => {
    fakeConverter();
    // (With Automatic a film of unknown length is always this server's.)
    if (way === 'Automatic') alone(t, { balancing: 'automatic' });
    else onlyThatOne(t, way);
    const prepared = await player().prepares(film('movie', { duration_ms: 0 }));
    const { entryId } = prepared.job!.entry;
    const session = (await player().plays(film()))!;
    assert.deepEqual([where(prepared), where(session), session.job!.entry.entryId === entryId, prepared.job!.killed], [at, at, true, true]);
    assert.equal(jobLoad.counts()[entryId], 1);
  });
}

for (const [what, media, asked, more] of [
  ['', {}, {}, {}], [', of unknown length', { duration_ms: 0 }, {}, {}], [', in Auto', {}, { adaptive: true }, {}],
  // (A film of unknown length goes by the list there, and the next one by the rule.)
  [', the first of unknown length, with Automatic', { duration_ms: 0 }, {}, { balancing: 'automatic', softwareFallback: false }],
] as const) {
  test(`a viewer looks at one title after the other${what}: what was prepared for the last one isn't in the way of the next, as ever`, async (t) => {
    fakeConverter();
    alone(t, more);
    const d = player();
    const first = await d.prepares(film('movie', media), asked);
    assert.deepEqual(ofList(first), ['one-film', false]);
    const second = await d.prepares(film('movie', what.includes('first') ? {} : media), asked);
    assert.deepEqual([where(second), second.reason], ['here none', null]);
    assert.deepEqual([first, second].map(ofList), [['one-film', true], ['one-film', false]]);
    // What somebody else has prepared holds its place all the same.
    const another = await player().prepares(film());
    assert.notEqual(another.job?.entry.entryId, 'one-film');
  });
}

test('a list without other computers: what a viewer plays holds its place at the entry until Play, so the next title is prepared at the next one, as ever', async (t) => {
  fakeConverter();
  alone(t);
  const d = player();
  assert.deepEqual(ofList((await d.plays(film()))!), ['one-film', false]);
  for (let i = 0; i < 2; i++) assert.deepEqual(ofList(await d.prepares(film())), ['software', false]);
});

// (By the rule a film of unknown length is always this server's.)
for (const [way, what, media] of [...WAYS.map((way) => [way, '', {}] as const), ['a list', ', of unknown length', { duration_ms: 0 }]] as const) {
  test(`${way}: the memory of what was prepared for a viewer's last title${what} is there for the next one`, async (t) => {
    fakeConverter();
    const pc = house(t, way, 2.5, processor({ fullHd: 5 }));
    pc.is({ freeMemory: 0.9e9 });
    const d = player();
    const first = await d.prepares(film('movie', media));
    assert.equal(where(first), 'PC none');
    assert.deepEqual([where(await d.prepares(film())), first.job!.killed], ['PC none', true]);
    assert.equal(where(await player().prepares(film())), 'here none', 'that of somebody else is taken');
  });
}

test('a server alone with 2 threads prepares as ever; with Automatic it does so only where that is comfortable', async (t) => {
  fakeConverter();
  thisServer(t, [processor({ threads: 2 })], { segmentSeconds: 4 });
  const [d, id] = [player(), film()];
  const { job } = await d.prepares(id);
  assert.equal(where({ job }), 'here none');
  assert.equal((await d.plays(id))!.job, job);
  stopAllSessions();
  updateSettings({ transcoding: { ...getSettings().transcoding, mode: 'advanced', balancing: 'automatic', targets: [] } });
  const none = await d.prepares(id);
  assert.deepEqual([where(none), none.reason], [null, 'busy']);
  assert.equal(where(await d.plays(id)), 'here none');
});

test('a server alone: the place that a prepared film would have at Play has gone to a film of somebody else, which had to come here: refused, and what was prepared ends', async (t) => {
  fakeConverter();
  thisServer(t, [processor()], { maxConcurrent: 1, segmentSeconds: 4 });
  const [d, id] = [player(), film()];
  const { job } = await d.prepares(id);
  assert.equal(where({ job }), 'here none');
  othersAt(t, softwareTarget(), 1);
  assert.deepEqual([await d.plays(id), job!.killed], [null, true]);
});

test('a film that no other computer can be given (text subtitles are drawn into it) is prepared as ever, whatever this server has to spare, and Play takes it over', async (t) => {
  fakeConverter();
  house(t, 'Basic', 0.8, processor({ fullHd: 5 }));
  const [d, o] = [player(), { subtitleStreamIndex: 2, burnSubtitles: true }];
  const id = film('movie', { subs: JSON.stringify([{ index: 2, codec: 'subrip', language: 'eng', title: null, default: false, forced: false, external: false }]) });
  const { job } = await d.prepares(id, o);
  assert.equal(where({ job }), 'here none');
  assert.equal((await d.plays(id, o))!.job, job);
});

for (const way of ['Automatic', 'a list'] as const) {
  test(`${way}: this server is above its limit, and what the viewer plays has its place here: for a prepared film that is none, and it isn't put on a full entry either`, async (t) => {
    fakeConverter();
    const pc = onlyThatOne(t, way);
    pc.leaves();
    const [d, next] = [player(), film()];
    assert.equal(where(await d.plays(film())), 'here none', 'nobody else is there');
    othersAt(t, softwareTarget(), 1);
    pc.comes();
    othersAt(t, pc.device, 1);
    const { job, reason } = await d.prepares(next);
    assert.deepEqual([where({ job }), reason], [null, 'busy']);
    assert.ok(await d.plays(next), 'Play goes ahead');
  });
}

for (const adaptive of [false, true]) {
  test(`a prepared film counts from Play on, and who converts it is said once${adaptive ? ', in Auto' : ''}`, async (t) => {
    fakeConverter();
    const pc = house(t, 'Basic', 2.5, processor({ fullHd: 5 }));
    const [d, id, next] = [player(), film(), film()];
    const count = () => worksOn(pc.device.physicalKey).length;
    const { job } = await d.prepares(id, { adaptive });
    const said = lastChoices();
    assert.deepEqual([where({ job }), count(), job!.id.startsWith(said.at(-1)!.id)], ['PC none', 0, true]);
    const session = (await d.plays(id, { adaptive }))!;
    assert.deepEqual([session.job === job, !!session.abr, count(), lastChoices()], [true, adaptive, 1, said]);
    // Now its computer goes away before Play.
    const prepared = await d.prepares(next, { adaptive });
    assert.equal(where(prepared), 'PC none');
    pc.leaves();
    assert.deepEqual([where(await d.plays(next, { adaptive })), prepared.job!.killed], ['here none', true]);
  });
}

test('through 30 titles in 60 s, with Prepare and Play mixed: at the end one film counts, on one device, and no converter is left', async (t) => {
  const { runs } = listenedTo();
  const pc = house(t, 'Basic', 2.5, processor({ fullHd: 5 }), { maxConcurrent: 2 });
  const d = player();
  const used = new Set<string | null>();
  for (let n = 0; n < 30; n++) {
    pass(2000);
    // (So that both computers get some of them.)
    pc.is({ paused: n % 5 > 2 });
    const id = film();
    if (n % 3 !== 1) await d.prepares(id);
    if (n % 3 !== 2) used.add(where(await d.plays(id)));
  }
  assert.deepEqual([...used].sort(), ['PC none', 'here none']);
  pc.is({});
  const session = (await d.plays(film()))!;
  const count = () => [pc.device, softwareTarget()].map((e) => worksOn(e.physicalKey).length);
  assert.deepEqual([where(session), count(), Object.values(jobLoad.counts())], ['PC none', [1, 0], [1]]);
  const atWork = () => [pc.runs.filter(({ jobId }) => !pc.ended.includes(jobId)).length, runs.filter(({ p }) => p.exitCode === null && p.signalCode === null).length];
  await until('the converters here have ended', () => atWork()[1] === 0);
  assert.deepEqual(atWork(), [1, 0]);
  stopSession(session.id);
  assert.deepEqual([count(), jobLoad.counts(), atWork()], [[0, 0], {}, [0, 0]]);
});
