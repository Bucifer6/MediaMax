// The limit for conversions at once counts what this server converts itself, wherever it is asked for, and a film that is already playing
// is never refused. Films are converted by a fake converter (film-fake.ts), and by another computer that takes one and makes nothing of it.
import { after, afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { LivePlayRequest, PlaybackInfo, PlaybackPrepareResult, PlaybackRequest } from '@mediamax/shared';
import type { PlaySession } from '../src/services/playback.ts';

const { db } = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { authenticate, createUser, issueToken } = await import('../src/services/auth.ts');
const { conversionsHere, countEncoders, roomHere } = await import('../src/services/conversionLimit.ts');
const { filmsHere, jobLoad, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { playChannel, stopAllLive } = await import('../src/services/livetv/livetv.ts');
const { encoderLoad, getSession, registerSession, stopAllSessions, stopSession, transcodeCount, warmSlots, warmTuning, wasPlaying } = await import('../src/services/playback.ts');
const renderers = await import('../src/services/renderers/index.ts');
const { xmlText } = await import('../src/services/renderers/xml.ts');
const { setKv } = await import('../src/services/settings.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { onWorkerMessage } = await import('../src/services/workers/registry.ts');
const { entriesOf, helper, processor, report, takesPlace, thisServer } = await import('./computers.ts');
const { fakeConverter, removeAll, until } = await import('./film-fake.ts');
const { CARD, filmJob, hurry, listOf, player, realFilm, workerJob } = await import('./film-jobs.ts');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-conversion-limit-'));
const user = await createUser({ username: 'limit', password: 'pw-123456', isAdmin: true });
warmTuning.minIntervalMs = 0;

/* ---------------------------------- what is played ---------------------------------- */

const now = new Date().toISOString();
db.insert('libraries', { id: 'limit-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let titles = 0;
/** A film whose picture no player here can take, a song or a trailer. `file`: one that can really be read. */
function title(type: 'movie' | 'track' | 'trailer' = 'movie', { seconds = 7200 as number | null, file = '' } = {}): string {
  const id = `limit-${++titles}`;
  if (!file) fs.writeFileSync(file = path.join(root, `${id}.mkv`), 'a film');
  const duration_ms = seconds && seconds * 1000;
  db.insert('items', {
    id, library_id: 'limit-lib', type: type === 'trailer' ? 'video' : type, title: 'Film', sort_title: id, duration_ms, added_at: now, updated_at: now,
    ...(type === 'trailer' ? { parent_id: title(), extra: '{"extraType":"trailer"}' } : {}),
  });
  const { size, mtimeMs } = fs.statSync(file);
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms, size, mtime: Math.floor(mtimeMs), probed_at: now, container: 'mkv', bitrate: 8000, hdr: 0, video_range: 'null', subs: '[]',
    ...(type === 'track' ? {} : { width: 1920, height: 1080, video_codec: 'vc1' }),
    audio: JSON.stringify([{ index: 1, codec: 'eac3', language: 'eng', title: null, channels: 6, default: true, formatLabel: 'E-AC-3' }]),
  });
  return id;
}

const channels = http.createServer((_req, res) => void res.end());
await new Promise<void>((done) => channels.listen(0, '127.0.0.1', done));
db.insert('live_sources', { id: 'limit-tv', name: 'TV', type: 'm3u', url: 'http://127.0.0.1:9/list.m3u', enabled: 1, proxy_streams: 1, created_at: now });
function channel(): string {
  const id = `limit-channel-${++titles}`;
  db.insert('channels', { id, source_id: 'limit-tv', remote_id: id, name: id, stream_url: `http://127.0.0.1:${(channels.address() as AddressInfo).port}/${id}.ts`, epg_channel_id: id });
  return id;
}

/** A TV that takes MPEG-TS alone, and the address that it was given last. */
const tv = { address: '' };
const tvServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url === '/desc.xml') {
      const services = ['AVTransport', 'RenderingControl', 'ConnectionManager'].map((s) => `<service><serviceType>urn:schemas-upnp-org:service:${s}:1</serviceType><controlURL>/${s}</controlURL></service>`);
      return res.end(`<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>TV</friendlyName><UDN>uuid:limit-tv</UDN><serviceList>${services.join('')}</serviceList></device></root>`);
    }
    const action = /#(\w+)/.exec(String(req.headers.soapaction))![1];
    if (action === 'SetAVTransportURI') tv.address = xmlText(body, 'CurrentURI')!;
    const says = { GetProtocolInfo: '<Sink>http-get:*:video/mpeg:*</Sink>', GetTransportInfo: '<CurrentTransportState>PLAYING</CurrentTransportState>' }[action] ?? '';
    res.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="x">${says}</u:${action}Response></s:Body></s:Envelope>`);
  });
});
await new Promise<void>((done) => tvServer.listen(0, '127.0.0.1', done));
setKv('renderers.settings', { enabled: true, mdns: false, allowPublicHosts: false, streamBaseUrl: null });

/* ---------------------------------- who plays it ---------------------------------- */

const app = await buildApp();
after(async () => {
  stopAllSessions();
  renderers._test.reset();
  await app.close();
  for (const s of [channels, tvServer]) {
    s.close();
    s.closeAllConnections();
  }
  await removeAll(root);
});
afterEach(() => {
  // (The channels first: one that its last viewer leaves goes on for 15 s, and so would these tests.)
  stopAllLive();
  stopAllSessions();
});

const deviceProfile = { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] };
/** The same player, which keeps the sound as it is: the film comes in fMP4 then, with one header for all of it. */
const KEEPS_SOUND = { deviceProfile: { ...deviceProfile, audioCodecs: ['aac', 'eac3'] } };
let devices = 0;
function device() {
  const { token } = issueToken(user.id, { deviceId: `limit-${++devices}`, deviceName: 'Player', platform: 'web' });
  const send = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => app.inject({ method, url: `/api/v1/${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  /** Asks for a title. What it gets, or null: the server is busy. */
  const asks = async (id: string, o: Partial<PlaybackRequest> = {}): Promise<PlaybackInfo | null> => {
    const r = await send('POST', `playback/${id}`, { startMs: 0, deviceProfile, ...o });
    if (r.statusCode === 503 && r.json().error === 'transcoder_busy') return null;
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const ctx = authenticate(token)!;
  return {
    ctx, send, asks,
    /** The same for a channel, which is re-encoded unless `o` says otherwise. */
    watches: (id: string, o: LivePlayRequest = {}): Promise<PlaybackInfo | null> => playChannel(ctx, id, { reencode: 'always', ...o }, '127.0.0.1').catch((e) => {
      assert.equal(e.code, 'transcoder_busy', e.message);
      return null;
    }),
    plays: async (id: string, o?: Partial<PlaybackRequest>) => getSession((await asks(id, o))!.sessionId)!,
    prepares: async (id: string): Promise<PlaybackPrepareResult> => (await send('POST', `playback/${id}/prepare`, { startMs: 0, deviceProfile })).json(),
    /** One file of what it plays. */
    gets: (session: { id: string }, file: string) => send('GET', `stream/hls/${session.id}/${file}`),
  };
}

/**
 * This server converts so many at once. `pc`: another computer stands before it in the list, and takes one film. `alone`: only that one is
 * to convert anything.
 */
function server(t: TestContext, limit: number, { pc = false, alone = false } = {}) {
  const other = pc || alone ? helper(t, 'pc', [processor()]) : null;
  thisServer(t, [processor()], {
    maxConcurrent: limit, segmentSeconds: 4,
    ...(other ? { mode: 'advanced', softwareFallback: !alone, targets: [{ id: 'pc', enabled: true, hwAccel: 'none', workerId: other.id, maxJobs: 1 }] } : {}),
  });
  return other;
}
/** Two films come to this server, as they do when their computer is lost: it stands above its limit then. */
function twoMore(t: TestContext) {
  for (const film of [{}, {}]) takesPlace(t, softwareTarget(), undefined, { film });
}
/** Where its film is converted. */
const at = (session: { job: { entry: { entryId: string } } | null }) => session.job!.entry.entryId;

/* ---------------------------------- what counts ---------------------------------- */

test('a film counts once, while a quality that its player wants has its place on this server', (t) => {
  server(t, 2);
  const pc = helper(t, 'pc', [processor()]);
  const [here] = entriesOf(report([processor()]));
  const film = {};
  const [first] = [takesPlace(t, here, undefined, { film }), takesPlace(t, here, undefined, { film })];
  takesPlace(t, here, undefined, { film: {}, prepared: () => true });
  takesPlace(t, here, undefined, { film: {}, wanted: () => false });
  takesPlace(t, pc.entries()[0]);
  assert.equal(conversionsHere(), 1, 'not one that is only prepared, nor a quality that was left, nor one that another computer has');
  assert.equal(roomHere(), true);
  const second = takesPlace(t, here);
  assert.deepEqual([conversionsHere(), roomHere()], [2, false]);
  assert.equal(conversionsHere({ film }), 1, 'without this film');
  assert.equal(conversionsHere({ ending: (id) => id === second }), 1, 'without what ends');
  assert.equal(conversionsHere({ ending: (id) => id === first }), 2, 'its other quality goes on');
});

test('whatever else says how many encoders it has at work counts too, but for what ends with these sessions', (t) => {
  server(t, 2);
  t.after(() => countEncoders('test', () => 0));
  countEncoders('test', (except) => (except?.has('mine') ? 1 : 2));
  assert.deepEqual([conversionsHere(), roomHere(), encoderLoad()], [2, false, 2]);
  assert.equal(conversionsHere({ sessions: new Set(['mine']) }), 1);
  assert.equal(encoderLoad(new Set(['mine'])), 1);
});

test('a film between two machines counts where it goes', async () => {
  fakeConverter((_run, args) => (args.includes('h264_nvenc') ? { FAKE_FAIL_AT: 0 } : {}));
  const { job, goodbye } = await workerJob('pc', { film: player() });
  const pc = job.entry;
  Object.assign(job, { chain: [pc, softwareTarget()] });
  job.start(0);
  assert.equal(conversionsHere(), 0, 'it is on the other computer');
  goodbye();
  await until('it goes on here', () => conversionsHere() === 1);

  const other = await workerJob('other', { film: player() });
  const back = other.job;
  Object.assign(back, { chain: [CARD, back.entry], hw: 'nvenc' });
  job.stop();
  back.start(0);
  assert.equal(conversionsHere(), 1, 'on the card here');
  back.waitForSegment(0).catch(() => {});
  await until('its card has failed', () => !!back.entry.workerId);
  assert.equal(conversionsHere(), 0, 'it goes on at the other computer');
});

test('a viewer in Auto counts once, also while two qualities run', async (t) => {
  server(t, 100);
  fakeConverter(() => ({ FAKE_PART_MS: 500 }));
  const d = device();
  const session = await d.plays(title(), { adaptive: true });
  assert.equal(encoderLoad(), 1);
  const [first, second] = session.abr!.ladder.map((r) => r.id).sort((a) => (a === session.abr!.activeId ? -1 : 1));
  const parts = [first, second].map((r) => d.gets(session, `r${r}_seg0.ts`));
  await until('both are at work', () => jobLoad.view().physical('local:cpu') === 2);
  assert.equal(encoderLoad(), 1);
  assert.deepEqual((await Promise.all(parts)).map((r) => r.statusCode), [200, 200]);
  assert.equal(encoderLoad(), 1);
});

test('a film whose parts are all made counts no more', async (t) => {
  server(t, 1);
  fakeConverter();
  const [d, somebodyElse] = [device(), device()];
  const session = await d.plays(title('movie', { seconds: 8 }));
  assert.equal(encoderLoad(), 1);
  assert.equal(await somebodyElse.asks(title()), null, 'the server is full');
  await until('its last part', () => session.job!.exited && !session.job!.busy);
  assert.equal(getSession(session.id), session, 'it is still being played');
  assert.equal(encoderLoad(), 0);
  assert.ok(await somebodyElse.asks(title()));
});

test('a song and a muted preview count as long as somebody has them; a film of unknown length only while it is converted here', async (t) => {
  server(t, 100, { pc: true });
  fakeConverter();
  const d = device();
  const song = await d.plays(title('track', { seconds: 8 }));
  await until('all of the song is made', () => song.job!.exited);
  assert.equal(encoderLoad(), 1);
  const preview = await d.plays(title('trailer', { seconds: 8 }), { preview: true });
  assert.equal(encoderLoad(), 2);
  stopSession(song.id);
  stopSession(preview.id);
  assert.equal(encoderLoad(), 0);

  const [there, here] = [await device().plays(title('movie', { seconds: null })), await device().plays(title('movie', { seconds: null }))];
  assert.deepEqual([at(there), at(here), encoderLoad()], ['pc', 'software', 1]);
});

test('the dashboard goes on counting all films', async (t) => {
  server(t, 100, { pc: true });
  fakeConverter();
  const [there, here] = [await device().plays(title()), await device().plays(title())];
  assert.deepEqual([at(there), at(here)], ['pc', 'software']);
  assert.deepEqual([transcodeCount(), encoderLoad()], [2, 1]);
});

/* ---------------------------------- who asks ---------------------------------- */

/** One that can really be read. */
const real = title('movie', { file: realFilm(2) });
const tellsTv = async (what: 'play' | 'seek' | 'next', body: object = {}) => {
  const { manual } = await renderers.addManual({ kind: 'dlna', descriptionUrl: `http://127.0.0.1:${(tvServer.address() as AddressInfo).port}/desc.xml`, name: 'TV' });
  const r = await device().send('POST', `renderers/${manual[0].id}/${what}`, body);
  assert.ok(r.statusCode === 200 || r.json().error === 'transcoder_busy', r.body);
  return r.statusCode;
};
const playsOnTv = (o: object = {}) => tellsTv('play', { itemId: real, startMs: 0, ...o });
/** The TV fetches what it was told to play, to its end. */
const tvFetches = async () => {
  const r = await app.inject({ url: new URL(tv.address).pathname });
  assert.ok(r.statusCode === 503 ? r.json().error === 'transcoder_busy' : r.rawPayload[0] === 0x47, `${r.statusCode}, ${r.rawPayload.length} bytes`);
  return r.statusCode;
};

/** Everybody who goes by the limit. `first`: what has to be there while the server has room; then it asks, and says whether it goes ahead. */
const asking: { who: string; limit?: number; first?: () => Promise<unknown>; goesAhead: () => Promise<boolean> }[] = [
  { who: 'a film', goesAhead: async () => !!(await device().asks(title())) },
  {
    who: 'a prepared film',
    goesAhead: async () => {
      const { warm, reason } = await device().prepares(title());
      assert.ok(warm === 'job' || reason === 'busy', `${reason}`);
      return warm === 'job';
    },
  },
  {
    // (It stays while what starts still leaves it its place.)
    who: 'a prepared film that others leave its place', limit: 2,
    goesAhead: async () => {
      await device().prepares(title());
      assert.equal(warmSlots.size, 1);
      await device().plays(title());
      return warmSlots.size === 1;
    },
  },
  { who: 'Live TV', goesAhead: async () => !!(await device().watches(channel())) },
  { who: 'Play To, when it is started', goesAhead: async () => (await playsOnTv()) === 200 },
  {
    who: 'Play To, when the device fetches its film', first: async () => assert.equal(await playsOnTv(), 200),
    goesAhead: async () => (await tvFetches()) === 200,
  },
  {
    who: 'a converted download',
    goesAhead: async () => {
      const r = await device().send('GET', `stream/download/${real}?quality=480p`);
      assert.ok(r.statusCode === 503 ? r.json().error === 'transcoder_busy' : r.rawPayload.includes('ftyp'), `${r.statusCode}, ${r.rawPayload.length} bytes`);
      return r.statusCode === 200;
    },
  },
];

for (const { who, limit = 1, first, goesAhead } of asking) {
  test(`${who}: a film on another computer leaves the place free`, async (t) => {
    t.after(() => renderers._test.reset());
    t.after(() => warmSlots.clear());
    fakeConverter();
    server(t, limit, { pc: true });
    await first?.();
    const there = await device().plays(title());
    assert.equal(at(there), 'pc');
    assert.equal(await goesAhead(), true);
  });

  test(`${who}: a film that this server converts takes the place`, async (t) => {
    t.after(() => renderers._test.reset());
    t.after(() => warmSlots.clear());
    fakeConverter();
    server(t, limit);
    await first?.();
    await device().plays(title());
    assert.equal(await goesAhead(), false);
  });
}

test('a film that was prepared on another computer takes no place here, and keeps its own', async (t) => {
  t.after(() => warmSlots.clear());
  fakeConverter();
  server(t, 1, { pc: true });
  const [d, other] = [device(), device()];
  assert.equal((await d.prepares(title())).warm, 'job');
  const [prepared] = warmSlots.entries();
  assert.equal(at(prepared.job.spawned), 'pc');
  assert.equal((await other.prepares(title())).warm, 'job', 'there is room here for another one');
  assert.equal(warmSlots.size, 2);
  const played = await device().plays(title());
  assert.equal(at(played), 'software');
  assert.deepEqual(warmSlots.entries(), [prepared], 'only the one that was made here gives way');
});

/* ---------------------------------- above the limit ---------------------------------- */

type Player = ReturnType<typeof device>;
const SMALLER_CHANNEL = { measuredBandwidth: 6000 };
const TILE = { multiview: true };
/** What a device has here, and what its viewer goes on to. `same`: it is given that already. */
const goingOn: { to: string; same?: boolean; has: (d: Player, id: string) => Promise<PlaybackInfo | null>; next: (d: Player, id: string) => Promise<PlaybackInfo | null> }[] = [
  { to: 'the next episode', has: (d) => d.asks(title()), next: (d) => d.asks(title()) },
  { to: 'another preview', has: (d) => d.asks(title('trailer'), { preview: true }), next: (d) => d.asks(title('trailer'), { preview: true }) },
  { to: 'a song after a film', has: (d) => d.asks(title()), next: (d) => d.asks(title('track')) },
  { to: 'another channel', has: (d, id) => d.watches(id), next: (d) => d.watches(channel()) },
  { to: 'a channel after a film', has: (d) => d.asks(title()), next: (d) => d.watches(channel()) },
  { to: 'a film after a channel', has: (d, id) => d.watches(id), next: (d) => d.asks(title()) },
  { to: 'another quality of its channel', same: true, has: (d, id) => d.watches(id), next: (d, id) => d.watches(id, SMALLER_CHANNEL) },
];

for (const { to, same = false, has, next } of goingOn) {
  test(`${to}, above the limit: it takes the place of what the device has here`, async (t) => {
    server(t, 1);
    fakeConverter();
    const [d, id] = [device(), channel()];
    const old = (await has(d, id))!;
    twoMore(t);
    assert.equal(encoderLoad(), 3);
    const got = await next(d, id);
    assert.ok(got);
    if (same) assert.equal(got.maxBitrate, 4000, 'not the one that it had');
    assert.equal(getSession(old.sessionId), undefined);
    assert.equal(encoderLoad(), 3, 'no more than before');
  });

  test(`${to}, above the limit, on a device that has nothing here any more: ${same ? 'its channel goes on' : 'refused'}`, async (t) => {
    server(t, 1);
    fakeConverter();
    const [d, id] = [device(), channel()];
    stopSession((await has(d, id))!.sessionId);
    twoMore(t);
    assert.equal(await next(device(), id), null, 'one that never had anything');
    const got = await next(d, id);
    assert.equal(!!got, same);
    if (same) assert.equal(got!.maxBitrate, 4000);
  });
}

/* ---------------------------------- above the limit, the player ends the old session first ---------------------------------- */

/** As Vibe's own players do before they ask for the next title or channel. */
const ends = (d: Player, { sessionId }: Pick<PlaybackInfo, 'sessionId'>) => d.send('DELETE', `playback/sessions/${sessionId}`);
/** This server above its limit of one, with somebody's film; the player of this device has just ended its own. */
async function endedAbove(t: TestContext) {
  server(t, 1);
  fakeConverter();
  const d = device();
  const old = (await d.asks(title()))!;
  twoMore(t);
  await ends(d, old);
  assert.equal(encoderLoad(), 2);
  return d;
}

for (const { to, same, has, next } of goingOn) {
  if (same) continue;
  test(`${to}, above the limit, and the player has ended what it had here: nobody else got its place, so the device keeps that for its next start`, async (t) => {
    server(t, 1);
    fakeConverter();
    const [d, id] = [device(), channel()];
    const old = (await has(d, id))!;
    twoMore(t);
    await ends(d, old);
    assert.deepEqual([getSession(old.sessionId), encoderLoad()], [undefined, 2]);
    assert.equal(await next(device(), id), null, 'another device gets nothing by that');
    assert.ok(await next(d, id));
    assert.equal(encoderLoad(), 3, 'no more than before');
  });
}

test('the place that a device keeps is for one start: a second one that adds a conversion is refused', async (t) => {
  const d = await endedAbove(t);
  assert.ok(await d.watches(channel(), TILE));
  assert.equal(encoderLoad(), 3);
  assert.equal(await d.watches(channel(), TILE), null);
  assert.equal(await d.asks(title('trailer'), { preview: true }), null);
});

for (const [what, o] of [['channels', {}], ['multiview tiles', TILE]] as const) {
  test(`several ${what} asked for at once: one gets the place that the device keeps`, async (t) => {
    const d = await endedAbove(t);
    const got = await Promise.all([channel(), channel(), channel()].map((id) => d.watches(id, o)));
    assert.deepEqual(got.map(Boolean), [true, false, false]);
    assert.equal(encoderLoad(), 3);
  });
}

test('the first start takes the place that a device keeps, whether it needs it or not', async (t) => {
  const d = await endedAbove(t);
  const direct = (await d.asks(title(), { deviceProfile: { videoCodecs: ['vc1'], containers: ['mkv'], audioCodecs: ['eac3'] } }))!;
  assert.equal(direct.method, 'direct');
  assert.equal(await d.asks(title()), null);
  assert.equal(encoderLoad(), 2);
});

test('a session that another start has replaced leaves no place to keep', async (t) => {
  server(t, 1);
  fakeConverter();
  const d = device();
  await d.asks(title());
  twoMore(t);
  await d.asks(title());
  assert.equal(encoderLoad(), 3);
  assert.equal(await d.asks(title('trailer'), { preview: true }), null);
});

for (const [seconds, keeps] of [[59, true], [61, false]] as const) {
  test(`${seconds} s after its film has ended a device ${keeps ? 'still has' : 'no longer has'} the place`, async (t) => {
    const d = await endedAbove(t);
    const { now: clock } = filmTiming;
    t.after(() => void (filmTiming.now = clock));
    filmTiming.now = () => clock() + seconds * 1000;
    assert.equal(!!(await d.asks(title())), keeps);
  });
}

test('the server was exactly at its limit when a session ended, so somebody else could take the place: the device keeps none', async (t) => {
  server(t, 2);
  fakeConverter();
  const [d, somebodyElse] = [device(), device()];
  await device().asks(title());
  const old = (await d.asks(title()))!;
  assert.equal(await somebodyElse.asks(title()), null);
  await ends(d, old);
  assert.ok(await somebodyElse.asks(title()));
  assert.equal(await d.asks(title()), null);
});

test('a device whose film was on another computer keeps no place here', async (t) => {
  const { d, session } = await fullServer(t);
  twoMore(t);
  await ends(d, { sessionId: session.id });
  // (Else the next one would go there.)
  takesPlace(t, session.job!.entry);
  assert.equal(await d.asks(title()), null);
});

test('a channel that doesn\'t start leaves the device the place that it keeps', async (t) => {
  server(t, 1);
  fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 0 } : {}));
  const d = device();
  const old = (await d.watches(channel()))!;
  twoMore(t);
  await ends(d, old);
  await assert.rejects(playChannel(d.ctx, channel(), { reencode: 'always' }, '127.0.0.1'), { code: 'stream_failed' });
  assert.ok(await d.watches(channel()));
  assert.equal(encoderLoad(), 3);
});

