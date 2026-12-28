// Who converts a film is asked once for each start, and the answer holds for all of it: its form, the size it begins with and its first
// command. Films are started as players do it. This server converts with a fake converter (film-fake.ts), the computers that help it are made
// up (computers.ts): they take a film and make nothing of it.
import { after, afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DeviceProfile, HwMethodResult, PlaybackInfo, PlaybackPrepareResult, PlaybackRequest, ServerSettings, TranscodeTarget } from '@mediamax/shared';
import type { TranscodeJob, TranscodeOptions } from '../src/services/transcoder.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { db } = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { authenticate, createUser, issueToken } = await import('../src/services/auth.ts');
const { avoid, forgetCards, setAside } = await import('../src/services/cardsAside.ts');
const { jobLoad, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { playChannel, stopAllLive } = await import('../src/services/livetv/livetv.ts');
const { lastChoices } = await import('../src/services/placing.ts');
const { encoderLoad, getSession, stopAllSessions, stopSession, transcodeCodecFor, warmSlots, warmTuning } = await import('../src/services/playback.ts');
const { chooseMachine } = await import('../src/services/transcoder.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const { workerName } = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { FULL_HD, card, helper, processor, takesPlace, thisServer } = await import('./computers.ts');
const { REMOVE, fakeConverter, lacking, until } = await import('./film-fake.ts');
const { filmJob, hurry, player } = await import('./film-jobs.ts');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-share-jobs-'));
const user = await createUser({ username: 'share', password: 'pw-123456', isAdmin: true });
setJellyfinEnabled(true, user);
warmTuning.minIntervalMs = 0;

/* ---------------------------------- what is played ---------------------------------- */

const now = new Date().toISOString();
db.insert('libraries', { id: 'share-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let titles = 0;
/** What no player here takes as it is: a film, unless `type` says otherwise. `media`: what else is known of its file. */
function title(type: 'movie' | 'track' | 'trailer' = 'movie', media: Record<string, unknown> = {}): string {
  const id = `share-${++titles}`;
  const file = path.join(root, `${id} Nobody's Business.mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('items', {
    id, library_id: 'share-lib', type: type === 'trailer' ? 'video' : type, title: 'Nobody\'s Business', sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now,
    ...(type === 'trailer' ? { parent_id: title(), extra: '{"extraType":"trailer"}' } : {}),
  });
  const { size, mtimeMs } = fs.statSync(file);
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: 7_200_000, size, mtime: Math.floor(mtimeMs), probed_at: now, container: 'mkv', bitrate: 8000, hdr: 0, video_range: 'null', subs: '[]',
    ...(type === 'track' ? {} : { width: 1920, height: 1080, video_codec: 'vc1' }),
    audio: JSON.stringify([{ index: 1, codec: 'eac3', language: 'eng', title: null, channels: 6, default: true, formatLabel: 'E-AC-3' }]), ...media,
  });
  return id;
}
/** Two films that no other computer can be given: one from an address, and one with a text subtitle that is drawn into its picture. */
const ONLY_HERE: [string, () => string, Partial<PlaybackRequest>][] = [
  ['a film from an address', () => title('movie', { path: null, remote_url: 'http://127.0.0.1:9/film.mkv' }), {}],
  ['text subtitles drawn in', () => title('movie', { subs: JSON.stringify([{ index: 2, codec: 'subrip', language: 'eng', title: null, default: false, forced: false, external: false }]) }), { subtitleStreamIndex: 2, burnSubtitles: true }],
];

const channels = http.createServer((_req, res) => void res.end());
await new Promise<void>((done) => channels.listen(0, '127.0.0.1', done));
db.insert('live_sources', { id: 'share-tv', name: 'TV', type: 'm3u', url: 'http://127.0.0.1:9/list.m3u', enabled: 1, proxy_streams: 1, created_at: now });
function channel(): string {
  const id = `share-channel-${++titles}`;
  db.insert('channels', { id, source_id: 'share-tv', remote_id: id, name: id, stream_url: `http://127.0.0.1:${(channels.address() as AddressInfo).port}/${id}.ts`, epg_channel_id: id });
  return id;
}

/* ---------------------------------- who plays it ---------------------------------- */

const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
  channels.close();
  channels.closeAllConnections();
  fs.rmSync(root, REMOVE);
});
afterEach(() => {
  stopAllLive();
  stopAllSessions();
  warmSlots.clear();
});

const deviceProfile = { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] };
const TAKES_HEVC = { deviceProfile: { ...deviceProfile, videoCodecs: ['h264', 'hevc'] } };
let devices = 0;
function device() {
  const { token } = issueToken(user.id, { deviceId: `share-${++devices}`, deviceName: 'Player', platform: 'web' });
  const ctx = authenticate(token)!;
  const send = (method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url: `/api/v1/${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  /** Asks for a title. Its session, or null: the server is busy. */
  const asks = async (id: string, o: Partial<PlaybackRequest> = {}) => {
    const r = await send('POST', `playback/${id}`, { startMs: 0, deviceProfile, ...o });
    if (r.statusCode === 503 && r.json().error === 'transcoder_busy') return null;
    assert.equal(r.statusCode, 200, r.body);
    return getSession((r.json() as PlaybackInfo).sessionId)!;
  };
  return {
    asks,
    plays: async (id: string, o?: Partial<PlaybackRequest>) => (await asks(id, o))!,
    prepares: async (id: string): Promise<PlaybackPrepareResult> => (await send('POST', `playback/${id}/prepare`, { startMs: 0, deviceProfile })).json(),
    /** A channel that is re-encoded. */
    watches: (id: string) => playChannel(ctx, id, { reencode: 'always' }, '127.0.0.1'),
    /** One file of what it plays: how the server answers. */
    gets: async (session: { id: string }, file: string) => (await send('GET', `stream/hls/${session.id}/${file}`)).statusCode,
    asksAsJellyfin: async (id: string) => (await app.inject({
      method: 'POST', url: `/jellyfin/Items/${toGuid('item', id)}/PlaybackInfo`, headers: { 'x-emby-token': token },
      payload: { DeviceProfile: { DirectPlayProfiles: [], TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] } },
    })).json(),
  };
}
/** Which computer converts it, and with what. */
const where = ({ job }: { job: TranscodeJob | null }) => {
  const { workerId, hw } = job!.entry;
  return `${workerId ? workerName(workerId) : 'here'} ${hw}`;
};
type Session = Awaited<ReturnType<ReturnType<typeof device>['asks']>>;
/** The same, or null: it was refused. */
const goesTo = (session: Session) => session && where(session);
/** The player of a film in Auto goes on to a quality that it hasn't had yet. */
function changesQuality({ abr }: NonNullable<Session>) {
  const held = abr!.heldRenditions();
  const next = abr!.ladder.find((r) => !held.includes(r.id))!.id;
  void abr!.segment(next, 0).catch(() => {});
  assert.equal(abr!.activeId, next);
}

/* ---------------------------------- who converts ---------------------------------- */

type Transcoding = ServerSettings['transcoding'];
const HEVC: Partial<Transcoding> = { allowHevcEncoding: true, preferredCodecs: ['hevc', 'h264'] };
const CPU = { hwAccel: 'none', deviceKey: 'cpu' } as const;
const list = (balancing: Transcoding['balancing'], ...targets: Partial<TranscodeTarget>[]): Partial<Transcoding> =>
  ({ mode: 'advanced', balancing, softwareFallback: true, targets: targets.map((x) => ({ enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:1', ...x }) as TranscodeTarget) });

/** How a film gets to the computer that helps: by the rule in Basic mode and with Automatic, or by a list, where this server comes first. */
const WAYS = ['Basic', 'Automatic', 'a list'] as const;
/** This server has a processor, so many times as fast as a film plays, and converts one film at a time. Another computer helps it, with the device `its`. */
function twoComputers(t: TestContext, way: typeof WAYS[number], its: HwMethodResult = processor({ fullHd: 5 }), fullHd = 2.5) {
  const pc = helper(t, 'PC', [its], { use: 'auto' });
  const targets = [{ id: 'here', ...CPU }, { id: 'pc', workerId: pc.id, hwAccel: its.hwAccel, deviceKey: its.deviceKey! }];
  thisServer(t, [processor({ fullHd })], { maxConcurrent: 1, segmentSeconds: 4, ...(way === 'Basic' ? {} : list(way === 'Automatic' ? 'automatic' : 'priority', ...targets)) });
  /** From now on somebody's film is converted there as well. */
  const hasAnother = () => takesPlace(t, { ...pc.entries()[0], ...(way === 'Basic' ? {} : { entryId: 'pc' }) });
  return { ...pc, hasAnother };
}
/** Films of others come to this server, as they do when their computer is lost, or they were here before. */
const filmsHere = (t: TestContext, n: number) => {
  for (let i = 0; i < n; i++) takesPlace(t, softwareTarget());
};
const NVENC = { skip: lacking('h264_nvenc', 'hevc_nvenc') };

/* ---------------------------------- one answer ---------------------------------- */

for (const adaptive of [false, true]) {
  test(`Basic: a film goes to the card of a computer that helps, and its form and first command are that machine's${adaptive ? ', in Auto' : ''}`, async (t) => {
    const fake = fakeConverter();
    thisServer(t, [processor({ fullHd: 2.5 })], HEVC);
    // (The second one has the same card, so a film in HEVC could go on there.)
    const pc = helper(t, 'PC', [card({ fullHd: 10 })], { use: 'auto' });
    helper(t, 'Twin', [card({ fullHd: 5 })], { use: 'auto' });
    const session = await device().plays(title(), { ...TAKES_HEVC, adaptive });
    const { opts, info, segmentExt } = session.job!;
    assert.deepEqual([where(session), opts.form, segmentExt, info!.videoCodec], ['PC nvenc', { codec: 'hevc', segmentType: 'fmp4' }, 'm4s', 'hevc_nvenc']);
    assert.deepEqual([pc.runs.map(({ args }) => args.includes('hevc_nvenc')), fake.begun], [[true], 0]);
  });
}

test('HEVC is wished, and a computer gets the film that nobody else could go on for in HEVC: one form and one machine, H.264', NVENC, async (t) => {
  thisServer(t, [card({ fullHd: 10 }), processor({ fullHd: 2.5 })], { ...HEVC, hwAccel: 'nvenc' });
  const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto', ffmpeg: 'ffmpeg version 7.1' });
  const session = await device().plays(title(), TAKES_HEVC);
  const { opts, info } = session.job!;
  assert.equal(opts.videoCodec, 'hevc', 'this server\'s card could');
  assert.deepEqual([where(session), opts.form, info!.videoCodec], ['PC nvenc', { codec: 'h264', segmentType: 'mpegts' }, 'h264_nvenc']);
  assert.deepEqual(pc.runs.map(({ args }) => args.includes('h264_nvenc')), [true]);
});

test('a list without other computers, its first card for H.264 alone, and HEVC is wished: when that card fails the film goes on at the second one, in H.264', NVENC, async (t) => {
  fakeConverter(() => ({ FAKE_FAIL_AT: jobLoad.view().entry('first') ? 0 : '' }));
  thisServer(t, [card(), card({ key: 'pci:2', gpuIndex: 1 }), processor()], { ...HEVC, segmentSeconds: 4, ...list('priority', { id: 'first', conditions: { codecs: ['h264'] } }, { id: 'second', deviceKey: 'pci:2' }) });
  const d = device();
  const session = await d.plays(title(), TAKES_HEVC);
  const { opts, entry } = session.job!;
  assert.deepEqual([opts.videoCodec, opts.form, entry.entryId], ['hevc', { codec: 'h264', segmentType: 'mpegts' }, 'first']);
  assert.equal(await d.gets(session, 'seg0.ts'), 200);
  assert.deepEqual([session.job!.entry.entryId, session.job!.info!.videoCodec], ['second', 'h264_nvenc']);
});

test('two starts at the same moment never take the same last place', async (t) => {
  for (const way of WAYS) {
    fakeConverter();
    // (With a second film that computer would be too slow.)
    twoComputers(t, way, processor({ fullHd: 1.6 }));
    const got = await Promise.all([device(), device()].map((d) => d.plays(title())));
    assert.deepEqual(got.map(where).sort(), ['PC none', 'here none'], way);
    assert.equal(await device().asks(title()), null, `${way}: a third one`);
    stopAllSessions();
  }
});

test('a computer that does one film comfortably keeps its viewer for the next episode', async (t) => {
  for (const way of ['Basic', 'Automatic'] as const) {
    fakeConverter();
    twoComputers(t, way, processor({ fullHd: 1.6 }));
    const d = device();
    assert.deepEqual([where(await d.plays(title())), where(await d.plays(title()))], ['PC none', 'PC none'], way);
    assert.equal(where(await device().plays(title())), 'here none', `${way}: another viewer`);
    stopAllSessions();
  }
});

for (const balancing of ['priority', 'least-busy', 'proportional', 'automatic'] as const) {
  for (const softwareFallback of [true, false]) {
    test(`a computer that takes one film goes on with its viewer: what a start replaces isn't in its way (${balancing}, CPU fallback ${softwareFallback ? 'on' : 'off'})`, async (t) => {
      fakeConverter();
      const pc = helper(t, 'PC', [processor({ fullHd: 5 })]);
      thisServer(t, [processor({ fullHd: 2.5 })], { maxConcurrent: 1, segmentSeconds: 4, ...list(balancing, { id: 'pc', workerId: pc.id, maxJobs: 1, ...CPU }), softwareFallback });
      for (const others of [0, 1]) {
        filmsHere(t, others);
        const same = title();
        for (const [what, first, next] of [['the next title', title(), title()], ['the same title again', same, same]]) {
          const d = device();
          const got = [goesTo(await d.asks(first)), goesTo(await d.asks(next))];
          assert.deepEqual(got, ['PC none', 'PC none'], `${what}, ${others} here`);
          assert.equal(goesTo(await device().asks(title())), softwareFallback && !others ? 'here none' : null, `another viewer, ${others} here`);
          stopAllSessions();
        }
      }
    });
  }
}

test('NVIDIA\'s limit counts the film that a start replaces: its place is free only when its converter has ended', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 100 })]);
  thisServer(t, [processor()], { segmentSeconds: 4, ...list('priority', { id: 'pc', workerId: pc.id, maxJobs: 12 }) });
  const d = device();
  assert.equal(where(await d.plays(title())), 'PC nvenc');
  for (let n = 0; n < 11; n++) takesPlace(t, { ...pc.entries()[0], entryId: 'pc' });
  assert.equal(where(await d.plays(title())), 'here none');
});

