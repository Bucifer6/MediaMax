// How much film a player has in hand (filmInHand.ts): from where the viewer is now to the end of what the player was sent.
// First the reckoning by itself, then what a session makes of a player's requests and reports, over real HTTP.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { PlaybackInfo, PlaybackRequest } from '@mediamax/shared';

process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { FilmInHand, isSkip } = await import('../src/services/filmInHand.ts');
const { partLimits } = await import('../src/services/filmRuns.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { getSession, partAsked, stopAllSessions } = await import('../src/services/playback.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { buildApp } = await import('../src/app.ts');
const { REMOVE, fakeConverter, until } = await import('./film-fake.ts');

/* --------------------------------- a server --------------------------------- */

// (Before the first test: they begin to run as soon as this file waits for something.)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-in-hand-'));
const user = await createUser({ username: 'film-in-hand', password: 'pw-123456', isAdmin: true });
setJellyfinEnabled(true, user);
const settings = { segmentSeconds: 4, maxConcurrent: 100, hwAccel: 'none' };
updateSettings({ transcoding: settings as any });
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
/** Every answer that is over, as this server sees it: whether all of it has gone out. */
const answered: { what: string; status: number; whole: boolean }[] = [];
app.server.on('request', (req, res) => res.on('close', () => answered.push({ what: `${req.method} ${req.url!.split('?')[0].split('/').at(-1)}`, status: res.statusCode, whole: res.writableFinished })));
after(async () => {
  stopAllSessions();
  await app.close();
  fs.rmSync(root, REMOVE);
});
const clock = filmTiming.now;
const { createReadStream } = fs;
afterEach(() => {
  stopAllSessions();
  answered.length = 0;
  filmTiming.now = clock;
  fs.createReadStream = createReadStream;
  updateSettings({ transcoding: settings as any });
});

/* ------------------------------- the reckoning ------------------------------ */

/** Parts of 4 s; times in seconds. */
function player(partSeconds = 4) {
  const hand = new FilmInHand(partSeconds * 1000, 0);
  return {
    hand,
    sent: (...parts: number[]) => parts.forEach((n) => hand.sent(n * partSeconds * 1000, (n + 1) * partSeconds * 1000)),
    at: (position: number, now: number, rate: unknown = 1) => hand.position(position * 1000, true, rate, now * 1000),
    pausedAt: (position: number, now: number) => hand.position(position * 1000, false, 1, now * 1000),
    started: (now: number) => hand.started(now * 1000),
    has: (now: number) => {
      const ms = hand.value(now * 1000);
      return ms === null ? null : ms / 1000;
    },
  };
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

test('parts sent to 60 s and the viewer at 20 s: 40 s, and less as the film plays; nothing goes on while it is paused', () => {
  const p = player();
  p.sent(...upTo(15));
  assert.equal(p.has(100), null, 'nobody has said where the viewer is');
  assert.equal(p.hand.reports, false);
  p.at(20, 100);
  assert.equal(p.hand.reports, true);
  assert.equal(p.has(100), 40);
  assert.equal(p.has(110), 30);
  p.sent(15);
  assert.equal(p.has(110), 34);
  p.pausedAt(30, 110);
  assert.equal(p.has(110), 34);
  assert.equal(p.has(500), 34);
  p.at(30, 500);
  assert.equal(p.has(510), 24);
  // It stands still at the end of what it has, whatever the clock says.
  assert.equal(p.has(600), 0);
});

test('at twice the speed 40 s last for 20; a speed that no player has counts as the normal one', () => {
  const p = player();
  p.sent(...upTo(15));
  const after10 = (rate: unknown) => {
    p.at(20, 100, rate);
    return p.has(110);
  };
  assert.equal(after10(2), 20);
  assert.equal(after10(0.25), 37.5);
  assert.equal(after10(4), 0);
  assert.equal(after10(1.03), 29.7);
  for (const odd of [undefined, null, 0, 0.2, 4.1, -1, 1000, NaN, Infinity, '2', 'x', {}, [2], true]) assert.equal(after10(odd), 30, String(odd));
});

test('a clock that goes back gives nobody more than was sent', () => {
  const p = player();
  p.sent(...upTo(15));
  p.at(20, 100);
  assert.equal(p.has(90), 40);
});

test('a start forgets the position and the parts, but not that this player reports', () => {
  const p = player();
  p.sent(...upTo(15));
  p.at(20, 100);
  assert.equal(p.hand.startedAt, 0);
  p.started(105);
  assert.equal(p.hand.startedAt, 105_000);
  assert.equal(p.has(105), null);
  assert.equal(p.hand.reports, true);
  // The same place in another quality, and a new one.
  p.sent(5, 6);
  p.sent(250, 251);
  assert.equal(p.has(106), null, 'until the next report');
  p.at(1000, 107);
  assert.equal(p.has(107), 8);
});

test('a report that was on its way while the viewer skipped still says the old position: nobody knows what is in hand', () => {
  const p = player();
  p.sent(...upTo(33));
  p.at(90, 100);
  assert.equal(p.has(100), 42);
  p.started(105);
  p.at(100, 105.1);
  assert.equal(p.has(105.1), null, 'before the first part');
  p.sent(250, 251);
  assert.equal(p.has(106), null, 'not a quarter of an hour');
  p.at(1000, 107);
  assert.equal(p.has(107), 8);
  // Back again, and the same the other way round.
  p.started(110);
  p.sent(25);
  p.at(1003, 110.1);
  assert.equal(p.has(110.1), null);
});

test('a part that is still on its way is not in hand, nor is what comes after it', () => {
  // Also with parts of one second, which are no longer than the gap that two of them may have between them.
  for (const seconds of [4, 1]) {
    const p = player(seconds);
    p.sent(0, 1, 3, 4, 5);
    p.at(0, 100);
    assert.equal(p.has(100), 2 * seconds);
    p.sent(2);
    assert.equal(p.has(100), 6 * seconds);
    // Sent twice, and in any order.
    p.sent(3, 8, 7, 6, 0);
    assert.equal(p.has(100), 9 * seconds);
  }
});

test('stretches less than a second apart are one, whichever is sent last', () => {
  const p = player();
  p.hand.sent(0, 4000);
  p.hand.sent(8000, 12_000);
  p.at(0, 0);
  assert.equal(p.has(0), 4);
  p.hand.sent(4900, 7100);
  assert.equal(p.has(0), 12);
  p.hand.sent(13_000, 16_000);
  assert.equal(p.has(0), 12, 'a whole second apart');
});

test('the position is up to a part beside what was sent: it counts as its edge; further away it belongs to another place', () => {
  const p = player();
  p.sent(10, 11, 12);
  const at = (seconds: number) => {
    p.at(seconds, 100);
    return p.has(100);
  };
  assert.equal(at(52), 0, 'run dry: a player reports the very end');
  assert.equal(at(52.3), 0);
  assert.equal(at(56), 0);
  assert.equal(at(56.1), null);
  assert.equal(at(39.9), 12);
  assert.equal(at(36), 12);
  assert.equal(at(35.9), null);
  assert.equal(at(Infinity), null);
  // It stands at that edge from then on.
  p.at(38, 100);
  assert.equal(p.has(105), 7);
  // Before a part that is still on its way it has run dry too, however much came after that.
  p.sent(14, 15);
  assert.equal(at(52), 0);
  assert.equal(at(54), 0);
  assert.equal(at(56), 8);
});

/* --------------------------------- skipping --------------------------------- */

test('which request is a skip: more than two parts back, or more than one beyond those that wait for the run', () => {
  const of4 = partLimits(4);
  const skips = (last: number | null, parts: number[], l = of4) => parts.filter((n) => isSkip(last, n, l));
  assert.deepEqual(skips(null, [0, 5, 300]), [], 'the first one');
  assert.deepEqual(skips(20, upTo(40)), [...upTo(18), ...upTo(40).slice(25)]);
  assert.deepEqual(skips(20, [300]), [300]);
  // Limits are seconds of film: 12 s and one part more.
  assert.deepEqual(skips(20, [17, 18, 33, 34], partLimits(1)), [17, 34]);
  assert.deepEqual(skips(20, [17, 18, 22, 23], partLimits(10)), [17, 23]);
  // A player that asks for several at a time: as many on, and back to the first of them. Never less than the others.
  const at = (atOnce: number, seconds: number) => upTo(40).filter((n) => !isSkip(20, n, partLimits(seconds), atOnce));
  assert.deepEqual(at(3, 10), [18, 19, 20, 21, 22, 23]);
  assert.deepEqual(at(4, 10), [17, 18, 19, 20, 21, 22, 23, 24]);
  assert.deepEqual(at(3, 4), [18, 19, 20, 21, 22, 23, 24]);
  for (const one of [0, 1, 2]) assert.deepEqual(at(one, 10), [18, 19, 20, 21, 22]);
});

/* ---------------------------------- its films ---------------------------------- */

const now = new Date().toISOString();
db.insert('libraries', { id: 'hand-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** Nothing reads it: the converter is a fake one. `seconds` null: nobody knows how long it is. */
function film(seconds: number | null, kind: 'movie' | 'track' | 'trailer' = 'movie'): string {
  const id = `hand-${++films}`;
  const file = path.join(root, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  const duration_ms = seconds && seconds * 1000;
  db.insert('items', { id, library_id: 'hand-lib', type: kind === 'trailer' ? 'video' : kind, title: 'Film', sort_title: id, duration_ms, added_at: now, updated_at: now, ...(kind === 'trailer' ? { parent_id: film(7200), extra: '{"extraType":"trailer"}' } : {}) });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 8000, hdr: 0, video_range: 'null', subs: '[]',
    ...(kind === 'track' ? {} : { width: 1920, height: 1080, video_codec: 'h264' }),
    audio: JSON.stringify([{ index: 1, codec: 'dts', language: 'eng', title: null, channels: 2, default: true, formatLabel: 'DTS' }]),
  });
  return id;
}

/* ------------------------------------ a device ----------------------------------- */

let devices = 0;
/** What a device says that has no H.264, so every film is converted. */
const deviceProfile = { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac'] };
type Body = Record<string, unknown>;
/** One device. Each request has a connection of its own. */
function device() {
  const name = `hand-${++devices}`;
  const { token } = issueToken(user.id, { deviceId: name, deviceName: name, platform: 'web' });
  const send = (method: string, url: string, body?: Body, headers: Record<string, string> = {}) => new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path: url, method, agent: false, headers: { authorization: `Bearer ${token}`, 'x-emby-token': token, ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d)).on('error', reject).on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject).end(body ? JSON.stringify(body) : undefined);
  });
  /** What the player of a session does, and what the session makes of it. */
  const playing = (sessionId: string) => {
    const session = getSession(sessionId)!;
    const at = `/api/v1/stream/hls/${sessionId}`;
    const report = async (seconds: number, state = 'paused', more: Body = {}) => {
      assert.equal((await send('POST', `/api/v1/playback/sessions/${sessionId}/progress`, { positionMs: seconds * 1000, state, ...more })).status, 200);
    };
    return {
      session, at, report,
      hand: session.hand!,
      job: session.job!,
      ask: (file: string, method = 'GET', headers?: Record<string, string>) => send(method, `${at}/${file}`, undefined, headers),
      /** These parts, one after the other; until the server knows that they have gone out. */
      async get(...files: (number | string)[]) {
        for (const f of files) {
          const file = typeof f === 'number' ? `seg${f}.ts` : f;
          const before = answered.length;
          assert.equal((await send('GET', `${at}/${file}`)).status, 200, file);
          await until(`the end of ${file}`, () => answered.slice(before).some((x) => x.what === `GET ${file}`));
        }
      },
      /** Seconds in hand of a viewer who has paused at this place. */
      async pausedAt(seconds: number) {
        await report(seconds);
        const ms = session.hand!.value(filmTiming.now());
        return ms === null ? null : ms / 1000;
      },
    };
  };
  const start = async (itemId: string, o: Partial<PlaybackRequest> = {}) => {
    const r = await send('POST', `/api/v1/playback/${itemId}`, { startMs: 0, deviceProfile, ...o } as Body);
    assert.equal(r.status, 200, r.body.toString());
    return JSON.parse(r.body.toString()) as PlaybackInfo;
  };
  return { name, token, send, start, playing, play: async (itemId: string, o?: Partial<PlaybackRequest>) => playing((await start(itemId, o)).sessionId) };
}