test('a channel that is still starting has the place that the player leaves behind it', async (t) => {
  server(t, 1);
  fakeConverter(() => ({ FAKE_PART_MS: 500 }));
  const d = device();
  const old = (await d.watches(channel()))!;
  twoMore(t);
  const starting = d.watches(channel(), TILE);
  await until('it is at work', () => encoderLoad() === 4);
  await ends(d, old);
  assert.equal(await d.watches(channel(), TILE), null);
  assert.ok(await starting);
  assert.equal(await d.watches(channel(), TILE), null);
  assert.equal(encoderLoad(), 3);
});

/* ---------------------------------- above the limit, everything of the film is made ---------------------------------- */

/** The player of a film in Auto goes on to another quality. Answers the conversion of the one before. */
async function changesQuality(d: Player, session: PlaySession) {
  const { job, abr } = session;
  const next = abr!.ladder.find((r) => r.id !== abr!.activeId)!.id;
  assert.equal((await d.gets(session, `r${next}_seg0.ts`)).statusCode, 200);
  assert.notEqual(session.job, job);
  return job!;
}
/** All of its film is made, minutes before its viewer has seen it. */
const allMade = (session: PlaySession) => until('its last part', () => !session.job!.busy);
/** This server above its limit of one, with films of others, and nothing is left to make of the one that this device plays. */
async function madeAbove(t: TestContext, { seconds = 8 as number | null, ...o }: { seconds?: number | null } & Partial<PlaybackRequest> = {}) {
  server(t, 1);
  // (So slowly that the others are there before its last part is.)
  fakeConverter((run) => ({ FAKE_PART_MS: 300, ...(run === 1 && !seconds ? { FAKE_SECONDS: 8 } : {}) }));
  const d = device();
  const session = await d.plays(title('movie', { seconds }), o);
  twoMore(t);
  assert.equal(encoderLoad(), 3);
  if (o.adaptive) await changesQuality(d, session);
  await allMade(session);
  assert.equal(getSession(session.id), session, 'it is still being played');
  assert.equal(encoderLoad(), 2);
  return { d, session, old: { sessionId: session.id } };
}
/** Another computer makes the two parts of the film that it was given last. */
async function makesAll({ id, runs }: NonNullable<ReturnType<typeof server>>) {
  const { jobId, args } = runs.at(-1)!;
  const [list, part] = [args.at(-1)!, args[args.indexOf('-hls_segment_filename') + 1]];
  for (const [url, payload] of [[part.replace('%d', '0'), 'a part'], [part.replace('%d', '1'), 'a part'], [list, `${listOf({ 0: 4, 1: 4 })}#EXT-X-ENDLIST\n`]]) {
    const r = await app.inject({ method: 'PUT', url: new URL(url).pathname, headers: { 'content-type': 'application/octet-stream' }, payload });
    assert.equal(r.statusCode, 200, r.body);
  }
  onWorkerMessage(id, { type: 'job.exit', jobId, code: 0, signal: null });
}
const later = (seconds: number) => {
  const { now: clock } = filmTiming;
  filmTiming.now = () => clock() + seconds * 1000;
};