test('an entry of this server with a limit of its own counts the film that a start replaces, as ever', NVENC, async (t) => {
  fakeConverter();
  thisServer(t, [card({ fullHd: 10 }), processor()], { maxConcurrent: 5, segmentSeconds: 4, ...list('priority', { id: 'card', maxJobs: 1 }) });
  const d = device();
  assert.deepEqual([where(await d.plays(title())), where(await d.plays(title()))], ['here nvenc', 'here none']);
});

test('a film is prepared at no computer that takes one and has it: what the viewer is playing goes on there until Play', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [processor({ fullHd: 5 })]);
  thisServer(t, [processor()], { segmentSeconds: 4, ...list('priority', { id: 'pc', workerId: pc.id, maxJobs: 1, ...CPU }), softwareFallback: false });
  const [d, next] = [device(), title()];
  await d.plays(title());
  assert.equal((await d.prepares(next)).reason, 'busy');
  assert.equal(pc.runs.length, 1);
  assert.equal(where(await d.plays(next)), 'PC none');
});

/* ---------------------------------- the limit ---------------------------------- */

for (const way of WAYS) {
  test(`${way}: this server is at its limit, and a computer has room: a film goes there, also one that is prepared`, async (t) => {
    fakeConverter();
    // (So fast that a film stays here as long as there is room.)
    twoComputers(t, way, card({ fullHd: 10 }), 50);
    assert.equal(where(await device().plays(title())), 'here none');
    stopAllSessions();
    filmsHere(t, 1);
    assert.equal(where(await device().plays(title())), 'PC nvenc');
    const [d, id] = [device(), title()];
    assert.equal((await d.prepares(id)).warm, 'job');
    const { job } = warmSlots.entries()[0].job.spawned;
    assert.equal(where({ job }), 'PC nvenc');
    assert.equal((await d.plays(id)).job, job, 'Play takes it over');
    assert.equal(encoderLoad(), 1);
  });

  test(`${way}: this server is at its limit, and nobody else can take a film either: it is refused`, async (t) => {
    twoComputers(t, way, processor({ fullHd: 1.2 })).hasAnother();
    filmsHere(t, 1);
    const d = device();
    assert.equal(await d.asks(title()), null);
    const { MediaSources, ErrorCode } = await d.asksAsJellyfin(title());
    assert.deepEqual([MediaSources, ErrorCode], [[], 'RateLimitExceeded']);
    const { warm, reason } = await d.prepares(title());
    assert.deepEqual([warm, reason], ['decision', 'busy']);
  });

  test(`${way}: this server is at its limit: what no other computer converts is refused, whatever room that has`, async (t) => {
    fakeConverter();
    twoComputers(t, way);
    // (A muted preview counts here wherever it is made.)
    const cases: typeof ONLY_HERE = [...ONLY_HERE, ['a song', () => title('track'), {}], ['a muted preview', () => title('trailer'), { preview: true }]];
    for (const [what, id, o] of cases) {
      assert.ok(await device().asks(id(), o), `${what}, with room`);
      stopAllSessions();
    }
    filmsHere(t, 1);
    for (const [what, id, o] of cases) assert.equal(await device().asks(id(), o), null, what);
  });

  test(`${way}: this server is at its limit with what the viewer leaves for the next film: that has its place here, and doesn't have to go elsewhere`, async (t) => {
    fakeConverter();
    twoComputers(t, way, card({ fullHd: 10 }), 50);
    for (const [what, type] of [['a film', 'movie'], ['a song', 'track']] as const) {
      const d = device();
      await d.plays(title(type));
      assert.equal(encoderLoad(), 1);
      assert.equal(where(await d.plays(title())), 'here none', `after ${what}`);
      stopAllSessions();
    }
  });

  test(`${way}: this server is at its limit, and nobody knows how long a film is: ${way === 'a list' ? 'the list gives it to a computer that has room' : 'it is refused, for the rule gives such a one to nobody else'}`, async (t) => {
    twoComputers(t, way);
    filmsHere(t, 1);
    const session = await device().asks(title('movie', { duration_ms: null }));
    assert.equal(session && where(session), way === 'a list' ? 'PC none' : null);
  });

  test(`${way}: this server is above its limit: whoever has a place here goes to a computer that has room, and else goes on here`, async (t) => {
    fakeConverter();
    const pc = twoComputers(t, way);
    const [another, same] = [title(), title()];
    const short = () => title('movie', { duration_ms: 8000 });
    for (const [what, first, next, endsFirst, made] of [
      ['the next episode', title(), another, false], ['the next episode, and the player has ended this one', title(), another, true], ['the same film again', same, same, false],
      ['the next episode, and all of this one is made', short(), another, false, true], ['the next episode, all of this one is made and the player has ended it', short(), another, true, true],
    ] as const) {
      pc.is({ paused: true });
      const d = device();
      const session = await d.plays(first);
      assert.equal(where(session), 'here none');
      const others = [1, 2].map(() => takesPlace(t, softwareTarget()));
      assert.equal(encoderLoad(), 3);
      if (made) await until('its last part', () => !session.job!.busy);
      if (endsFirst) stopSession(session.id);
      const got = await d.asks(next);
      assert.equal(goesTo(got), 'here none', `${what}, while that takes no films`);
      assert.equal(encoderLoad(), 3);
      pc.is({});
      if (endsFirst) stopSession(got!.id);
      assert.equal(goesTo(await d.asks(next)), 'PC none', what);
      assert.equal(encoderLoad(), 2);
      stopAllSessions();
      others.forEach((id) => jobLoad.delete(id));
    }
  });

  for (const [what, happens] of [['its converter fails', 'fails'], ['it is lost', 'leaves']] as const) {
    test(`${way}: a film went to another computer since this server is at its limit, and ${what}: it goes on here, without a start again`, async (t) => {
      hurry();
      fakeConverter();
      const pc = twoComputers(t, way);
      filmsHere(t, 1);
      const d = device();
      const session = await d.plays(title());
      assert.equal(where(session), 'PC none');
      pc[happens]('Conversion failed!');
      assert.equal(await d.gets(session, 'seg0.ts'), 200);
      assert.deepEqual([where(session), encoderLoad()], ['here none', 2]);
    });
  }
}