/* --------------------------------- what was sent --------------------------------- */

test('a converted film: the parts that have gone out, up to where the film ends', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await device().play(film(30.5));
  assert.equal(p.hand.reports, false);
  await p.get(0, 1, 2);
  assert.equal(p.hand.value(filmTiming.now()), null);
  assert.equal(await p.pausedAt(5), 7);
  assert.equal(p.hand.reports, true);
  // Asked for in any order, and once more.
  await Promise.all([p.get(4), p.get(3)]);
  await p.get(4);
  assert.equal(await p.pausedAt(5), 15);
  // The settings of now are for the next film. This one's parts stay as long as they are.
  updateSettings({ transcoding: { ...settings, segmentSeconds: 2 } as any });
  await p.get(5, 6);
  assert.equal(await p.pausedAt(5), 23);
  // The last part is as short as what is left of the film.
  await p.get(7);
  assert.equal(await p.pausedAt(5), 25.5);
  assert.equal(await p.pausedAt(30.5), 0);
  // Each session has its own.
  const other = await device().play(film(30.5));
  await other.get(0, 1);
  assert.equal(await other.pausedAt(1), 3);
  assert.equal(await p.pausedAt(5), 25.5);
});

test('a playlist, an init segment and a HEAD request are neither asked for as a part nor sent', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  // Sound that comes in fMP4 only.
  const p = await device().play(film(7200), { deviceProfile: { ...deviceProfile, audioCodecs: ['aac', 'eac3', 'dts'] }, adaptive: false });
  const ext = p.job.segmentExt;
  await p.get('master.m3u8', `seg0.${ext}`, `seg1.${ext}`);
  const before = { ...p.session.asked! };
  const begun = p.hand.startedAt;
  if (ext === 'm4s') await p.get('init.mp4');
  await p.get('stream.m3u8');
  for (const n of [2, 300]) assert.equal((await p.ask(`seg${n}.${ext}`, 'HEAD')).status, 200);
  await until('both answers', () => answered.filter((x) => x.what.startsWith('HEAD') && x.whole && x.status === 200).length === 2);
  // Nor is a part that there isn't.
  assert.equal((await p.ask(`seg1800.${ext}`)).status, 404);
  assert.equal((await p.ask(`seg900.${ext === 'ts' ? 'm4s' : 'ts'}`)).status, 404);
  assert.deepEqual([p.session.asked, p.hand.startedAt], [before, begun]);
  assert.equal(await p.pausedAt(1), 7);
  // This server answers a request for a piece with the whole part.
  assert.equal((await p.ask(`seg2.${ext}`, 'GET', { range: 'bytes=0-9' })).status, 200);
  await until('the part', () => p.hand.value(filmTiming.now()) === 11_000);
});