for (const [how, endsFirst] of [['the player has ended its session', true], ['the start takes the place of its session', false]] as const) {
  for (const seconds of [0, 90]) {
    test(`above the limit, ${seconds} s after the last part of a film was made, and ${how}: nobody else got its place, so what the device plays next goes ahead`, async (t) => {
      const { d, old } = await madeAbove(t);
      later(seconds);
      if (endsFirst) await ends(d, old);
      assert.equal(await device().asks(title()), null, 'another device gets nothing by that');
      assert.ok(await d.asks(title()));
      assert.equal(encoderLoad(), 3, 'no more than before');
    });
  }

  for (const [what, o] of [['a film in Auto', { adaptive: true }], ['a film of unknown length', { seconds: null }]] as const) {
    test(`above the limit, everything of ${what} is made, and ${how}: a channel gets its place`, async (t) => {
      const { d, old } = await madeAbove(t, o);
      if (endsFirst) await ends(d, old);
      assert.equal(await device().watches(channel()), null);
      assert.ok(await d.watches(channel()));
      assert.equal(encoderLoad(), 3);
    });
  }

  test(`above the limit, everything of a film is made, and ${how}: its place goes to one start`, async (t) => {
    const { d, old } = await madeAbove(t);
    if (endsFirst) await ends(d, old);
    const got = await Promise.all([channel(), channel(), channel()].map((id) => d.watches(id, TILE)));
    assert.deepEqual(got.map(Boolean), [true, false, false]);
    assert.equal(await d.asks(title('trailer'), { preview: true }), null);
    assert.equal(encoderLoad(), 3);
  });

  for (const others of [0, 1]) {
    test(`there was room once everything of a film was made, and somebody else has it, with ${others} other film${others ? '' : 's'} here, and ${how}: the next one goes ahead, and nobody else's`, async (t) => {
      server(t, 1 + others);
      fakeConverter(() => ({ FAKE_PART_MS: 300 }));
      const [d, somebodyElse] = [device(), device()];
      if (others) await device().asks(title());
      const session = await d.plays(title('movie', { seconds: 8 }));
      assert.equal(await somebodyElse.asks(title()), null);
      await allMade(session);
      assert.ok(await somebodyElse.asks(title()));
      if (endsFirst) await ends(d, { sessionId: session.id });
      assert.equal(await device().asks(title()), null, 'a third one has no place');
      const next = await d.plays(title());
      assert.equal(encoderLoad(), 2 + others);
      // The one after that takes the place of this one: there are no more by it.
      if (endsFirst) await ends(d, { sessionId: next.id });
      assert.ok(await d.asks(title()));
      assert.equal(encoderLoad(), 2 + others);
      assert.equal(await device().asks(title()), null);
    });
  }

  test(`above the limit, everything of a film was made on another computer, and ${how}: it had no place here`, async (t) => {
    const pc = server(t, 1, { pc: true })!;
    fakeConverter();
    const d = device();
    const session = await d.plays(title('movie', { seconds: 8 }));
    twoMore(t);
    await makesAll(pc);
    await allMade(session);
    assert.deepEqual([at(session), session.job!.failed, encoderLoad()], ['pc', null, 2]);
    // (Else the next one would go there.)
    takesPlace(t, session.job!.entry);
    if (endsFirst) await ends(d, { sessionId: session.id });
    assert.equal(await d.asks(title()), null);
  });

  test(`above the limit, a film is copied to its end, and ${how}: that needed no place, so there is none for the next one`, async (t) => {
    server(t, 1);
    fakeConverter(() => ({ FAKE_SECONDS: 8 }));
    twoMore(t);
    const d = device();
    const session = await d.plays(title('movie', { seconds: 8 }), { deviceProfile: { videoCodecs: ['vc1'], containers: ['mp4'], audioCodecs: ['eac3'] } });
    assert.equal(session.method, 'remux');
    await until('its end', () => session.job!.exited);
    if (endsFirst) await ends(d, { sessionId: session.id });
    assert.equal(await d.asks(title()), null);
  });
}