/** This server converts one film at a time, on the card that is in its list. */
const oneOnTheCard = (t: TestContext) => {
  fakeConverter();
  thisServer(t, [card({ fullHd: 10 }), processor()], { maxConcurrent: 1, segmentSeconds: 4, ...list('priority', { id: 'card' }) });
};

test('limit 1, a card in the list: another channel on the same device stays on the card', NVENC, async (t) => {
  oneOnTheCard(t);
  const d = device();
  await d.watches(channel());
  assert.deepEqual(jobLoad.counts(), { card: 1 });
  await d.watches(channel());
  assert.deepEqual(jobLoad.counts(), { card: 2 }, 'the first one is kept warm for a while');
});

test('limit 1, a card in the list: another quality in Auto stays on the card', NVENC, async (t) => {
  oneOnTheCard(t);
  const d = device();
  const session = await d.plays(title(), { adaptive: true });
  assert.equal(where(session), 'here nvenc');
  const other = session.abr!.ladder.find((r) => r.id !== session.abr!.activeId)!.id;
  assert.equal(await d.gets(session, `r${other}_seg0.ts`), 200);
  assert.deepEqual([session.abr!.activeId, where(session)], [other, 'here nvenc']);
});

test('limit 1, a card in the list: the next episode stays on the card', NVENC, async (t) => {
  oneOnTheCard(t);
  const d = device();
  for (const which of ['the first', 'the next']) assert.equal(where(await d.plays(title())), 'here nvenc', which);
  assert.equal(await device().asks(title()), null, 'the server is at its limit');
});