test('a part whose connection is closed half-way is not in hand, nor what comes after it, until it is sent again', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await device().play(film(7200));
  await p.get(0, 1, 2, 3);
  // Far more than any system keeps for a connection by itself: then all of a small part has "gone out" at once.
  await until('part 4', () => fs.existsSync(p.job.segmentPath(4)));
  fs.truncateSync(p.job.segmentPath(4), 256 * 1024 ** 2);
  const { token } = issueToken(user.id, { deviceId: 'hand-cut', deviceName: 'cut', platform: 'web' });
  await new Promise<void>((resolve, reject) => {
    const req = http.get({ port, host: '127.0.0.1', path: `${p.at}/seg4.ts`, agent: false, headers: { authorization: `Bearer ${token}` } }, (res) => {
      assert.equal(res.statusCode, 200);
      res.on('error', () => {});
      res.once('data', () => {
        req.destroy();
        resolve();
      });
    });
    req.on('error', reject);
  });
  await until('its end', () => answered.some((x) => x.what === 'GET seg4.ts'));
  assert.deepEqual(answered.at(-1), { what: 'GET seg4.ts', status: 200, whole: false });
  await p.get(5);
  assert.equal(await p.pausedAt(2), 14);
  await p.get(4);
  assert.equal(await p.pausedAt(2), 22);
});

