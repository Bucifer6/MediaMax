// A film whose every part brings a stream header of its own, for a player that goes on with that (PlaybackRequest.headerPerPart):
// which films have it, their lists and headers, and what a session makes of a player that asks for a part and its header at once.
// How each run of the converter keeps its header: film-headers.test.ts. The converters are fake ones (film-fake.ts).
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { HlsRendition, PlaybackInfo, PlaybackRequest, TranscodeVideoCodec } from '@mediamax/shared';
import type { FilmFor } from '../src/services/room.ts';
import type { Job } from './film-jobs.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { RenditionManager, segmentName } = await import('../src/services/abr.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { HEVC_HEADER_PER_PART, takesHeaderPerPart } = await import('../src/services/filmForm.ts');
const { FilmInHand } = await import('../src/services/filmInHand.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { getSession, stopAllSessions } = await import('../src/services/playback.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { throughputOf } = await import('../src/services/throughput.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { fakeConverter, option, removeAll, sleep, until } = await import('./film-fake.ts');
const { CARD, FMP4, ask, body, cleanup, filmJob, from, hurry } = await import('./film-jobs.ts');

/* ------------------------------ which films have it ------------------------------ */

test('AV1 and H.264 in fMP4 have a header with each part for a player that asks for it; HEVC not yet, MPEG-TS never', () => {
  assert.equal(HEVC_HEADER_PER_PART, false);
  const takes = (codec: TranscodeVideoCodec, asks = true, hevc?: boolean) => takesHeaderPerPart({ codec, segmentType: 'fmp4' }, asks, hevc);
  assert.deepEqual([takes('av1'), takes('h264'), takes('hevc')], [true, true, false]);
  for (const hevc of [false, true]) {
    assert.deepEqual([takes('av1', true, hevc), takes('h264', true, hevc), takes('hevc', true, hevc)], [true, true, hevc]);
    for (const codec of ['av1', 'h264', 'hevc'] as const) assert.equal(takes(codec, false, hevc), false, `${codec}, not asked for`);
    assert.equal(takesHeaderPerPart({ codec: 'h264', segmentType: 'mpegts' }, true, hevc), false);
  }
});

test('what the name of a segment says, or of the header of one; other files have none of that', () => {
  const said = (...names: string[]) => names.map((name) => {
    const { quality, n, kind } = segmentName(name) ?? {};
    return kind && [quality, n, kind];
  });
  assert.deepEqual(said('seg0.ts', 'seg12.m4s', 'seg7_init.mp4'), [[null, 0, 'ts'], [null, 12, 'm4s'], [null, 7, 'header']]);
  assert.deepEqual(said('r0_seg0.ts', 'r12_seg3.m4s', 'r1_seg7_init.mp4'), [[0, 0, 'ts'], [12, 3, 'm4s'], [1, 7, 'header']]);
  // No quality has such a name, so there is no such segment.
  assert.deepEqual(said('r_seg1.ts', 'x_seg1.m4s', '_seg1.ts', 'r1_x_seg7_init.mp4', 'xr1_seg1.ts'), [[NaN, 1, 'ts'], [NaN, 1, 'm4s'], [NaN, 1, 'ts'], [NaN, 7, 'header'], [NaN, 1, 'ts']]);
  const others = ['init.mp4', 'r0_init.mp4', 'master.m3u8', 'r0.m3u8', 'seg.ts', 'seg1.mp4', 'seg1.ts.tmp', 'seg1_init.m4s', 'xseg1.ts', 'seg1_seg2', 'seg-1.ts', 'seg1.ts\n', ''];
  assert.deepEqual(said(...others), others.map(() => undefined));
});

/* ------------------------------------- the job ----------------------------------- */

let viewers = 0;
/** Whose film it is: that of a player that says this about headers. */
const player = (headerPerPart: boolean): FilmFor => ({ viewer: `header-${++viewers}`, handCounts: false, midFilm: false, headerPerPart, hand: new FilmInHand(4000, filmTiming.now()) });
/** The first words of the header that goes with a part. */
const header = async (job: Job, n: number, signal?: AbortSignal) => fs.readFileSync(await job.partHeader(n, undefined, signal), 'utf8').replace(/ \.+$/, '');
const waiting = (job: Job) => (job as unknown as { film: { waiting: Set<{ n: number }> } }).film.waiting.size;

test('the list: a header right before each part, or one for all of them; what the player says counts until the list goes out', () => {
  const film = player(true);
  const lines = (job: Job) => job.vodPlaylist('?q').split('\n').filter((l) => !/^#EXT(M3U|-X-(?!MAP))|^$/.test(l));
  const job = filmJob({ ...FMP4, durationSec: 6, film });
  assert.deepEqual(lines(job), ['#EXT-X-MAP:URI="seg0_init.mp4?q"', '#EXTINF:4.000,', 'seg0.m4s?q', '#EXT-X-MAP:URI="seg1_init.mp4?q"', '#EXTINF:2.000,', 'seg1.m4s?q']);
  film.headerPerPart = false;
  assert.deepEqual(lines(job), ['#EXT-X-MAP:URI="init.mp4?q"', '#EXTINF:4.000,', 'seg0.m4s?q', '#EXTINF:2.000,', 'seg1.m4s?q']);
  assert.deepEqual(lines(filmJob({ durationSec: 6, film: player(true) })), ['#EXTINF:4.000,', 'seg0.ts?q', '#EXTINF:2.000,', 'seg1.ts?q']);
  const hevc = filmJob({ ...FMP4, durationSec: 6, form: { codec: 'hevc', segmentType: 'fmp4' }, film: player(true) });
  assert.equal(lines(hevc)[0], '#EXT-X-MAP:URI="init.mp4?q"');
});

test('the header of part n waits for part n and is the one of the run that made it', async () => {
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 300, FAKE_PART_MS: 50 }));
  const job = filmJob({ ...FMP4, film: player(true) });
  job.start(0);
  const first = header(job, 1);
  assert.equal(job.segmentExists(1), false);
  assert.equal(await first, 'init of the run from 0');
  assert.equal(job.segmentExists(1), true);
  // A skip: the header alone is enough for a start there.
  assert.equal(await header(job, 300), 'init of the run from 300');
  assert.deepEqual(from(fake).at(-1), 300);
  assert.equal(await header(job, 0), 'init of the run from 0', 'of a part that is there');
  assert.match(fs.readFileSync(await job.initSegment(), 'utf8'), /^init of the run from 300 /, 'and init.mp4 goes on working');
});