for (const way of WAYS) {
  test(`${way}: this server is at its limit, so a film in Auto went to another computer: its further qualities go there as well, and here only when that takes none; it is never refused`, async (t) => {
    fakeConverter();
    // (So fast that a film stays here as long as there is room.)
    const pc = twoComputers(t, way, card({ fullHd: 10 }), 50);
    filmsHere(t, 1);
    const session = await device().plays(title(), { adaptive: true });
    assert.deepEqual([where(session), encoderLoad()], ['PC nvenc', 1]);
    changesQuality(session);
    assert.deepEqual([where(session), encoderLoad()], ['PC nvenc', 1]);
    pc.is({ paused: true });
    changesQuality(session);
    assert.deepEqual([where(session), encoderLoad()], ['here none', 2]);
    // It has its place here now.
    pc.is({});
    changesQuality(session);
    assert.deepEqual([where(session), encoderLoad()], ['here none', 2]);
  });
}

test('above its limit this server keeps a film in Auto at another quality, also on a card that takes one film, where the quality before has to end first', NVENC, async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [processor({ fullHd: 5 })]);
  thisServer(t, [card({ fullHd: 10 }), processor()], { maxConcurrent: 1, segmentSeconds: 4, ...list('priority', { id: 'card', maxJobs: 1 }, { id: 'pc', workerId: pc.id, ...CPU }) });
  const session = await device().plays(title(), { adaptive: true });
  assert.equal(where(session), 'here nvenc');
  filmsHere(t, 1);
  changesQuality(session);
  assert.deepEqual([where(session), encoderLoad()], ['here nvenc', 2]);
});