for (const [seconds, keeps] of [[59, true], [61, false]] as const) {
  test(`above the limit, everything of a film is made: ${seconds} s after the end of its session the device ${keeps ? 'still has' : 'no longer has'} the place`, async (t) => {
    const { d, old } = await madeAbove(t);
    later(90);
    await ends(d, old);
    later(seconds);
    assert.equal(!!(await d.asks(title())), keeps);
  });
}

test('a film in Auto: its device keeps the place once its last quality is made, and somebody else has got what was free then', async (t) => {
  server(t, 1);
  fakeConverter(() => ({ FAKE_PART_MS: 300 }));
  const d = device();
  const session = await d.plays(title('movie', { seconds: 24 }), { adaptive: true });
  const other = takesPlace(t, softwareTarget(), undefined, { film: {} });
  const before = await changesQuality(d, session);
  await until('the quality before has left its place', () => !before.busy);
  assert.equal(encoderLoad(), 2);
  jobLoad.delete(other);
  await allMade(session);
  assert.ok(await device().asks(title()));
  assert.equal(await device().asks(title()), null);
  assert.ok(await d.asks(title()));
  assert.equal(encoderLoad(), 2);
});

test('above the limit, everything of a film is made, and it is still being played: a muted preview beside it doesn\'t get its place', async (t) => {
  const { d } = await madeAbove(t);
  assert.equal(await d.asks(title('trailer'), { preview: true }), null);
  assert.ok(await d.asks(title()));
});