test('the next machine may make another codec: parts and headers belong together', async () => {
  // The card fails at part 4, in AV1 and then in H.264 as well; this server's processor goes on.
  const fake = fakeConverter((run) => (run < 3 ? { FAKE_FAIL_AT: 4 } : {}));
  const job = filmJob({ ...FMP4, form: { codec: 'av1', segmentType: 'fmp4' }, film: player(true) });
  Object.assign(job, { chain: [{ ...CARD, codec: 'av1' }, softwareTarget()], hw: 'nvenc', codec: 'av1' });
  job.start(0);
  for (let n = 0; n < 7; n++) {
    const [head] = await Promise.all([header(job, n), ask(job, n)]);
    const run = n < 4 ? 0 : 4;
    assert.equal(head, `init of the run from ${run}`);
    assert.match(body(job, n), new RegExp(`^part ${n} of the run from ${run} `));
  }
  assert.deepEqual(fake.runs.map((run) => [run.from, option(run, '-c:v')]), [[0, 'av1_nvenc'], [4, 'h264_nvenc'], [4, 'libx264']]);
  assert.equal(await header(job, 3), 'init of the run from 0', 'the first ones keep theirs');
});

test('a film with one header for all its parts goes on in the same codec only: its player starts again', async () => {
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 4 }));
  const job = filmJob({ ...FMP4, form: { codec: 'av1', segmentType: 'fmp4' }, film: player(false) });
  Object.assign(job, { chain: [{ ...CARD, codec: 'av1' }, softwareTarget()], hw: 'nvenc', codec: 'av1' });
  job.start(0);
  await job.initSegment();
  await ask(job, 3);
  await assert.rejects(ask(job, 4), { statusCode: 410, code: 'start_again' });
  assert.deepEqual(fake.runs.map((run) => option(run, '-c:v')), ['av1_nvenc']);
  await assert.rejects(job.partHeader(0), { statusCode: 404 }, 'nor has it a header for a part');
});