test('a part whose file can\'t be read is not in hand', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  for (const adaptive of [false, true]) {
    const p = await device().play(film(7200), { adaptive });
    const name = (n: number) => `${adaptive ? `r${p.session.abr!.activeId}_` : ''}seg${n}.ts`;
    await p.get(name(0), name(1), name(2));
    // From the start on: an answer of another kind.
    fs.createReadStream = ((file: string) => createReadStream(`${file}.gone`)) as typeof createReadStream;
    assert.equal((await p.ask(name(3))).status, 500);
    // In the middle: the connection breaks off.
    fs.createReadStream = (() => Readable.from((async function* () {
      yield Buffer.alloc(100);
      await new Promise((r) => setTimeout(r, 50));
      throw new Error('EIO: i/o error, read');
    })())) as unknown as typeof createReadStream;
    await assert.rejects(p.ask(name(3)));
    fs.createReadStream = createReadStream;
    await until('both to be over', () => answered.filter((x) => x.what === `GET ${name(3)}`).length === 2);
    assert.equal(await p.pausedAt(0), 12);
    await p.get(name(3));
    assert.equal(await p.pausedAt(0), 16);
  }
});

/* ------------------------------ skips, other qualities ----------------------------- */

/** What the log says about where a session's player is: a line for each start, skip and change of quality. */
const said = (id: string) => recentLogLines(5000).flatMap((l) => l.match(new RegExp(`Session ${id}: ((?:start|skip|quality) .*part.*)`))?.[1] ?? []);