/* ---------------------------------- this server's processor as the last one ---------------------------------- */

for (const balancing of ['automatic', 'priority'] as const) {
  test(`CPU fallback off and only another computer in the list (${balancing}): what that can't take this server converts, but not what it has no room for`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [processor({ fullHd: 5 })]);
    thisServer(t, [processor()], { maxConcurrent: 1, ...list(balancing, { id: 'pc', workerId: pc.id, maxJobs: 1, ...CPU }), softwareFallback: false });
    const goes = async (id: string, o?: Partial<PlaybackRequest>) => {
      const session = await device().asks(id, o);
      return session && where(session);
    };
    for (const [what, id, o] of ONLY_HERE) {
      assert.equal(await goes(id(), o), 'here none', what);
      stopAllSessions();
    }
    assert.equal(await goes(title()), 'PC none');
    assert.equal(await goes(title()), null, 'it has its one film');
    assert.equal((await device().prepares(title())).reason, 'busy');
    assert.equal(encoderLoad(), 0);
    stopAllSessions();
    pc.leaves();
    assert.equal(await goes(title()), 'here none', 'it is off');
    // This server has a film now.
    assert.equal(await goes(title()), null, 'it is off, and this server is at its limit');
    for (const [what, id, o] of ONLY_HERE) assert.equal(await goes(id(), o), null, `${what}, and this server is at its limit`);
  });
}

