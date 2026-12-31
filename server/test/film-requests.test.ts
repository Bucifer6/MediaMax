// A film's parts over real HTTP: what a player is told when a part isn't ready or won't come, what a request that was
// dropped leaves behind, short skips one after the other, and a start after the film turned out shorter than its file says.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { PlaybackInfo, PlaybackRequest } from '@mediamax/shared';

const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { ffmpegAvailable, filmEnd, filmTiming } = await import('../src/services/transcoder.ts');
const { getSession, listSessions, planCache, stopAllSessions, warmSlots } = await import('../src/services/playback.ts');
const { probe } = await import('../src/services/probe.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { diskCheck } = await import('../src/util/onDisk.ts');
const { buildApp } = await import('../src/app.ts');
const { fakeConverter, removeAll, sleep, until } = await import('./film-fake.ts');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-requests-'));
const user = await createUser({ username: 'film-requests', password: 'pw-123456', isAdmin: true });
updateSettings({ transcoding: { segmentSeconds: 4, maxConcurrent: 100, hwAccel: 'none' } as any });
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(root);
});
const usual = { ...filmTiming };
const realBytes = freeSpace.bytes;
const disk = { ...diskCheck };
const statSync = fs.statSync;
afterEach(() => {
  stopAllSessions();
  warmSlots.clear();
  planCache.invalidate();
  Object.assign(filmTiming, usual);
  freeSpace.bytes = realBytes;
  Object.assign(diskCheck, disk);
  fs.statSync = statSync;
});

/* ----------------------------------- films -------------------------------- */