test('a skip counts from the request on, not from its answer; until the next report nobody knows what is in hand', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20, FAKE_FIRST_MS: 300 }));
  const d = device();
  const p = await d.play(film(7200));
  await p.get(...upTo(21));
  assert.equal(await p.pausedAt(60), 24);
  const begun = p.hand.startedAt;
  const skipped = p.get(300);
  await until('the request', () => p.session.asked!.part === 300);
  assert.ok(p.hand.startedAt > begun);
  assert.equal(p.hand.value(filmTiming.now()), null);
  // This one was on its way.
  await p.report(61, 'playing');
  assert.equal(p.hand.value(filmTiming.now()), null);
  await skipped;
  assert.equal(p.hand.value(filmTiming.now()), null, 'not twenty minutes');
  assert.equal(await p.pausedAt(1201), 3);
  await p.get(301);
  assert.equal(await p.pausedAt(1201), 7);
  // Back again.
  await p.get(20);
  assert.equal(p.hand.value(filmTiming.now()), null);
  assert.equal(await p.pausedAt(80), 4);
  assert.deepEqual(said(p.session.id), ['start at part 0', 'skip from part 20 to 300', 'skip from part 301 to 20']);
});

test('a film that is resumed starts where it is asked for', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await device().play(film(7200), { startMs: 1_202_000 });
  assert.deepEqual([p.session.asked!.part, p.session.asked!.quality], [300, null]);
  const begun = p.hand.startedAt;
  await p.get(300, 301);
  assert.equal(p.hand.startedAt, begun);
  assert.equal(await p.pausedAt(1202), 6);
});