test('Automatic, CPU fallback off: a film that was playing goes to the only computer in the list, though that is too slow for one more', async (t) => {
  const pc = helper(t, 'PC', [processor({ fullHd: 1.6 })]);
  thisServer(t, [processor()], { ...list('automatic', { id: 'pc', workerId: pc.id, ...CPU }), softwareFallback: false });
  const [d, id] = [device(), title()];
  await d.plays(id);
  takesPlace(t, pc.entries()[0]);
  assert.equal(await d.asks(title()), null, 'another film');
  assert.equal(where(await d.plays(id)), 'PC none');
  const session = await d.plays(id, { adaptive: true });
  changesQuality(session);
  assert.equal(where(session), 'PC none', 'another quality of it');
});

test('above its limit this server gives a film that goes on here to whichever of its devices has most to spare', NVENC, async (t) => {
  fakeConverter();
  thisServer(t, [card({ fullHd: 1.2 }), processor({ fullHd: 2.5 })], { hwAccel: 'nvenc', maxConcurrent: 1 });
  helper(t, 'PC', [processor({ fullHd: 5 })], { use: 'auto', guest: { paused: true } });
  const [d, id] = [device(), title()];
  assert.equal(where(await d.plays(id)), 'here none');
  // (On the card, where it leaves the processor alone.)
  takesPlace(t, { ...softwareTarget(), entryId: 'basic', hw: 'nvenc', physicalKey: 'local:pci:1' });
  assert.equal(where(await d.plays(id)), 'here none');
});

/* ---------------------------------- what is said ---------------------------------- */

test('Basic: a card isn\'t called broken when its film goes to the processor for another reason', NVENC, async (t) => {
  fakeConverter();
  helper(t, 'PC', [processor({ fullHd: 0.1 })], { use: 'auto' });
  const said = async (its: HwMethodResult) => {
    thisServer(t, [its, processor({ fullHd: 2.5 })], { hwAccel: 'nvenc', maxConcurrent: 100 });
    const session = await device().plays(title());
    assert.equal(where(session), 'here none');
    stopSession(session.id);
    return [session.job!.info!.hwFallback, recentLogLines(5000).filter((l) => /Hardware transcoding \(nvenc\) unavailable/.test(l)).length];
  };
  assert.deepEqual(await said(card({ fullHd: 1.2 })), [null, 0], 'the processor does it comfortably');
  // As many films as NVIDIA allows.
  const others = Array.from({ length: 12 }, () => takesPlace(t, { ...softwareTarget(), entryId: 'basic', hw: 'nvenc', physicalKey: 'local:pci:1', limitKey: 'local:nvenc' }));
  assert.deepEqual(await said(card({ fullHd: 100 })), [null, 0], 'it has no free place');
  others.forEach((id) => jobLoad.delete(id));
  const broken = card({ fullHd: 10 });
  assert.deepEqual(await said({ ...broken, works: false, encode: { ...broken.encode, h264: { ...broken.encode.h264, works: false } } }), ['nvenc: h264_nvenc failed the hardware test, used software', 1]);
});

test('each choice is in the log once, with who gets the film and why; what is kept of the last ones names no title', async (t) => {
  fakeConverter();
  const lines = (id: string) => recentLogLines(5000).filter((l) => l.includes(`Conversion ${id}`) && l.includes(': goes to ')).map((l) => l.slice(l.indexOf(': goes to ') + 2));
  twoComputers(t, 'Automatic', processor({ fullHd: 1.6 }));
  const [d, other] = [device(), device()];
  const film = (await d.plays(title())).job!;
  assert.deepEqual(lines(film.id), ['goes to PC · CPU (a processor, 4 threads), 1.60 to spare (comfortable)']);
  assert.deepEqual(lines((await other.plays(title())).job!.id), ['goes to CPU (a processor, 4 threads), 2.50 to spare (comfortable)']);
  const { id, to, toSpare, why } = lastChoices().at(-2)!;
  assert.deepEqual([id, to, toSpare, why], [film.id, 'PC · CPU (a processor, 4 threads)', 1.6, 'comfortable']);
  // By a list nobody asks what each has to spare.
  stopAllSessions();
  twoComputers(t, 'a list');
  const inAuto = await d.plays(title(), { adaptive: true });
  assert.deepEqual(lines(inAuto.abr!.o.sessionId), ['goes to CPU (a processor, 4 threads) (by the settings)'], 'one line for its choice, not one more for its first quality');
  assert.equal(lastChoices().at(-1)!.toSpare, null);
  void inAuto.abr!.segment(inAuto.abr!.ladder.find((r) => r.id !== inAuto.abr!.activeId)!.id, 0).catch(() => {});
  assert.deepEqual(lines(inAuto.job!.id), ['goes to CPU (a processor, 4 threads) (by the settings)'], 'a further quality is a choice of its own');
  const before = lastChoices().at(-1)!.id;
  await d.watches(channel());
  assert.notEqual(lastChoices().at(-1)!.id, before, 'so is a channel');
  assert.doesNotMatch(JSON.stringify(lastChoices()), /Business|share-\d|film\.mkv/);
});