test('a header request that is given up no longer waits', async () => {
  fakeConverter(() => ({ FAKE_FIRST_MS: 5000 }));
  const job = filmJob({ ...FMP4, film: player(true) });
  job.start(0);
  const stop = new AbortController();
  const asked = header(job, 0, stop.signal);
  assert.equal(waiting(job), 1);
  stop.abort();
  assert.equal(waiting(job), 0);
  await assert.rejects(asked, { statusCode: 404, code: 'segment_superseded' });
});

test('a header that doesn\'t come is refused like its part: past the end 416, not ready 503, given up 410', async () => {
  fakeConverter(() => ({ FAKE_SECONDS: 81 }));
  const over = filmJob({ ...FMP4, durationSec: 100, film: player(true) });
  over.start(20);
  assert.equal(await header(over, 20), 'init of the run from 20');
  await assert.rejects(over.partHeader(21), { statusCode: 416, code: 'past_end' });
  await assert.rejects(over.partHeader(25), { statusCode: 404, code: 'not_found' });

  fakeConverter(() => ({ FAKE_FIRST_MS: 5000 }));
  const slow = filmJob({ ...FMP4, film: player(true) });
  slow.start(0);
  await assert.rejects(slow.partHeader(0, 300), { statusCode: 503, code: 'not_ready' });

  hurry();
  fakeConverter(() => ({ FAKE_FAIL_AT: 0 }));
  const failed = filmJob({ ...FMP4, film: player(true) });
  failed.start(0);
  await assert.rejects(failed.partHeader(0), { statusCode: 410, code: 'conversion_failed' });
});

/* --------------------------------- Auto, by itself -------------------------------- */

test('Auto: a header takes the player to that quality, but only parts show that the change has settled', async () => {
  const ladder: HlsRendition[] = [
    { id: 0, height: 720, width: 1280, videoKbps: 4000, bandwidth: 4_500_000, label: '720p' },
    { id: 1, height: 480, width: 854, videoKbps: 1500, bandwidth: 1_800_000, label: '480p' },
  ];
  const starts: string[] = [];
  let now = 0;
  const make = (perPart: boolean) => {
    const m = new RenditionManager({
      sessionId: 's', ladder, startRendition: 0, startSegment: 0, durationSec: 8, segmentSeconds: 4, maxActive: 2, idleMs: 20_000, now: () => now,
      createJob: (_id, r) => ({
        segmentType: 'fmp4', segmentExt: 'm4s', exited: false, info: null, headerPerPart: perPart, start: (n) => void starts.push(`${r.id} from ${n}`), stop() {}, tick() {},
        waitForSegment: async (n) => `${r.id}/seg${n}`, initSegment: async () => `${r.id}/init`, partHeader: async (n) => `${r.id}/seg${n}_init`,
      }),
    });
    cleanup.push(() => m.stop());
    return m;
  };
  const m = make(true);
  assert.deepEqual(m.media(1, '?q').match(/r1_\S+\?q/g), ['r1_seg0_init.mp4?q', 'r1_seg0.m4s?q', 'r1_seg1_init.mp4?q', 'r1_seg1.m4s?q']);
  assert.equal(await m.partHeader(1, 7), '1/seg7_init');
  assert.deepEqual([m.activeId, starts], [1, ['0 from 0', '1 from 7']]);
  await m.segment(1, 7);
  now = 10_000;
  await m.partHeader(1, 8);
  m.reapIdle();
  assert.deepEqual(m.heldRenditions(), [0, 1], 'one part so far');
  await m.segment(1, 8);
  assert.deepEqual(m.heldRenditions(), [1]);

  const one = make(false);
  await assert.rejects(one.partHeader(1, 7), { statusCode: 404 });
  assert.equal(one.activeId, 0, 'and that is no change to the other quality');
});