/** Every order in which these can arrive. */
const orders = (left: number[]): number[][] => (left.length < 2 ? [left] : left.flatMap((n) => orders(left.filter((x) => x !== n)).map((rest) => [n, ...rest])));
/** A player of a film with parts this long. It only asks, at times that the test chooses. */
async function asking(segmentSeconds: number) {
  fakeConverter();
  updateSettings({ transcoding: { ...settings, segmentSeconds } as any });
  const p = await device().play(film(7200));
  const begin = p.session.asked!;
  let time = filmTiming.now();
  filmTiming.now = () => time;
  /** Whether this request counts as a skip, coming so long after the one before. */
  const ask = (part: number, after = 4000) => {
    time += after;
    const was = p.hand.startedAt;
    partAsked(p.session, { part, quality: null });
    return p.hand.startedAt !== was;
  };
  return {
    ask,
    /** Parts asked for at once, arriving in this order: those that count as a skip. */
    together: (parts: number[], after = 4000) => parts.filter((n, i) => ask(n, i ? 30 : after)),
    /** From the start of the film again, as a new session. */
    again: () => void (p.session.asked = { ...begin, at: time }),
  };
}

test('a player that asks for several parts at a time: burst after burst in any order is no skip, nor is one of them asked for again', async () => {
  for (const [seconds, most] of [[4, 4], [6, 3], [10, 3]]) {
    const p = await asking(seconds);
    for (let k = 2; k <= most; k++) {
      for (const a of orders(upTo(k))) {
        for (const b of orders(upTo(k).map((n) => n + k))) {
          p.again();
          const what = `parts of ${seconds} s: ${a}, then ${b}`;
          assert.deepEqual(p.together(a), [], what);
          assert.deepEqual(p.together(b), [], what);
          // Given up, and asked for again.
          for (const n of b) assert.equal(p.ask(n, 30_000), false, `${what}, then ${n} again`);
        }
      }
    }
  }
});

test('how many a player asks for at a time stays known: after one that came late, single ones, one asked for again, and a skip', async () => {
  const p = await asking(10);
  assert.deepEqual(p.together([0, 1, 2]), []);
  assert.deepEqual(p.together([5, 3]), []);
  assert.equal(p.ask(4, 400), false);
  assert.deepEqual(p.together([8, 6, 7]), []);
  assert.equal(p.ask(9), false);
  assert.equal(p.ask(10), false);
  assert.deepEqual(p.together([13, 11, 12]), []);
  assert.equal(p.ask(11, 30_000), false);
  assert.deepEqual(p.together([16, 14, 15]), [], 'the next ones follow the furthest, not the one it asked for last');
  // Those it asks for together with a skip belong to the new place, also the ones before the first that arrives.
  assert.deepEqual(p.together([102, 100, 101]), [102]);
  assert.deepEqual(p.together([105, 104, 103]), []);
  assert.deepEqual(p.together([22, 20, 21]), [22]);
  assert.deepEqual(p.together([25, 23, 24]), []);
  // One for the old place is a skip back, however soon it comes.
  assert.equal(p.ask(100, 30), true);
});