test('the log says when nobody who has room takes a film, and why it goes ahead all the same', async (t) => {
  fakeConverter();
  const goes = async (d: ReturnType<typeof device>, id: string) => [goesTo(await d.asks(id)), lastChoices().at(-1)!.why];
  for (const way of WAYS) {
    twoComputers(t, way).is({ paused: true });
    const [d, id] = [device(), title()];
    await d.plays(id);
    const others = [1, 2].map(() => takesPlace(t, softwareTarget()));
    assert.deepEqual(await goes(d, id), ['here none', 'above the limit, it was playing'], way);
    assert.deepEqual(await goes(d, title()), ['here none', 'above the limit, it has a place here'], way);
    stopAllSessions();
    others.forEach((film) => jobLoad.delete(film));
  }
  for (const balancing of ['priority', 'automatic'] as const) {
    const pc = helper(t, 'PC', [processor({ fullHd: 5 })]);
    thisServer(t, [processor()], { maxConcurrent: 5, ...list(balancing, { id: 'pc', workerId: pc.id, maxJobs: 1, ...CPU }), softwareFallback: false });
    const [d, id] = [device(), title()];
    await d.plays(id);
    const another = takesPlace(t, { ...pc.entries()[0], entryId: 'pc' });
    assert.deepEqual(await goes(d, id), balancing === 'priority' ? ['PC none', 'on a full entry, it was playing'] : ['here none', 'nobody else takes it, it was playing'], balancing);
    stopAllSessions();
    jobLoad.delete(another);
    pc.leaves();
    assert.deepEqual(await goes(device(), title()), ['here none', 'nobody else takes it'], balancing);
    stopAllSessions();
  }
});

/* ---------------------------------- the plan ---------------------------------- */

test('the codec is planned for the devices that the film can go to, in what those would make of it', (t) => {
  t.after(() => forgetCards(''));
  const planned = (film = FULL_HD, videoCodecs = ['h264', 'hevc'], headerPerPart?: boolean) => transcodeCodecFor({ videoCodecs } as DeviceProfile, film, headerPerPart);
  const [a, b] = ['A', 'B'].map((name) => helper(t, name, [card({ makes: ['hevc', 'av1'] }), processor()], { use: 'auto' }));
  for (const way of WAYS) {
    const settings = { ...HEVC, allowAv1Encoding: true, preferredCodecs: ['av1', 'hevc', 'h264'] as Transcoding['preferredCodecs'] };
    thisServer(t, [processor()], { ...settings, ...(way === 'Basic' ? {} : list(way === 'Automatic' ? 'automatic' : 'priority', { id: 'a', workerId: a.id }, { id: 'b', workerId: b.id })) });
    assert.equal(planned(), 'hevc', way);
    assert.equal(planned({ ...FULL_HD, input: 'http://127.0.0.1:9/film.mkv' }), 'h264', `${way}: a film that no other computer can be given`);
    // Each of the two could go on for the other. Whether that takes films just now doesn't matter, but one has to take this one.
    for (const [what, changes, back] of [
      ['paused', (w: typeof a) => w.is({ paused: true }), (w: typeof a) => w.is({})],
      ['on battery', (w: typeof a) => w.is({ battery: true }), (w: typeof a) => w.is({})],
      ['too little free memory', (w: typeof a) => w.is({ freeMemory: 1e8 }), (w: typeof a) => w.is({})],
      ['set aside', (w: typeof a) => setAside({ ...w.entries()[0], key: w.entries()[0].physicalKey, hwAccel: 'nvenc', deviceKey: 'pci:1', name: 'Card', driverVersion: null, why: 'failed', film: null, reportRanAt: null, computer: w.id }), () => forgetCards('')],
    ] as [string, (w: typeof a) => unknown, (w: typeof a) => unknown][]) {
      changes(a);
      assert.equal(planned(), 'hevc', `${way}: one is ${what}`);
      changes(b);
      assert.equal(planned(), 'h264', `${way}: both are ${what}`);
      back(a);
      back(b);
    }
    // One that is never to help can't go on either, nor can one that is away. Then only a player that takes a header with each part gets AV1.
    for (const [what, changes, back] of [['never', () => setUse(b.id, 'never'), () => setUse(b.id, 'auto')], ['away', b.leaves, b.comes]] as const) {
      changes();
      assert.deepEqual([planned(), planned(FULL_HD, ['h264', 'av1']), planned(FULL_HD, ['h264', 'av1'], true)], ['h264', 'h264', 'av1'], `${way}: the other one is ${what}`);
      back();
    }
  }
});

