// What a device has to do, as everything that converts here says it: the work of a film by its file and by the command that is built for
// it (transcoder.ts filmWork, filmMbps), also when that changes in the middle, and that of a converted download and of Play To. What
// counts there and for whom: gpu-select.test.ts; how long a film keeps its place: film-away-job.test.ts.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

const { buildApp } = await import('../src/app.ts');
const { createRenditionManager } = await import('../src/services/abr.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { filmSpeed } = await import('../src/services/deviceSpeed.ts');
const { conversionsOn, mbpsOf, softwareTarget, worksOn } = await import('../src/services/gpuSelect.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const renderers = await import('../src/services/renderers/index.ts');
const { setKv } = await import('../src/services/settings.ts');
const { buildArgs, filmMbps, filmWork, hasFilter } = await import('../src/services/transcoder.ts');
const { option, removeAll, until } = await import('./film-fake.ts');
const { CARD, FILM, FMP4, cleanup, filmJob, open, player, workerJob } = await import('./film-jobs.ts');
const { playsOn, midFilm, sharedDisk, short, standIns } = await import('./film-stand-in.ts');

const CPU = softwareTarget();
/** A Full HD film whose file says everything. */
const FULL_HD: TranscodeOptions = { ...FILM, bitrate: 8000, maxHeight: null, sourceWidth: 1920, sourceHeight: 1080, frameRate: 24, sourceKbps: 12_000 };
const WORK = { codec: 'h264', above1080: false, hdr: false, burnIn: false, preset: 'veryfast', fast: false, size: 1080, sourceKbps: 12_000 };
const UHD = { sourceWidth: 3840, sourceHeight: 2160 };

/* ----------------------------------- by its file ----------------------------------- */

test('a film whose file says little counts as one in Full HD, and never as nothing', () => {
  const unknown = { ...WORK, sourceKbps: null };
  for (const [what, says] of [
    ['nothing', { sourceWidth: null, sourceHeight: null, frameRate: null, sourceKbps: null }],
    ['left out', { sourceWidth: undefined, frameRate: undefined, sourceKbps: undefined, sourceHeight: null }],
    ['0', { sourceWidth: 0, sourceHeight: 0, frameRate: 0, sourceKbps: 0 }],
    ['no number', { sourceWidth: NaN, sourceHeight: NaN, frameRate: NaN, sourceKbps: NaN }],
  ] as [string, Partial<TranscodeOptions>][]) {
    const film = { ...FULL_HD, ...says };
    assert.deepEqual(filmWork(film, CPU), unknown, what);
    assert.equal(filmMbps(film), 28, what);
    assert.ok(filmSpeed(CPU, filmWork(film, CPU)) > 0, what);
    for (const bitrate of [0, NaN]) assert.deepEqual([filmWork({ ...film, bitrate }, CPU), filmMbps({ ...film, bitrate })], [unknown, 29], `${what}, and a bitrate of ${bitrate}`);
  }
});

test('the work of a film, by its source and by the picture that is made', () => {
  for (const [what, o, expected] of [
    ['Full HD', {}, {}],
    ['4K made into Full HD', { ...UHD, maxHeight: 1080 }, { above1080: true }],
    ['4K made into 4K', { ...UHD, bitrate: 20_000 }, { above1080: true, size: 2160 }],
    ['HDR, with subtitles drawn in', { hdr: true, burnSubtitle: { kind: 'embedded-image', streamIndex: 3 } }, { hdr: true, burnIn: true }],
    ['a bitrate for 720p', { bitrate: 4000 }, { size: 720 }],
    ['one that begins with a smaller picture', { smaller: { height: 720, stepsDown: 1, size: 720, tooMuch: 1080 } }, { size: 720 }],
    ['a wide one', { sourceHeight: 800 }, {}],
    ['a wide one in 4K', { sourceWidth: 3840, sourceHeight: 1600, maxHeight: 800 }, { above1080: true }],
    ['30 pictures a second', { frameRate: 30 }, {}],
    ['50 pictures a second', { frameRate: 50 }, { fast: true }],
    ['59.94, as its file says', { frameRate: null, videoRange: { frameRate: 59.94 } }, { fast: true }],
  ] as [string, Partial<TranscodeOptions>, object][]) {
    assert.deepEqual(filmWork({ ...FULL_HD, ...o }, CPU), { ...WORK, ...expected }, what);
  }
});

test('an interlaced film: the pictures that are made count, and that is one for each field everywhere but on Quick Sync', () => {
  const interlaced = (frameRate: number | null, fieldOrder = 'tt') => ({ frameRate: null, videoRange: { frameRate, fieldOrder } as TranscodeOptions['videoRange'] });
  // Every filter is there, so a card does all of it itself.
  const device = { vaapiDevice: '/dev/dri/renderD128', gpuIndex: 0, caps: { hasFilter: () => true, features: { openclBt2390: true, subtitlesAlpha: true } } };
  for (const [what, says, fields, fast, onQuickSync] of [
    ['25 pictures a second', interlaced(25), true, true, false],
    ['29.97', interlaced(29.97, 'bb'), true, true, false],
    ['its first field is stored last', interlaced(25, 'bt'), true, true, false],
    ['an unknown rate', interlaced(null), true, true, false],
    ['0', interlaced(0), true, true, false],
    ['12 pictures a second', interlaced(12), true, false, false],
    ['50 pictures a second', interlaced(50), true, true, true],
    ['25, not interlaced', interlaced(25, 'progressive'), false, false, false],
    ['25, said to be not interlaced whatever its file says', { ...interlaced(25), fieldOrder: 'progressive' }, false, false, false],
    ['25, said to be interlaced', { frameRate: 25, fieldOrder: 'tt' }, true, true, false],
  ] as [string, Partial<TranscodeOptions>, boolean, boolean, boolean][]) {
    const film = { ...FULL_HD, ...says };
    for (const hw of ['none', 'nvenc', 'vaapi', 'qsv', 'amf'] as const) {
      const { args } = buildArgs(film, os.tmpdir(), 0, { hw, platform: 'linux', ...(hw === 'none' ? {} : { device }) });
      assert.equal(/=send_field|rate=field/.test(option({ args }, '-vf')!), fields && hw !== 'qsv', `${what}, ${hw}: its command`);
      assert.equal(filmWork(film, { ...CPU, hw }).fast, hw === 'qsv' ? onQuickSync : fast, `${what}, ${hw}`);
    }
  }
});

test('what a film needs on a helper\'s line: its own bitrate and that of what comes back', () => {
  for (const [what, o, mbps] of [
    ['Full HD', {}, 20],
    ['an unknown source', { sourceKbps: null }, 28],
    ['an unknown source in 4K', { ...UHD, sourceKbps: null }, 68],
    ['in HEVC, as it was wished', { videoCodec: 'hevc' }, 17.2],
    ['in H.264, as it was settled', { videoCodec: 'hevc', form: { codec: 'h264', segmentType: 'mpegts' } }, 20],
    ['4K made into 4K, at an unknown bitrate', { ...UHD, bitrate: 0 }, 32],
    ['4K made into Full HD, at an unknown bitrate', { ...UHD, bitrate: 0, maxHeight: 1080 }, 21],
  ] as [string, Partial<TranscodeOptions>, number][]) {
    assert.equal(filmMbps({ ...FULL_HD, ...o }), mbps, what);
  }
});

/* ---------------------------------- by its command ---------------------------------- */

test('the setting is the one that the command has: a helper\'s entry can have its own, this server\'s processor goes by the film\'s', async () => {
  const runs = standIns();
  const quality = { encoderProfile: 'quality' as const };
  for (const [name, entry, o, preset] of [
    ['here', {}, {}, 'veryfast'],
    ['here, set to medium', {}, { preset: 'medium' }, 'medium'],
    ['here, with the faster one', {}, { faster: true }, 'superfast'],
    ['here, with an entry for quality', quality, {}, 'veryfast'],
    ['helper', {}, {}, 'veryfast'],
    ['helper, with the faster one', {}, { faster: true }, 'superfast'],
    ['helper, with an entry for quality', quality, {}, 'medium'],
    ['helper, with an entry for quality and the faster one', quality, { faster: true }, 'medium'],
  ] as [string, object, Partial<TranscodeOptions>, string][]) {
    const w = name.startsWith('helper') ? await workerJob(name, o) : null;
    const job = w?.job ?? filmJob(o);
    const at = { ...job.entry, ...entry, entryId: 'cpu' };
    Object.assign(job, { chain: [at] });
    job.start(0);
    const { args } = w ? w.starts()[0] : runs.at(-1)!;
    const [work, ...more] = worksOn(at.physicalKey);
    assert.deepEqual([option({ args }, '-preset'), work.preset, more], [preset, preset, []], name);
    // (For a film that isn't there yet it is asked by the entry alone.)
    assert.equal(filmWork(job.opts, at).preset, preset, name);
    job.stop();
    assert.deepEqual(worksOn(at.physicalKey), [], name);
  }
});

test('a film that goes on with the faster setting, and then with a smaller picture: its work is the new one from then on', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), { sourceWidth: 1920 });
  job.start(0);
  const work = () => worksOn('local:cpu').map(({ preset, size }) => [preset, size]);
  assert.deepEqual(work(), [['veryfast', 1080]]);
  const n = await playsOn(job, runs, 0, 0.9);
  assert.deepEqual(work(), [['superfast', 1080]]);
  await playsOn(job, runs, n, 0.9);
  assert.deepEqual(work(), [['superfast', 720]]);
});