test('above the limit, everything was made to the end of a film, and its viewer goes back to where parts are missing: it counts again, and has one place', async (t) => {
  const { d, session } = await madeAbove(t, { seconds: 80, startMs: 76_000 });
  assert.equal((await d.gets(session, 'seg0.ts')).statusCode, 200);
  assert.equal(encoderLoad(), 3);
  const got = await Promise.all([channel(), channel(), channel()].map((id) => d.watches(id, TILE)));
  assert.deepEqual(got.map(Boolean), [true, false, false]);
  assert.equal(encoderLoad(), 3);
});

/* ---------------------------------- above the limit, channels ---------------------------------- */

test('a device that was put on somebody else\'s quality of a channel, for the server is full, is refused its own until there is room', async (t) => {
  server(t, 1);
  fakeConverter();
  const [d, other, id] = [device(), device(), channel()];
  const theirs = (await other.watches(id))!;
  assert.equal(theirs.maxBitrate, 8000);
  for (const when of ['the first time', 'when it asks again']) {
    assert.equal((await d.watches(id, SMALLER_CHANNEL))!.maxBitrate, 8000, when);
    assert.equal(encoderLoad(), 1, when);
  }
  assert.equal(wasPlaying(d.ctx.deviceRowId, id), false);
  // Now it is the only one who watches that, so its place is free with the start.
  await ends(other, theirs);
  assert.equal((await d.watches(id, SMALLER_CHANNEL))!.maxBitrate, 4000);
  assert.equal(encoderLoad(), 1);
  assert.equal(wasPlaying(d.ctx.deviceRowId, id), true);
});