const now = new Date().toISOString();
db.insert('libraries', { id: 'req-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** A film in the library; `file` when the converter really reads it. */
function film(seconds: number, file?: string): { id: string; file: string } {
  const id = `req-${++films}`;
  file ??= path.join(root, `${id}.mkv`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, 'never read: the converter is a fake one');
  db.insert('items', { id, library_id: 'req-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: seconds * 1000, added_at: now, updated_at: now });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: seconds * 1000, size: fs.statSync(file).size, mtime: Math.floor(fs.statSync(file).mtimeMs), probed_at: now, container: 'mkv', bitrate: 8000, width: 1920, height: 1080,
    video_codec: 'h264', hdr: 0, video_range: 'null', subs: '[]',
    audio: JSON.stringify([{ index: 1, codec: 'eac3', language: 'eng', title: null, channels: 6, default: true, formatLabel: 'E-AC-3' }]),
  });
  return { id, file };
}

/* ---------------------------------- a player ------------------------------ */

interface Answer { status: number; headers: http.IncomingHttpHeaders; body: Buffer; code?: string; ms: number }
let players = 0;
/** What a device says that has no H.264, so every film is converted. */
const deviceProfile = { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac'] };
/** One device: it starts films and asks for their files, each request on a connection of its own. */
function player() {
  const device = `req-${++players}`;
  const { token } = issueToken(user.id, { deviceId: device, deviceName: device, platform: 'web' });
  const send = (method: string, url: string, body?: object) => {
    const t = Date.now();
    let req!: http.ClientRequest;
    const answer = new Promise<Answer>((resolve, reject) => {
      req = http.request(`${base}/api/v1${url}`, { method, agent: false, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('error', reject);
        res.on('end', () => {
          const all = Buffer.concat(chunks);
          const code = res.statusCode! >= 400 ? (JSON.parse(all.toString()) as { error: string }).error : undefined;
          resolve({ status: res.statusCode!, headers: res.headers, body: all, code, ms: Date.now() - t });
        });
      });
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
    answer.catch(() => {});
    return { answer, drop: () => void req.destroy() };
  };
  return {
    async start(itemId: string, o: Partial<PlaybackRequest> = {}): Promise<PlaybackInfo> {
      const r = await send('POST', `/playback/${itemId}`, { startMs: 0, deviceProfile, ...o }).answer;
      assert.equal(r.status, 200, r.body.toString());
      const info = JSON.parse(r.body.toString()) as PlaybackInfo;
      assert.equal(info.method, 'transcode');
      return info;
    },
    /** As the page of a film does before Play. */
    async prepare(itemId: string, startMs: number): Promise<{ warm: string }> {
      const r = await send('POST', `/playback/${itemId}/prepare`, { startMs, deviceProfile }).answer;
      assert.equal(r.status, 200, r.body.toString());
      return JSON.parse(r.body.toString());
    },
    ask: (s: PlaybackInfo, file: string) => send('GET', `/stream/hls/${s.sessionId}/${file}`),
    get: (s: PlaybackInfo, file: string) => send('GET', `/stream/hls/${s.sessionId}/${file}`).answer,
  };
}
const jobOf = (s: PlaybackInfo) => getSession(s.sessionId)!.job as unknown as { dir: string; startNumber: number; film: { waiting: Set<unknown>; total: number } };
const parts = (playlist: Answer) => playlist.body.toString().match(/#EXTINF/g)!.length;

/* --------------------------------- answers -------------------------------- */

test('a part that takes too long: "ask again" instead of an error, for the init segment too', async () => {
  filmTiming.requestMs = 400;
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 1500 }));
  const p = player();
  const s = await p.start(film(7200).id);
  const r = await p.get(s, 'seg0.ts');
  assert.deepEqual([r.status, r.code, r.headers['retry-after']], [503, 'not_ready', '1']);
  assert.match(r.body.toString(), /This part is not ready yet, ask again/);
  assert.ok(r.ms >= 400 && r.ms < 1500, `${r.ms} ms`);
  await until('the part', () => fs.existsSync(path.join(jobOf(s).dir, 'seg0.ts')));
  assert.equal((await p.get(s, 'seg0.ts')).status, 200);
  assert.equal(fake.runs.length, 1);

  // E-AC-3 that is copied comes in fMP4.
  const s4 = await p.start(film(7200).id, { deviceProfile: { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac', 'eac3'] } });
  const init = await p.get(s4, 'init.mp4');
  assert.deepEqual([init.status, init.code, init.headers['retry-after']], [503, 'not_ready', '1']);
  await until('the part', () => fs.existsSync(path.join(jobOf(s4).dir, 'seg0.m4s')));
  assert.equal((await p.get(s4, 'init.mp4')).status, 200);
});

test('given up: 410; full disk: 503 with its own code, and the dashboard says so', async () => {
  let env: Record<string, string | number> = { FAKE_FAIL_AT: 0 };
  fakeConverter(() => env);
  const p = player();
  const s = await p.start(film(7200).id);
  const r = await p.get(s, 'seg0.ts');
  assert.deepEqual([r.status, r.code], [410, 'conversion_failed']);
  assert.match(r.body.toString(), /This film could not be converted/);
  env = { FAKE_EMPTY_AT: 0 };
  freeSpace.bytes = () => 0;
  // In several qualities as well.
  for (const [adaptive, file] of [[false, 'seg0.ts'], [true, 'r0_seg0.ts']] as const) {
    const full = await p.start(film(7200).id, { adaptive });
    const x = await p.get(full, file);
    assert.deepEqual([x.status, x.code, x.headers['retry-after']], [503, 'segment_disk_full', undefined]);
    assert.match(x.body.toString(), /The segment disk is full/);
    const shown = listSessions().find((a) => a.id === full.sessionId)!;
    assert.deepEqual(shown.transcodeInfo!.notes, ['The segment disk is full']);
    assert.ok(shown.details!.video!.notes.includes('The segment disk is full'));
  }
});

test('a request whose connection is closed waits no longer, and the same one again starts nothing new', async () => {
  for (const adaptive of [false, true]) {
    const fake = fakeConverter(() => ({ FAKE_PART_MS: 1500 }));
    const p = player();
    const s = await p.start(film(7200).id, { adaptive });
    const name = (n: number) => `${adaptive ? 'r0_' : ''}seg${n}.ts`;
    assert.equal((await p.get(s, name(0))).status, 200);
    for (const n of [2, 100]) {
      const first = p.ask(s, name(n));
      await until('the request', () => jobOf(s).film.waiting.size === 1);
      first.drop();
      await until('it to be dropped', () => jobOf(s).film.waiting.size === 0, 500);
      const again = await p.get(s, name(n));
      assert.equal(again.status, 200);
      assert.ok(again.ms < 3500, `${again.ms} ms`);
    }
    assert.deepEqual(fake.runs.map((r) => r.from), [0, 100]);
  }
});

test('nor does the request for the header of a part, where each has its own', async () => {
  for (const adaptive of [false, true]) {
    fakeConverter(() => ({ FAKE_FIRST_MS: 5000 }));
    const p = player();
    const s = await p.start(film(7200).id, { adaptive, headerPerPart: true, deviceProfile: { ...deviceProfile, audioCodecs: ['aac', 'eac3'] } });
    const { film: at } = jobOf(s);
    for (const n of [0, 100]) {
      const header = p.ask(s, `${adaptive ? 'r0_' : ''}seg${n}_init.mp4`);
      await until(`the request, adaptive: ${adaptive}`, () => at.waiting.size === 1);
      header.drop();
      await until(`it to be dropped, adaptive: ${adaptive}`, () => at.waiting.size === 0, 500);
    }
    assert.equal(jobOf(s).film, at);
  }
});

/* --------------------------------- skipping ------------------------------- */

test('short skips forward one after the other, at three times playing speed: the last one is answered within 5 s, unless it waits for the run that is about to make it', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 1333 }));
  const cases = [2, 3, 4].flatMap((step) => [300, 700, 1500].flatMap((apart) => [2, 3, 4].map((presses) => ({ step, apart, presses }))));
  const waited = await Promise.all(cases.map(async ({ step, apart, presses }, i) => {
    // Not all of them at once: starting converters is what a slow machine is slow at.
    await sleep(150 * i);
    const p = player();
    const s = await p.start(film(7200).id);
    for (const n of [0, 1]) assert.equal((await p.get(s, `seg${n}.ts`)).status, 200);
    let n = 1;
    let request = p.ask(s, `seg${(n += step)}.ts`);
    for (let k = 1; k < presses; k++) {
      await sleep(apart);
      request.drop();
      request = p.ask(s, `seg${(n += step)}.ts`);
    }
    const r = await request.answer;
    assert.equal(r.status, 200);
    return { step, presses, apart, ms: r.ms, own: jobOf(s).startNumber === n };
  }));
  // A part up to three beyond the one being made waits for the run (nextRun, rule 1), and at this speed those four parts alone take
  // 5.3 s. Every skip moves the run or waits for it, so whether the last one waits hangs on how fast each converter began.
  assert.deepEqual(waited.filter((w) => w.ms > (w.own ? 5000 : 4 * 1333 + 700)), [], JSON.stringify(waited));
  assert.deepEqual(new Set(waited.map((w) => w.own)), new Set([true, false]), JSON.stringify(waited));
});

test('one skip of four parts, and ten skips ahead, back and to the end of what is converted, at three times playing speed: each is answered within 6 s', async (t) => {
  fakeConverter(() => ({ FAKE_PART_MS: 1333 }));
  /** By so many parts, or to the first part that isn't there yet. */
  type Skip = number | 'end';
  const players: Skip[][] = [
    [4],
    [4, -2, 'end', 8, 'end', -7, 3, 'end', 75, -3],
    ['end', 2, -4, 15, 'end', 4, -8, 'end', 4, 4],
    [30, -30, 'end', 7, -2, 'end', 3, -12, 5, 'end'],
    [2, 'end', -3, 'end', 9, -9, 'end', 4, 'end', -75],
  ];
  const waited = await Promise.all(players.map(async (skips, i) => {
    await sleep(400 * i);
    const p = player();
    const s = await p.start(film(7200).id, { startMs: i ? 400_000 : 0 });
    let n = i ? 100 : 0;
    const times: { player: number; skip: Skip; to: number; ms: number }[] = [];
    for (const last = n + 1; n <= last; n++) assert.equal((await p.get(s, `seg${n}.ts`)).status, 200);
    for (const skip of skips) {
      // It is always at the next part, and gives that up when the viewer skips.
      const next = p.ask(s, `seg${n}.ts`);
      await sleep(i ? 700 : 0);
      if (skip === 'end') while (fs.existsSync(path.join(jobOf(s).dir, `seg${n}.ts`))) n++;
      // (The part played is the one before the next.)
      else n += skip - 1;
      next.drop();
      const r = await p.get(s, `seg${n}.ts`);
      assert.equal(r.status, 200);
      times.push({ player: i, skip, to: n++, ms: r.ms });
    }
    return times;
  }));
  const all = waited.flat();
  t.diagnostic(`${all.filter((w) => w.ms > 5000).length} of ${all.length} took over 5 s, the longest ${Math.max(...all.map((w) => w.ms))} ms`);
  assert.deepEqual(all.filter((w) => w.ms > 6000), [], JSON.stringify(all));
});

test('skips ahead and back at three times playing speed, with old requests that are never closed: each last one is answered as if it were alone', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 1333 }));
  await Promise.all([[108, 105], [107], [104, 108, 106]].map(async (skips, i) => {
    await sleep(300 * i);
    const p = player();
    const s = await p.start(film(7200).id, { startMs: 200_000 });
    assert.equal((await p.get(s, 'seg50.ts')).status, 200);
    for (const n of [100, ...skips.slice(0, -1)]) {
      p.ask(s, `seg${n}.ts`);
      await sleep(700);
    }
    const r = await p.get(s, `seg${skips.at(-1)}.ts`);
    assert.equal(r.status, 200);
    // One part, and the half second between two skips.
    assert.ok(r.ms < 3500, `from 100 over ${skips}: ${r.ms} ms`);
  }));
});