test('a skip further than that is still one, for a player that asks for one part at a time more than for the others', async () => {
  const one = await asking(10);
  for (const n of upTo(20)) assert.equal(one.ask(n), false);
  assert.equal(one.ask(21), false);
  assert.equal(one.ask(24), true);
  assert.equal(one.ask(22), false);
  assert.equal(one.ask(21), true, 'back, counted from the furthest one it has asked for');
  // Three at a time.
  const three = await asking(10);
  three.together([0, 1, 2]);
  assert.deepEqual(three.together([5, 4, 3]), []);
  assert.equal(three.ask(9), true);
  assert.equal(three.ask(6), true);
  // Parts that are ready are fetched one after the other in no time. That is not asking for forty at once.
  const quick = await asking(4);
  for (const n of upTo(40)) assert.equal(quick.ask(n, 100), false);
  assert.equal(quick.ask(46), true);
  assert.equal(quick.ask(40), true);
  assert.equal(quick.ask(47, 30), true, 'so far apart they were not asked for together, however soon it comes');
});

test('three parts at a time, the last of them first: what is in hand grows with each burst', async () => {
  for (const segmentSeconds of [4, 10]) {
    fakeConverter(() => ({ FAKE_PART_MS: 20 }));
    updateSettings({ transcoding: { ...settings, segmentSeconds } as any });
    const p = await device().play(film(7200));
    // Made before they are asked for: from then on the clock stands still for the converter too.
    await until('part 11', () => fs.existsSync(p.job.segmentPath(11)));
    let time = filmTiming.now();
    filmTiming.now = () => time;
    const begun = p.hand.startedAt;
    const has: (number | null)[] = [];
    for (const burst of [[0, 1, 2], [5, 4, 3], [8, 6, 7], [11, 10, 9]]) {
      time += 4000;
      // Asked for at one moment, in this order.
      await p.get(...burst);
      has.push(await p.pausedAt(1));
    }
    assert.deepEqual(has, [3, 6, 9, 12].map((n) => n * segmentSeconds - 1));
    assert.equal(p.hand.startedAt, begun);
    filmTiming.now = clock;
  }
});

test('another quality: counted from there on, and the player keeps on reporting', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await device().play(film(7200), { adaptive: true });
  const [from, to] = [p.session.abr!.activeId, p.session.abr!.ladder.find((r) => r.id !== p.session.abr!.activeId)!.id];
  await p.get(`r${from}.m3u8`, `r${from}_seg0.ts`, `r${from}_seg1.ts`);
  assert.equal(await p.pausedAt(1), 7);
  const begun = p.hand.startedAt;
  await p.get(`r${to}.m3u8`);
  assert.equal(p.hand.startedAt, begun);
  assert.equal(p.hand.value(filmTiming.now()), 7000);
  assert.equal((await p.ask(`r9_seg2.ts`)).status, 404);
  assert.equal(p.hand.startedAt, begun);
  await p.get(`r${to}_seg2.ts`);
  assert.ok(p.hand.startedAt > begun);
  assert.equal(p.hand.value(filmTiming.now()), null);
  assert.equal(p.hand.reports, true);
  // Nobody knows whether the player still has the parts of the other quality.
  assert.equal(await p.pausedAt(3), null);
  assert.equal(await p.pausedAt(5), 4);
  await p.get(`r${to}_seg3.ts`);
  assert.equal(await p.pausedAt(9), 7);
  assert.deepEqual(said(p.session.id), ['start at part 0', `quality ${from} → ${to} from part 2`]);
});

test('a run that starts by itself is no start: what is in hand stays as it is', async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  filmTiming.limits = (s) => ({ ...partLimits(s), pauseAbove: 6, resumeBelow: 3, startWithin: 4 });
  try {
    const p = await device().play(film(120));
    // A finished stretch ahead of the viewer: 10 and 11, from an earlier look at that place.
    await p.get(0, 10, 11, 0);
    await p.report(0);
    const begun = p.hand.startedAt;
    const runs = fake.runs.length;
    for (let n = 1; n <= 20; n++) {
      await p.get(n);
      assert.equal(await p.pausedAt(0), (n + 1) * 4);
    }
    assert.ok(fake.runs.length > runs, 'the converter was started again on the way');
    assert.equal(p.hand.startedAt, begun);
  } finally {
    filmTiming.limits = partLimits;
  }
});