test('another quality of a channel that somebody else goes on watching, above the limit: not refused, there is one more then', async (t) => {
  server(t, 1);
  fakeConverter();
  const [d, id] = [device(), channel()];
  await d.watches(id);
  assert.equal((await device().watches(id))!.maxBitrate, 8000);
  twoMore(t);
  assert.equal(encoderLoad(), 3);
  assert.equal((await d.watches(id, SMALLER_CHANNEL))!.maxBitrate, 4000);
  assert.equal(encoderLoad(), 4);
});

// (A channel's session is there when it has a picture. Until then the device still has what it had before.)
for (const [what, o] of [['channels', {}], ['multiview tiles', TILE]] as const) {
  for (const [where, limit, others] of [['on a full server', 3, true], ['above the limit', 1, true], ['where the device has the only place', 1, false]] as const) {
    test(`several ${what} asked for at once ${where}: one takes the place of what the device has here`, async (t) => {
      server(t, limit);
      fakeConverter();
      const d = device();
      await d.watches(channel());
      if (others) twoMore(t);
      const before = encoderLoad();
      const got = await Promise.all([channel(), channel(), channel(), channel()].map((id) => d.watches(id, o)));
      assert.deepEqual(got.map(Boolean), [true, false, false, false]);
      assert.equal(encoderLoad(), before);
    });
  }
}

test('from two tiles to a channel, above the limit: each of the two places goes to one start', async (t) => {
  server(t, 2);
  fakeConverter();
  const d = device();
  for (const id of [channel(), channel()]) await d.watches(id, TILE);
  twoMore(t);
  assert.equal(encoderLoad(), 4);
  const got = await Promise.all([channel(), channel(), channel()].map((id) => d.watches(id)));
  assert.deepEqual(got.map(Boolean), [true, true, false]);
  assert.equal(encoderLoad(), 3, 'the last one took the place of the one before');
});