test('a helper\'s card fails in HEVC and goes on in H.264: the film\'s work and what it needs on the line are those of H.264', async () => {
  const w = await workerJob('Goes down', { ...FMP4, bitrate: 8000, sourceKbps: 12_000 });
  Object.assign(w.job, { chain: [{ ...CARD, workerId: w.worker.id, codec: 'hevc' }], hw: 'nvenc', codec: 'hevc' });
  w.job.start(0);
  const now = () => [worksOn(CARD.physicalKey).map(({ codec }) => codec), mbpsOf(w.worker.id)];
  assert.deepEqual(now(), [['hevc'], 17.2]);
  void open(w.job, 0);
  w.say('Error while opening encoder\n');
  w.exit(1);
  await until('the next run', () => w.starts().length === 2);
  assert.deepEqual([option({ args: w.starts()[1].args }, '-c:v'), ...now()], ['h264_nvenc', ['h264'], 20]);
});

test('a film in Auto: the quality that its player has left counts no more, also while it still makes a part; and a prepared film counts from Play on', async () => {
  const runs = standIns();
  const ladder = [[1080, 8000], [720, 4000]].map(([height, videoKbps], id) => ({ id, height, width: (height * 16) / 9, videoKbps, bandwidth: 0, label: `${height}p` }));
  const film = createRenditionManager(`device-work-${process.pid}`, { ...FULL_HD, film: player() }, ladder, 0, 0);
  cleanup.push(() => film.stop());
  const sizes = () => worksOn('local:cpu').map(({ size }) => size);
  assert.deepEqual(sizes(), [1080]);
  runs[0].part(film.activeJob as ReturnType<typeof filmJob>, 0);
  await film.segment(0, 0);
  // Its player still waits for this one when it goes on in the other quality.
  for (const quality of [0, 1]) film.segment(quality, 1).catch(() => {});
  assert.deepEqual([runs.map((run) => run.sent), conversionsOn('local:cpu', {}).running - 1, sizes()], [[[], []], 1, [720]]);
  film.stop();
  assert.deepEqual(sizes(), []);

  const prepared = filmJob();
  prepared.start(0);
  prepared.hold(2);
  assert.deepEqual(sizes(), []);
  prepared.release();
  assert.deepEqual(sizes(), [720]);
});