/* --------------------------------- the reports --------------------------------- */

test('a report carries the speed of the player; without one, or with nonsense, it plays at normal speed', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await device().play(film(7200));
  await p.get(...upTo(10));
  const speed = async (state: string, more: Body = {}) => {
    await p.report(2, state, more);
    const t = filmTiming.now();
    return (p.hand.value(t)! - p.hand.value(t + 5000)!) / 5000;
  };
  const near = async (is: Promise<number>, wanted: number, what: string) => assert.ok(Math.abs((await is) - wanted) < 1e-6, what);
  await near(speed('playing'), 1, 'an older app');
  await near(speed('playing', { playbackRate: 2 }), 2, 'twice');
  await near(speed('playing', { playbackRate: 1.03 }), 1.03, 'watching together');
  for (const playbackRate of ['x', '2', null, -1, 0, 50, {}, []]) await near(speed('playing', { playbackRate }), 1, JSON.stringify(playbackRate));
  await near(speed('paused', { playbackRate: 2 }), 0, 'paused');
  // Not something a player says. Whoever does so has less in hand as time goes by, not more.
  await near(speed('buffering'), 1, 'neither playing nor paused');
});

test('a Jellyfin app\'s session has one too, with its own requests and reports', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const d = device();
  const id = film(7200);
  const guid = toGuid('item', id);
  const said = await d.send('POST', `/jellyfin/Items/${guid}/PlaybackInfo`, {
    DeviceProfile: { DirectPlayProfiles: [], TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] }, EnableDirectPlay: false, EnableDirectStream: false,
  });
  assert.equal(said.status, 200, said.body.toString());
  const sid = JSON.parse(said.body.toString()).PlaySessionId as string;
  const session = getSession(sid)!;
  assert.equal(session.method, 'transcode');
  const quality = session.abr ? `r${session.abr.activeId}_` : '';
  for (const [method, n] of [['GET', 0], ['GET', 1], ['HEAD', 2]] as const) {
    assert.equal((await d.send(method, `/jellyfin/videos/${guid}/hls/${sid}/${quality}seg${n}.ts?ApiKey=${encodeURIComponent(d.token)}`)).status, 200);
  }
  await until('the answers', () => answered.filter((x) => /seg\d/.test(x.what)).length === 3);
  assert.equal(session.asked!.part, 1);
  assert.equal((await d.send('POST', '/jellyfin/Sessions/Playing/Progress', { ItemId: guid, PlaySessionId: sid, PositionTicks: 30_000_000, IsPaused: true })).status, 204);
  assert.equal(session.hand!.value(filmTiming.now()), 5000);
});

test('nothing but a converted film of known length has one', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const what = async (itemId: string, o: Partial<PlaybackRequest> = {}) => {
    const d = device();
    const s = await d.start(itemId, o);
    const p = d.playing(s.sessionId);
    // It is asked for and reported on as before.
    if (s.isHls) assert.equal((await p.ask(`seg0.${p.job.segmentExt}`)).status, 200);
    await p.report(1, 'playing', { playbackRate: 2 });
    return [s.method, !!p.session.hand, !!p.session.asked];
  };
  assert.deepEqual(await what(film(7200)), ['transcode', true, true]);
  assert.deepEqual(await what(film(120, 'trailer'), { preview: true }), ['transcode', false, false]);
  assert.deepEqual(await what(film(null)), ['transcode', false, false]);
  assert.deepEqual(await what(film(200, 'track')), ['transcode', false, false]);
  const h264 = { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac', 'dts'] };
  assert.deepEqual(await what(film(7200), { deviceProfile: h264 }), ['remux', false, false]);
  assert.deepEqual(await what(film(7200), { deviceProfile: { ...h264, containers: ['mkv'] } }), ['direct', false, false]);
});