test('a channel that was kept warm takes the place too', async (t) => {
  server(t, 1);
  fakeConverter();
  const [d, warm] = [device(), channel()];
  for (const id of [warm, channel()]) await d.watches(id);
  assert.equal(encoderLoad(), 1, 'nobody watches the first one any more');
  const got = await Promise.all([warm, channel()].map((id) => d.watches(id, TILE)));
  assert.deepEqual(got.map(Boolean), [true, false]);
  assert.equal(encoderLoad(), 1);
});

for (const [what, first] of [
  ['the channel that somebody else watches', (d: Player, id: string) => d.watches(id)],
  ['a channel that is only copied', (d: Player) => d.watches(channel(), { reencode: undefined, forceHls: true })],
] as const) {
  test(`${what} needs no place, above the limit: what is asked for next takes the one of what the device has here`, async (t) => {
    server(t, 2);
    fakeConverter();
    const [d, id] = [device(), channel()];
    await d.watches(channel());
    await device().watches(id);
    twoMore(t);
    assert.equal(encoderLoad(), 4);
    const got = await Promise.all([first(d, id), d.watches(channel())]);
    assert.deepEqual(got.map(Boolean), [true, true]);
    assert.ok(encoderLoad() <= 4, 'no more than before');
  });
}

test('two devices ask for another channel at the same moment, above the limit: each takes its own place', async (t) => {
  server(t, 2);
  fakeConverter();
  const both = [device(), device()];
  for (const d of both) await d.watches(channel());
  twoMore(t);
  const got = await Promise.all(both.map((d) => d.watches(channel())));
  assert.deepEqual(got.map(Boolean), [true, true]);
  assert.equal(encoderLoad(), 4);
});

test('a film asked for while a channel is still starting, above the limit: it gets the place once the channel has it', async (t) => {
  server(t, 1);
  fakeConverter(() => ({ FAKE_PART_MS: 500 }));
  const d = device();
  await d.watches(channel());
  twoMore(t);
  const starting = d.watches(channel());
  await until('it is at work', () => encoderLoad() === 4);
  assert.equal(await d.asks(title()), null);
  assert.ok(await starting);
  assert.ok(await d.asks(title()));
  assert.equal(encoderLoad(), 3);
});

test('a channel that doesn\'t start gives the place back', async (t) => {
  server(t, 1);
  fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 0 } : {}));
  const d = device();
  const { sessionId } = (await d.watches(channel()))!;
  twoMore(t);
  await assert.rejects(playChannel(d.ctx, channel(), { reencode: 'always' }, '127.0.0.1'), { code: 'stream_failed' });
  assert.ok(getSession(sessionId), 'the old one is still there');
  assert.ok(await d.watches(channel()));
  assert.equal(encoderLoad(), 3);
});

test('a channel counts as playing like a film, while it is re-encoded for this device', async (t) => {
  server(t, 100);
  fakeConverter();
  const [d, id, copied] = [device(), channel(), channel()];
  const playing = (seconds = 0) => {
    const { now: clock } = filmTiming;
    filmTiming.now = () => clock() + seconds * 1000;
    const answer = [id, copied].map((it) => wasPlaying(d.ctx.deviceRowId, it));
    filmTiming.now = clock;
    return answer;
  };
  const { sessionId } = (await d.watches(id))!;
  assert.deepEqual(playing(61), [true, false], 'as long as it is there');
  assert.equal(wasPlaying(device().ctx.deviceRowId, id), false);
  stopSession(sessionId);
  assert.deepEqual([playing(59), playing(61)], [[true, false], [false, false]]);
  assert.equal((await d.watches(copied, { reencode: undefined, forceHls: true }))!.maxBitrate, undefined, 'not re-encoded');
  assert.deepEqual(playing(), [true, false]);
  stopAllSessions();
  assert.deepEqual(playing(), [true, false]);
});

for (const what of ['the TV connects again', 'the viewer skips'] as const) {
  test(`Play To, above the limit: ${what}, and the film goes on`, async (t) => {
    t.after(() => renderers._test.reset());
    server(t, 1);
    assert.equal(await playsOnTv(), 200);
    assert.equal(await tvFetches(), 200);
    const before = tv.address;
    if (what === 'the viewer skips') {
      assert.equal(await tellsTv('seek', { positionMs: 1000 }), 200);
      assert.notEqual(tv.address, before);
    }
    twoMore(t);
    assert.equal(await tvFetches(), 200);
  });
}

test('Play To, above the limit: a title that the TV hasn\'t had yet is refused', async (t) => {
  t.after(() => renderers._test.reset());
  server(t, 1);
  assert.equal(await playsOnTv({ queueItemIds: [real, title()] }), 200);
  assert.equal(await tvFetches(), 200);
  const before = tv.address;
  assert.equal(await tellsTv('next'), 200);
  assert.notEqual(tv.address, before);
  twoMore(t);
  assert.deepEqual([await tvFetches(), await tvFetches()], [503, 503], 'also when it asks once more');
});

/* ---------------------------------- a film that is already playing ---------------------------------- */

test('two starts at the same moment for the last place: one gets it', async (t) => {
  server(t, 1);
  fakeConverter();
  const got = await Promise.all([device().asks(title()), device().asks(title())]);
  assert.equal(got.filter(Boolean).length, 1);
  assert.equal(encoderLoad(), 1);
});

test('what a device plays next takes the place of what it had before', async (t) => {
  server(t, 1);
  fakeConverter();
  const d = device();
  for (const [next, o] of [[title(), {}], [title(), { adaptive: true }], [title(), {}], [title('track'), {}], [title('track'), {}], [title(), {}]] as const) {
    assert.ok(await d.asks(next, o));
    assert.equal(encoderLoad(), 1);
  }
});

/** A film on another computer, and this server full of somebody else's. */
async function fullServer(t: TestContext) {
  fakeConverter();
  server(t, 1, { pc: true });
  const [d, id] = [device(), title()];
  const session = await d.plays(id);
  await device().plays(title());
  assert.deepEqual([at(session), encoderLoad()], ['pc', 1]);
  assert.equal(await device().asks(title()), null, 'the server is full');
  return { d, id, session };
}
const SMALLER = { deviceProfile: { ...deviceProfile, maxBitrate: 3000 } };