/* ------------------------------- the real end ----------------------------- */

test('a film that ends at 81 s although its file says 100: the next start has its real length', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 81 }));
  const p = player();
  const { id, file } = film(100);
  const s = await p.start(id, { startMs: 60_000 });
  assert.equal(s.durationMs, 100_000);
  assert.equal(parts(await p.get(s, 'master.m3u8')), 25);
  for (let n = 15; n <= 20; n++) assert.equal((await p.get(s, `seg${n}.ts`)).status, 200);
  const r = await p.get(s, 'seg21.ts');
  assert.deepEqual([r.status, r.code], [416, 'past_end']);
  assert.ok(r.ms < 1000, `${r.ms} ms`);
  await until('its end to be known', () => filmEnd(file) === 81);

  for (const adaptive of [false, true]) {
    const runs = fake.runs.length;
    const next = await p.start(id, { startMs: 90_000, adaptive });
    assert.deepEqual([next.durationMs, next.startMs], [81_000, 80_000]);
    assert.equal(getSession(next.sessionId)!.durationMs, 81_000);
    assert.equal(parts(await p.get(next, adaptive ? 'r0.m3u8' : 'master.m3u8')), 21);
    const last = await p.get(next, `${adaptive ? 'r0_' : ''}seg20.ts`);
    assert.equal(last.status, 200);
    assert.ok(last.body.length > 0);
    assert.deepEqual(fake.runs.slice(runs).map((x) => x.from), [20]);
  }
  // One that was prepared is taken over: nothing is converted a second time.
  const runs = fake.runs.length;
  const warm = player();
  assert.equal((await warm.prepare(id, 90_000)).warm, 'job');
  assert.equal(warmSlots.entries()[0].startSegment, 20);
  await until('the prepared run', () => fake.runs.length === runs + 1);
  const taken = await warm.start(id, { startMs: 90_000 });
  assert.deepEqual([taken.startMs, warmSlots.entries().length], [80_000, 0]);
  assert.equal((await warm.get(taken, 'seg20.ts')).status, 200);
  await sleep(700);
  assert.deepEqual(fake.runs.slice(runs).map((x) => x.from), [20]);
  // A start further back is where it was asked for.
  assert.equal((await p.start(id, { startMs: 40_000 })).startMs, 40_000);
});