/* ------------------------------------ over HTTP ----------------------------------- */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-header-per-part-'));
const user = await createUser({ username: 'header-per-part', password: 'pw-123456', isAdmin: true });
updateSettings({ transcoding: { segmentSeconds: 4, maxConcurrent: 100, hwAccel: 'none' } as any });
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
/** The files whose answer has gone out completely. */
const gone: string[] = [];
app.server.on('request', (req, res) => res.on('finish', () => gone.push(req.url!.split('?')[0].split('/').at(-1)!)));
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(root);
});
const clock = filmTiming.now;
afterEach(() => {
  stopAllSessions();
  filmTiming.now = clock;
});

const now = new Date().toISOString();
db.insert('libraries', { id: 'header-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** A film that has to be converted, with sound that comes in fMP4 only when it is copied. */
function film(): string {
  const id = `header-${++films}`;
  const file = path.join(root, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('items', { id, library_id: 'header-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: 7_200_000, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 8000, width: 1920, height: 1080, video_codec: 'h264', hdr: 0, video_range: 'null', subs: '[]',
    audio: JSON.stringify([{ index: 1, codec: 'eac3', language: 'eng', title: null, channels: 6, default: true, formatLabel: 'E-AC-3' }]),
  });
  return id;
}
let devices = 0;
/** A player of a film. It asks for one thing after the other, each on a connection of its own. */
async function watching(o: Partial<PlaybackRequest> = {}) {
  const { token } = issueToken(user.id, { deviceId: `header-${++devices}`, deviceName: 'Header', platform: 'web' });
  const send = (method: string, url: string, sent?: object) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path: `/api/v1${url}`, method, agent: false, headers: { authorization: `Bearer ${token}`, ...(sent ? { 'content-type': 'application/json' } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d)).on('error', reject).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject).end(sent ? JSON.stringify(sent) : undefined);
  });
  const deviceProfile = { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac', 'eac3'] };
  const r = await send('POST', `/playback/${film()}`, { startMs: 0, deviceProfile, headerPerPart: true, ...o });
  assert.equal(r.status, 200, r.body.toString());
  const { sessionId } = JSON.parse(r.body.toString()) as PlaybackInfo;
  const session = getSession(sessionId)!;
  const get = (file: string, method = 'GET') => send(method, `/stream/hls/${sessionId}/${file}`);
  return {
    session, get, hand: session.hand!, job: session.job!,
    /** These files, one after the other; until the server knows that they have gone out. */
    async take(...files: string[]) {
      for (const file of files) {
        const before = gone.length;
        assert.equal((await get(file)).status, 200, file);
        await until(`the end of ${file}`, () => gone.slice(before).includes(file));
      }
    },
    /** Seconds in hand of a viewer who has paused at this place. */
    async pausedAt(seconds: number) {
      const answer = await send('POST', `/playback/sessions/${sessionId}/progress`, { positionMs: seconds * 1000, state: 'paused' });
      assert.deepEqual([answer.status, answer.body.toString()], [200, '{"ok":true}']);
      return session.hand!.value(filmTiming.now())! / 1000;
    },
    /** What the log says about where its player is: a line for each start, skip and change of quality. */
    said: () => recentLogLines(5000).flatMap((l) => l.match(new RegExp(`Session ${sessionId}: ((?:start|skip|quality) .*part.*)`))?.[1] ?? []),
  };
}
const head = (n: number) => `seg${n}_init.mp4`;
const part = (n: number) => `seg${n}.m4s`;

test('the names in the list, each with the player\'s token, are answered with the header and the part', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await watching();
  const list = (await p.get('master.m3u8')).body.toString();
  const names = [...list.matchAll(/^#EXT-X-MAP:URI="([^"]+)"\n#EXTINF:4\.000,\n(.+)$/gm)].map((m) => [m[1], m[2]]);
  assert.equal(names.length, 1800);
  assert.deepEqual(names[2].map((n) => n.replace(/\?token=[^&]+$/, '?…')), ['seg2_init.mp4?…', 'seg2.m4s?…']);
  const [init, media] = await Promise.all(names[2].map((name) => p.get(name)));
  assert.match(init.body.toString(), /^init of the run from 0 /);
  assert.match(media.body.toString(), /^part 2 of the run from 0 /);
  for (const r of [init, media]) assert.deepEqual([r.status, r.headers['content-type'], r.headers['cache-control']], [200, 'video/mp4', 'private, max-age=600']);
  assert.equal((await p.get('init.mp4')).status, 200, 'and so is the one for the whole film');
});

test('a player that has to start again is told so by the part; its session goes on, with what is finished and its reports', async () => {
  // The next machine writes another header: it says where the run began.
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 4 } : {}));
  const p = await watching({ headerPerPart: false });
  Object.assign(p.job, { chain: [CARD, { ...softwareTarget(), entryId: 'cpu' }], hw: 'nvenc' });
  await p.take('init.mp4', part(0), part(1), part(2), part(3));
  assert.equal(await p.pausedAt(15.5), 0.5);
  for (let i = 0; i < 2; i++) {
    const refused = await p.get(part(4));
    const { error } = JSON.parse(refused.body.toString()) as { error: string };
    assert.deepEqual([refused.status, error], [410, 'start_again']);
    assert.equal(await p.pausedAt(15.5), 0.5);
  }
  await p.take('init.mp4', part(3), 'master.m3u8');
  assert.deepEqual([from(fake), getSession(p.session.id) === p.session], [[0, 4], true]);
});