/* ------------------------------ films, downloads, Play To ------------------------------ */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-device-work-'));
const user = await createUser({ username: 'device-work', password: 'pw-123456', isAdmin: true });
const { token } = issueToken(user.id, { deviceId: 'device-work', deviceName: 'Work', platform: 'ios' } as any);
const headers = { authorization: `Bearer ${token}` };
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const portOf = (server: { address(): unknown }) => (server.address() as AddressInfo).port;
const server = `http://127.0.0.1:${portOf(app.server)}`;
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(tmp);
});
/** A server on this machine, until the end of the test; answers its port. */
async function serves(answer: http.RequestListener): Promise<number> {
  const it = http.createServer(answer);
  await new Promise<void>((resolve) => it.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    it.closeAllConnections();
    it.close();
  });
  return portOf(it);
}
const now = new Date().toISOString();
db.insert('libraries', { id: 'work-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** A film in the library: 4K HDR with 50 pictures a second, 48 Mbit/s. */
function title(o: Record<string, unknown>): string {
  const id = `work-${++films}`;
  db.insert('items', { id, library_id: 'work-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now });
  db.insert('media', {
    id: `${id}-m`, item_id: id, duration_ms: 7_200_000, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 48_000, hdr: 1, subs: '[]', width: 3840, height: 2160, video_codec: 'hevc',
    video_range: JSON.stringify({ frameRate: 50 }), audio: JSON.stringify([{ index: 1, codec: 'aac', language: 'eng', title: null, channels: 2, default: true, formatLabel: 'AAC' }]), ...o,
  });
  return id;
}
/** Its source never answers, so whoever converts it is at that until it is ended. */
const silent = async (range: object) => title({ remote_url: `http://127.0.0.1:${await serves(() => {})}/film.mkv`, video_range: JSON.stringify(range) });
/** What all of these make of that film, on this server's processor. */
const LARGE = { ...WORK, above1080: true, fast: true, sourceKbps: 48_000 };
const works = () => worksOn('local:cpu');
/** What the file says of its pictures, and whether a conversion is fast work that makes one of each field, or leaves them as they are. */
const RATES = [[{ frameRate: 50 }, true, true], [{ frameRate: 25, fieldOrder: 'tt' }, true, false], [{ frameRate: 25 }, false, false]] as const;

test('a film that somebody plays: what its file says is in its work', async () => {
  standIns();
  for (const [n, [range, fast]] of RATES.entries()) {
    const file = path.join(tmp, `film-${n}.mkv`);
    fs.writeFileSync(file, 'a film');
    const played = await app.inject({
      method: 'POST', url: `/api/v1/playback/${title({ path: file, video_range: JSON.stringify(range) })}`, headers,
      payload: { startMs: 0, adaptive: false, deviceProfile: { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] } },
    });
    assert.equal(played.statusCode, 200, played.body);
    assert.deepEqual(works(), [{ ...LARGE, hdr: true, fast }], JSON.stringify(range));
    stopAllSessions();
    assert.deepEqual(works(), []);
  }
});

test('a converted download: its work, for as long as it runs', async () => {
  for (const [range,, fast] of RATES) {
    const id = await silent(range);
    assert.deepEqual(works(), []);
    const download = http.get(`${server}/api/v1/stream/download/${id}?quality=720p`, { headers });
    download.on('error', () => {});
    await until('the download to begin', () => works().length > 0);
    assert.deepEqual(works(), [{ ...LARGE, size: 720, fast }], JSON.stringify(range));
    download.destroy();
    await until('its end', () => works().length === 0);
  }
});

test('what a TV is sent with Play To: its work, for as long as it runs', async () => {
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
    udn: 'uuid:work-tv', friendlyName: 'TV', manufacturer: null, modelName: null, deviceType: 'MediaRenderer:1', iconUrl: null,
    avTransport, renderingControl: null, connectionManager: null, groupRenderingControl: null, isSonos: false, rinconId: null,
  }, false);
  renderers._test.upsert(it);
  cleanup.push(() => renderers._test.reset());
  for (const [range,, fast] of RATES) {
    const r = await app.inject({ method: 'POST', url: `/api/v1/renderers/${it.id}/play`, headers, payload: { itemId: await silent(range) } });
    assert.deepEqual([r.statusCode, r.json().method], [200, 'transcode'], r.body);
    const plays = http.get(server + new URL(address.replaceAll('&amp;', '&')).pathname);
    plays.on('error', () => {});
    await until('the TV\'s conversion to begin', () => works().length > 0);
    // (Without that filter HDR stays as it is.)
    assert.deepEqual(works(), [{ ...LARGE, hdr: hasFilter('zscale'), fast }], JSON.stringify(range));
    plays.destroy();
    await until('its end', () => works().length === 0);
  }
});