test('a film whose end is known is started again: its share is asked for the file without the server waiting, and may be away', async () => {
  fakeConverter(() => ({ FAKE_SECONDS: 81 }));
  const p = player();
  const { id, file } = film(100);
  const s = await p.start(id, { startMs: 80_000 });
  assert.equal((await p.get(s, 'seg20.ts')).status, 200);
  assert.equal((await p.get(s, 'seg21.ts')).code, 'past_end');
  await until('its end to be known', () => filmEnd(file) === 81);

  // What a share says that is away: not "there is no such file".
  const away = () => Object.assign(new Error(`EHOSTDOWN: host is down, stat '${file}'`), { code: 'EHOSTDOWN' });
  let waitedFor = 0;
  fs.statSync = ((f: string, o: any) => {
    if (f !== file) return statSync(f, o);
    waitedFor++;
    throw away();
  }) as typeof fs.statSync;
  let asked = 0;
  diskCheck.stat = (f) => (f === file ? (asked++, Promise.reject(away())) : disk.stat(f));
  for (const adaptive of [false, true]) assert.equal((await p.start(id, { startMs: 0, adaptive })).durationMs, 81_000);
  assert.equal((await player().prepare(id, 90_000)).warm, 'job');
  assert.equal(warmSlots.entries()[0].startSegment, 20);
  // Once for its end by each of the three, and by the two that had to decide anew once more: has it changed since its scan?
  assert.deepEqual([asked, waitedFor], [5, 0]);

  // Another file has taken its place.
  diskCheck.stat = disk.stat;
  fs.writeFileSync(file, 'the whole film, which is longer than the first one was');
  assert.equal((await p.start(id, { startMs: 0 })).durationMs, 100_000);
  assert.equal(filmEnd(file), null);
});