test('header and part asked for together count as one request, whichever comes first; only the part is film in hand', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await watching();
  // Made before they are asked for: from then on the clock stands still for the converter too.
  await until('part 9', () => fs.existsSync(p.job.segmentPath(9)));
  let time = filmTiming.now();
  filmTiming.now = () => time;
  const begun = p.hand.startedAt;
  /** At one moment, a while after the ones before. */
  const together = async (...files: string[]) => {
    time += 4000;
    await p.take(...files);
    return p.pausedAt(1);
  };
  const has: number[] = [];
  for (const n of [0, 1, 2, 3]) has.push(await together(...(n % 2 ? [part(n), head(n)] : [head(n), part(n)])));
  assert.deepEqual(has, [3, 7, 11, 15]);
  assert.equal(await together(head(4)), 15, 'a header is no film');
  assert.equal(await together(part(4)), 19);
  // Both once more, after "not ready yet": the player hasn't got the part. And the part alone, by one that has kept the header.
  assert.equal(await together(head(4)), 15);
  assert.equal(await together(part(4)), 19);
  assert.equal(await together(part(4)), 19);
  assert.equal(await together(part(5)), 23);
  assert.deepEqual([p.session.asked!.atOnce, p.session.asked!.part, p.hand.startedAt], [1, 5, begun]);
  // Two parts at once are still two.
  await together(head(6), head(7), part(6), part(7));
  assert.deepEqual([p.session.asked!.atOnce, p.session.asked!.part, p.said()], [2, 7, ['start at part 0']]);
});