test('a list without other computers plans the codec by all its cards, as ever: also by one that this film can\'t go to', { skip: lacking('h264_nvenc', 'hevc_nvenc', 'av1_nvenc') }, (t) => {
  t.after(() => forgetCards(''));
  const no = { works: false, error: 'no', fps: null };
  const film: TranscodeOptions = { ...FULL_HD, videoRange: { bitDepth: 10 } as TranscodeOptions['videoRange'] };
  const planned = (first: Partial<TranscodeTarget> = {}, its: Partial<HwMethodResult> = {}) => {
    thisServer(t, [card({ makes: ['av1'], ...its } as Parameters<typeof card>[0]), card({ key: 'pci:2', gpuIndex: 1 }), processor()], {
      allowHevcEncoding: true, allowAv1Encoding: true, preferredCodecs: ['av1', 'hevc', 'h264'], ...list('priority', { id: 'first', ...first }, { id: 'second', deviceKey: 'pci:2' }),
    });
    return transcodeCodecFor({ videoCodecs: ['h264', 'hevc', 'av1'] } as DeviceProfile, film);
  };
  assert.equal(planned(), 'av1');
  assert.equal(planned({ conditions: { range: 'hdr' } }), 'av1', 'it is there for other films');
  assert.equal(planned({ softwareDecode: false }, { tenBit: no }), 'av1', 'it can\'t read this one');
  avoid(film.input, 'local:pci:1', 'failed');
  assert.equal(planned(), 'av1', 'this one has just failed there');
});

test('the list that a start has got stays as it is, whatever its job makes of its own', NVENC, async (t) => {
  const pc = helper(t, 'PC', [card({ fullHd: 10 }), processor({ fullHd: 5 })]);
  thisServer(t, [processor()], list('priority', { id: 'pc', workerId: pc.id }));
  const film = { ...FULL_HD, film: player() };
  const { chain } = chooseMachine('kept', film)!;
  const kinds = chain.map((e) => [e.entryId, e.hw]);
  const job = filmJob({ ...film, chain });
  job.start(0);
  for (let n = 0; job.entry.hw !== 'none' && n < 5; n++) pc.fails('Conversion failed!');
  assert.equal(where({ job }), 'PC none', 'its processor goes on, which the list didn\'t have');
  assert.deepEqual(chain.map((e) => [e.entryId, e.hw]), kinds);
});

for (const way of ['Basic', 'a list'] as const) {
  test(`${way}: a computer comes or goes: the next start is planned anew, not by the plan of a moment ago`, async (t) => {
    fakeConverter();
    const [a, b] = ['A', 'B'].map((name) => helper(t, name, [card({ fullHd: 10 })], { use: 'auto' }));
    thisServer(t, [processor()], { ...HEVC, ...(way === 'Basic' ? {} : list('priority', { id: 'a', workerId: a.id }, { id: 'b', workerId: b.id })) });
    const [d, id] = [device(), title()];
    const wished = async () => (await d.plays(id, TAKES_HEVC)).job!.opts.videoCodec;
    assert.equal(await wished(), 'hevc', 'the other one could go on in it');
    b.leaves();
    assert.equal(await wished(), 'h264');
    b.comes();
    assert.equal(await wished(), 'hevc');
    // Nobody is left who takes films.
    a.is({ paused: true });
    b.is({ battery: true });
    assert.equal(await wished(), 'h264');
  });
}

/* ---------------------------------- a prepared film ---------------------------------- */

test('a film isn\'t prepared when there is no free slot, or too soon after the last one: then nobody is asked who would convert it', async (t) => {
  t.after(() => void (warmTuning.minIntervalMs = 0));
  fakeConverter();
  const pc = helper(t, 'PC', [processor()], { guest: { paused: true } });
  thisServer(t, [processor()], { maxConcurrent: 100, ...list('priority', { id: 'pc', workerId: pc.id, ...CPU }) });
  /** Each choice says that this computer is left out. */
  const asked = () => recentLogLines(5000).filter((l) => l.includes('Transcoding entries skipped')).length;
  const before = asked();
  const [d, other] = [device(), device()];
  assert.equal((await d.prepares(title())).warm, 'job');
  assert.equal(asked(), before + 1);
  warmTuning.minIntervalMs = 60_000;
  assert.deepEqual([(await d.prepares(title())).reason, asked()], ['capacity', before + 1], 'too soon');
  assert.equal((await other.prepares(title())).warm, 'job');
  assert.deepEqual([(await device().prepares(title())).reason, asked()], ['capacity', before + 2], 'both slots are taken');
});

test('this server gets a film of its own between a prepared start and Play: one that another computer makes is taken over, one that was made here begins anew at that computer', async (t) => {
  fakeConverter();
  const pc = twoComputers(t, 'Basic');
  for (const [paused, first] of [[false, 'PC none'], [true, 'here none']] as const) {
    pc.is({ paused });
    const [d, id] = [device(), title()];
    await d.prepares(id);
    const { job } = warmSlots.entries()[0].job.spawned;
    assert.equal(where({ job }), first);
    pc.is({});
    const other = takesPlace(t, softwareTarget());
    const session = await d.plays(id);
    assert.deepEqual([where(session), session.job === job, job.killed], ['PC none', !paused, paused]);
    stopAllSessions();
    jobLoad.delete(other);
  }
});