test('a share that doesn\'t answer at all holds up only the start of its own film, and not for long', async () => {
  fakeConverter(() => ({ FAKE_SECONDS: 81 }));
  const p = player();
  // In a folder of its own: one that doesn't answer is left alone for a minute.
  const { id, file } = film(100, path.join(fs.mkdtempSync(path.join(root, 'share-')), 'film.mkv'));
  const s = await p.start(id, { startMs: 80_000 });
  assert.equal((await p.get(s, 'seg20.ts')).status, 200);
  assert.equal((await p.get(s, 'seg21.ts')).code, 'past_end');
  await until('its end to be known', () => filmEnd(file) === 81);
  diskCheck.waitMs = 2000;
  diskCheck.stat = (f) => (f === file ? new Promise(() => {}) : disk.stat(f));
  const t = Date.now();
  const start = p.start(id, { startMs: 0 });
  assert.equal((await player().start(film(7200).id)).durationMs, 7_200_000);
  assert.ok(Date.now() - t < 1500, `another film: ${Date.now() - t} ms`);
  assert.equal((await start).durationMs, 81_000);
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
});

test('a real film cut off at two thirds, skipped to near its stated end', { skip: !ffmpegAvailable() && 'ffmpeg not installed' }, async () => {
  const whole = path.join(root, 'whole.mkv');
  const made = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24', '-f', 'lavfi', '-i', 'sine=f=440', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '48', '-c:a', 'aac', whole]);
  assert.equal(made.status, 0, String(made.stderr));
  const cut = path.join(root, 'cut.mkv');
  fs.writeFileSync(cut, fs.readFileSync(whole).subarray(0, Math.round((fs.statSync(whole).size * 2) / 3)));
  const stated = (await probe(cut, cut)).durationMs / 1000;
  assert.ok(Math.abs(stated - 60) < 0.2, `it still says ${stated} s`);
  const { id } = film(stated, cut);
  db.run('UPDATE media SET audio = ? WHERE item_id = ?', JSON.stringify([{ index: 1, codec: 'aac', language: null, title: null, channels: 1, default: true, formatLabel: 'AAC' }]), id);
  const times = spawnSync(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', cut], { encoding: 'utf8' }).stdout.split('\n').map(Number);
  const length = Math.max(...times.filter(Number.isFinite));
  assert.ok(length > 30 && length < 50, `${length} s are left`);

  const p = player();
  const s = await p.start(id, { startMs: 57_000 });
  const r = await p.get(s, 'seg14.ts');
  assert.deepEqual([r.status, r.code], [416, 'past_end']);
  await until('its end to be known', () => filmEnd(cut) !== null);
  const next = await p.start(id, { startMs: 57_000 });
  assert.ok(Math.abs(next.durationMs! / 1000 - length) < 0.1, `${next.durationMs} ms, the last picture is at ${length} s`);
  const last = Math.floor(length / 4);
  assert.equal(next.startMs, last * 4000);
  assert.equal(parts(await p.get(next, 'master.m3u8')), last + 1);
  const part = await p.get(next, `seg${last}.ts`);
  assert.equal(part.status, 200);
  assert.equal(part.body[0], 0x47, 'MPEG-TS');
  // Played from further back it ends in the same place.
  const again = await p.start(id, { startMs: 0 });
  for (let n = 0; n <= last; n++) assert.equal((await p.get(again, `seg${n}.ts`)).status, 200, `part ${n}`);
});