test('a skip counts from the first of the two requests on, and once', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20, FAKE_FIRST_MS: 300 }));
  const p = await watching();
  await p.take(head(0), part(0), head(1), part(1));
  const begun = p.hand.startedAt;
  const skipped = p.get(head(300));
  await until('the request', () => p.session.asked!.part === 300);
  const since = p.hand.startedAt;
  assert.ok(since > begun);
  await sleep(20);
  await p.take(part(300));
  assert.equal((await skipped).status, 200);
  assert.equal(p.hand.startedAt, since);
  // Back, the part first.
  await p.take(part(0), head(0));
  assert.deepEqual(p.said(), ['start at part 0', 'skip from part 1 to 300', 'skip from part 300 to 0']);
});

test('only parts give a speed sample, from one part to the request for the next, and no header changes it', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await watching();
  await until('part 4', () => fs.existsSync(p.job.segmentPath(4)));
  /** Large enough for a sample. The others are too small for one. */
  fs.truncateSync(p.job.segmentPath(2), 1024 ** 2);
  const speed = () => throughputOf(p.session.id).connectionKbps;
  await p.take(head(0), part(0), head(1), part(1), part(2), head(2));
  await sleep(100);
  await p.take(head(3));
  assert.equal((await p.get(head(3), 'HEAD')).status, 200);
  assert.equal(speed(), null);
  await p.take(part(3));
  // 1 MB in a tenth of a second and a little.
  assert.ok(speed()! > 1000 && speed()! < (1024 ** 2 * 8) / 90, `${speed()} kbps`);
});

test('a HEAD request for a header, one for a part that there isn\'t, and one in a film without them count as nothing', async () => {
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await watching();
  await p.take(head(0), part(0));
  const before = { ...p.session.asked! };
  assert.equal((await p.get(head(300), 'HEAD')).status, 200);
  assert.equal((await p.get(head(1800))).status, 404);
  assert.deepEqual(p.session.asked, before);
  for (const o of [{ headerPerPart: undefined }, { deviceProfile: { videoCodecs: ['vp9'], containers: ['mp4'], audioCodecs: ['aac'] } }]) {
    const one = await watching(o);
    assert.equal(one.job.segmentExt, 'deviceProfile' in o ? 'ts' : 'm4s');
    const at = { ...one.session.asked! };
    assert.equal((await one.get(head(2))).status, 404);
    assert.deepEqual(one.session.asked, at);
    assert.doesNotMatch((await one.get('master.m3u8')).body.toString(), /seg\d+_init/);
  }
});

test('Auto: r1_seg7_init.mp4 starts that quality at part 7', async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const p = await watching({ adaptive: true });
  const { activeId, ladder } = p.session.abr!;
  const other = ladder.find((r) => r.id !== activeId)!.id;
  assert.equal(p.job.segmentExt, 'm4s');
  assert.match((await p.get(`r${other}.m3u8`)).body.toString(), new RegExp(`^#EXT-X-MAP:URI="r${other}_seg7_init\\.mp4\\?token=[^"]+"\\n#EXTINF:4\\.000,\\nr${other}_seg7\\.m4s\\?token=`, 'm'));
  await p.take(`r${activeId}_seg0_init.mp4`, `r${activeId}_seg0.m4s`);
  const init = await p.get(`r${other}_seg7_init.mp4`);
  assert.match(init.body.toString(), /^init of the run from 7 /);
  assert.deepEqual([init.headers['content-type'], init.headers['cache-control']], ['video/mp4', 'private, max-age=600']);
  assert.deepEqual([p.session.asked!.part, p.session.asked!.quality, p.session.abr!.activeId], [7, other, other]);
  await p.take(`r${other}_seg7.m4s`);
  assert.deepEqual(from(fake), [0, 7]);
  assert.deepEqual(p.said(), ['start at part 0', `quality ${activeId} → ${other}, skip from part 0 to 7`]);
  assert.equal((await p.get(`r${other}_init.mp4`)).status, 200);
  assert.equal((await p.get('r9_seg7_init.mp4')).status, 404);
});