for (const [how, before] of [
  ['the new session takes the place of the old one', () => {}],
  ['the player ends the old session first', (session: { id: string }, d: ReturnType<typeof device>) => d.send('DELETE', `playback/sessions/${session.id}`)],
] as const) {
  for (const [what, o] of [['start again', {}], ['another quality', SMALLER]] as const) {
    test(`${what} on a full server, ${how}: not refused, the server goes above its limit`, async (t) => {
      const { d, id, session } = await fullServer(t);
      // (Else the film would go there once more.)
      takesPlace(t, session.job!.entry);
      await before(session, d);
      const again = await d.asks(id, o);
      assert.ok(again);
      assert.deepEqual([at(getSession(again.sessionId)!), encoderLoad()], ['software', 2]);
    });
  }
}

test('given up a moment ago: its place isn\'t given to others, and it gets it back', async (t) => {
  // The machine that goes on with the film writes another header: it says where its run began.
  fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 4 } : {}));
  server(t, 1);
  const [d, somebodyElse, id] = [device(), device(), title()];
  const old = await d.plays(id, KEEPS_SOUND);
  Object.assign(old.job!, { chain: [CARD, { ...softwareTarget(), entryId: 'cpu' }], hw: 'nvenc' });
  for (const name of ['init.mp4', 'seg0.m4s', 'seg1.m4s', 'seg2.m4s', 'seg3.m4s']) assert.equal((await d.gets(old, name)).statusCode, 200, name);
  await until('no machine is left for it, and its player has yet to use up what it has', () => !filmsHere().size);
  assert.equal(old.job!.failed, null);
  assert.equal(encoderLoad(), 1);
  assert.equal(conversionsHere({ film: old.job!.opts.film }), 0, 'without this film');
  await d.send('POST', `playback/sessions/${old.id}/progress`, { positionMs: 15_500, state: 'paused' });
  assert.equal((await d.gets(old, 'seg4.m4s')).json().error, 'start_again');
  assert.equal(encoderLoad(), 1);
  assert.equal(await somebodyElse.asks(id, KEEPS_SOUND), null);
  assert.ok(await d.asks(id, { ...KEEPS_SOUND, startMs: 15_500 }));
  assert.equal(encoderLoad(), 1);
});

test('given up on another computer: it has no place here, and starts again also when the server is full', async (t) => {
  hurry();
  fakeConverter();
  const pc = server(t, 1, { alone: true })!;
  const [d, id] = [device(), title()];
  const session = await d.plays(id, KEEPS_SOUND);
  assert.equal(at(session), 'pc');
  pc.leaves();
  assert.equal((await d.gets(session, 'seg0.m4s')).json().error, 'start_again');
  assert.equal(encoderLoad(), 0);
  assert.ok(await device().asks(title()));
  assert.equal(await device().asks(title()), null, 'the server is full');
  assert.ok(await d.asks(id, KEEPS_SOUND));
  assert.equal(encoderLoad(), 2);
});

test('the same title on another device is refused', async (t) => {
  server(t, 1);
  fakeConverter();
  const id = title();
  assert.ok(await device().asks(id));
  assert.equal(await device().asks(id), null);
});

test('the muted preview of a trailer that is playing is refused', async (t) => {
  server(t, 1);
  fakeConverter();
  const [d, id] = [device(), title('trailer')];
  assert.ok(await d.asks(id));
  assert.equal(await d.asks(id, { preview: true }), null);
});

test('from the original file to 720p on a full server: refused', async (t) => {
  server(t, 1);
  fakeConverter();
  const [d, id] = [device(), title()];
  const original = await d.asks(id, { deviceProfile: { videoCodecs: ['vc1'], containers: ['mkv'], audioCodecs: ['eac3'] } });
  assert.equal(original!.method, 'direct');
  assert.ok(await device().asks(title()));
  assert.equal(await d.asks(id, SMALLER), null);
});

for (const [seconds, goesOn] of [[59, true], [61, false]] as const) {
  test(`a film that was playing ${seconds} s ago is ${goesOn ? 'the same one still' : 'a new one'}`, async (t) => {
    const { d, id, session } = await fullServer(t);
    stopSession(session.id);
    takesPlace(t, session.job!.entry);
    const { now: clock } = filmTiming;
    filmTiming.now = () => clock() + seconds * 1000;
    assert.equal(!!(await d.asks(id)), goesOn);
  });
}

test('what counts as playing: this title on this device, and only as a converted film', async (t) => {
  server(t, 100);
  fakeConverter();
  const [d, film, song, trailer] = [device(), title(), title('track'), title('trailer')];
  const { deviceRowId } = d.ctx;
  const playing = () => [film, song, trailer].map((id) => wasPlaying(deviceRowId, id));
  await d.plays(film);
  await d.plays(trailer, { preview: true });
  assert.deepEqual(playing(), [true, false, false], 'its muted preview is nobody\'s film');
  assert.equal(wasPlaying(device().ctx.deviceRowId, film), false);
  await d.plays(song);
  assert.deepEqual(playing(), [true, false, false], 'until a moment ago');
  await d.plays(trailer);
  assert.deepEqual(playing(), [true, false, true]);
  stopAllSessions();
  assert.deepEqual(playing(), [false, false, true], 'the last one of the device');
});

test('of what has ended only the last thousand devices are remembered', (t) => {
  server(t, 100);
  const { ctx } = device();
  const id = title();
  const film = filmJob();
  const playsOn = (n: number) => {
    stopSession(registerSession({
      ctx: { ...ctx, deviceRowId: `limit-row-${n}` }, itemId: id, channelId: null, mediaId: null, method: 'transcode', job: film, title: 'Film', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: null,
    }).id);
  };
  for (let n = 0; n < 1000; n++) playsOn(n);
  for (const n of [0, 1000]) playsOn(n);
  assert.deepEqual([0, 1, 2, 1000].map((n) => wasPlaying(`limit-row-${n}`, id)), [true, false, true, true]);
});
