// Who converts a film is asked once for each start, and the answer holds for all of it: its form, the size it begins with and its first
// command. One that is playing asks anew when it has to go on elsewhere, and after a skip. Films are started as players do it. This server
// converts with a fake converter (film-fake.ts), the computers that help it are made up (computers.ts): they take a film and make nothing of it.
import { after, afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DeviceProfile, HwMethodResult, PlaybackInfo, PlaybackPrepareResult, PlaybackRequest, ServerSettings, TranscodeTarget } from '@mediamax/shared';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { TranscodeJob, TranscodeOptions } from '../src/services/transcoder.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { db } = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { authenticate, createUser, issueToken } = await import('../src/services/auth.ts');
const { avoid, avoidedIn, forgetCards, setAside } = await import('../src/services/cardsAside.ts');
const { jobLoad, softwareTarget, worksOn } = await import('../src/services/gpuSelect.ts');
const { filmShows, filmSpeed, forgetFigures } = await import('../src/services/deviceSpeed.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { playChannel, stopAllLive } = await import('../src/services/livetv/livetv.ts');
const { lastChoices } = await import('../src/services/placing.ts');
const { encoderLoad, getSession, listSessions, stopAllSessions, stopSession, transcodeCodecFor, warmSlots, warmTuning } = await import('../src/services/playback.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { chooseMachine, filmWork, getDetectReport } = await import('../src/services/transcoder.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const { onWorkerMessage, workerName } = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { FULL_HD, card, entriesOf, helper, processor, takesPlace, thisServer } = await import('./computers.ts');
const { fakeConverter, lacking, removeAll, until } = await import('./film-fake.ts');
const { filmJob, hurry, listOf, pass, player, refused, still } = await import('./film-jobs.ts');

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
  await removeAll(root);
});
afterEach(() => {
  stopAllLive();
  stopAllSessions();
  warmSlots.clear();
});

const deviceProfile = { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] };
const TAKES_HEVC = { deviceProfile: { ...deviceProfile, videoCodecs: ['h264', 'hevc'] } };
let devices = 0;
function device(platform: 'web' | 'ios' = 'web') {
  const { token } = issueToken(user.id, { deviceId: `share-${++devices}`, deviceName: 'Player', platform });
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
    /** It reports that it plays there, or is paused: how the server answers. */
    isAt: async (session: { id: string }, positionMs: number, state: 'playing' | 'paused' = 'playing') => (await send('POST', `playback/sessions/${session.id}/progress`, { positionMs, state })).statusCode,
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
/** The player of a film in Auto goes on to a quality that it hasn't had yet, from this part on. */
function changesQuality({ abr }: NonNullable<Session>, part = 0) {
  const held = abr!.heldRenditions();
  const next = abr!.ladder.find((r) => !held.includes(r.id))!.id;
  void abr!.segment(next, part).catch(() => {});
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

const FORMS = { hevc: { codec: 'hevc', segmentType: 'fmp4' }, h264: { codec: 'h264', segmentType: 'mpegts' } } as const;
/** This server's card does a film at 10 times. That of another computer, of another make, does it at 13.5 times by its test, and films have shown this in H.264. */
function twoCards(t: TestContext, way: typeof WAYS[number], { shown, twin, ...more }: { shown?: number; twin?: boolean } & Partial<Transcoding> = {}) {
  const its = card({ hw: 'qsv', fullHd: 13.5 });
  const pc = helper(t, 'PC', [its], { use: 'auto' });
  // (Slower, but it has the same encoder of the same FFmpeg, so a film in HEVC could go on there.)
  const other = twin ? helper(t, 'Twin', [card({ hw: 'qsv', fullHd: 2 })], { use: 'auto' }) : null;
  const targets = [{ id: 'pc', workerId: pc.id, hwAccel: 'qsv' as const }, { id: 'here' }, ...(other ? [{ id: 'twin', workerId: other.id, hwAccel: 'qsv' as const }] : [])];
  thisServer(t, [card({ fullHd: 10 }), processor({ fullHd: 1 })], {
    ...HEVC, segmentSeconds: 4, ...(way === 'Basic' ? { hwAccel: 'nvenc' } : { ...list(way === 'Automatic' ? 'automatic' : 'priority', ...targets), ...HEVC }), ...more,
  });
  const [at] = pc.entries();
  if (shown) filmShows(at, filmWork(FULL_HD, at), shown, 'a film in H.264');
  return { ...pc, at: { ...at, ...(way === 'Basic' ? {} : { entryId: 'pc' }) } };
}
for (const way of ['Basic', 'Automatic'] as const) {
  test(`${way}: HEVC is wished, and a computer that nobody could go on for in HEVC has shown too little in H.264: the film begins at this server's card, in HEVC, whatever that computer's figure for HEVC says`, NVENC, async (t) => {
    // (12 is more than this server has, but not so much that it gives the film away.)
    for (const shown of [12, 3, 0.6]) {
      fakeConverter();
      const pc = twoCards(t, way, { shown });
      const session = await device().plays(title(), TAKES_HEVC);
      assert.deepEqual([where(session), session.job!.opts.form, pc.runs.length], ['here nvenc', FORMS.hevc, 0], `${shown}`);
      assert.deepEqual([lastChoices().at(-1)!.toSpare, lastChoices().at(-1)!.why], [10, 'comfortable'], `${shown}`);
      stopAllSessions();
      pc.isRemoved();
    }
  });

  test(`${way}: the same, and another computer that is there has the same encoder: the film can go on there, so the first one gets it in HEVC`, NVENC, async (t) => {
    twoCards(t, way, { shown: 0.6, twin: true });
    const session = await device().plays(title(), TAKES_HEVC);
    assert.deepEqual([where(session), session.job!.opts.form, session.job!.info!.videoCodec], ['PC qsv', FORMS.hevc, 'hevc_qsv']);
  });

  test(`${way}: this server is at its limit, and a computer that nobody could go on for in HEVC is too slow in H.264: the film is refused, as for a player that takes H.264 alone, and one that was playing goes on here`, NVENC, async (t) => {
    fakeConverter();
    twoCards(t, way, { shown: 0.6, maxConcurrent: 1 });
    const [d, id] = [device(), title()];
    stopSession((await d.plays(id, TAKES_HEVC)).id);
    filmsHere(t, 1);
    for (const player of [{}, TAKES_HEVC]) assert.equal(await device().asks(title(), player), null);
    const session = await d.plays(id, TAKES_HEVC);
    assert.deepEqual([where(session), session.job!.opts.form, lastChoices().at(-1)!.why], ['here nvenc', FORMS.hevc, 'above the limit, it was playing']);
  });
}

for (const way of ['Basic', 'Automatic'] as const) {
  test(`${way}: HEVC is wished, and what kept films from this server's processor goes with this very start, for it is a week old: the film begins where its form was settled, and the next one here`, NVENC, async (t) => {
    fakeConverter();
    // (Of two computers with the same card a film in HEVC can go from one to the other.)
    const pcs = ['PC', 'Twin'].map((name) => helper(t, name, [card({ fullHd: 1.2 })], { use: 'auto' }));
    const targets = [{ id: 'here', ...CPU }, ...pcs.map(({ id }) => ({ id, workerId: id }))];
    thisServer(t, [processor({ fullHd: 9 })], { segmentSeconds: 4, ...(way === 'Basic' ? {} : list('automatic', ...targets)), ...HEVC });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 8 * 86_400_000 });
    filmShows(softwareTarget(), filmWork(FULL_HD, softwareTarget()), 0.6, 'a film of last week');
    t.mock.timers.reset();
    t.after(() => forgetFigures('local:'));
    const plays = async () => {
      const session = await device().plays(title(), TAKES_HEVC);
      return [where(session), session.job!.opts.form, session.job!.info!.videoCodec];
    };
    assert.deepEqual(await plays(), ['PC nvenc', FORMS.hevc, 'hevc_nvenc']);
    assert.deepEqual(await plays(), ['here none', FORMS.h264, 'libx264']);
  });
}

for (const way of ['Basic', 'Automatic'] as const) {
  test(`${way}: the same with another computer's processor, which would have been the next one to try: the film begins where its form was settled, and the next one there`, NVENC, async (t) => {
    fakeConverter();
    const pcs = ['PC', 'Twin'].map((name) => helper(t, name, [card({ fullHd: 1.2 })], { use: 'auto' }));
    const shed = helper(t, 'Shed', [processor({ fullHd: 9 })], { use: 'auto' });
    const targets = [{ id: 'here', ...CPU }, ...pcs.map(({ id }) => ({ id, workerId: id })), { id: 'shed', workerId: shed.id, ...CPU }];
    thisServer(t, [processor({ fullHd: 1 })], { segmentSeconds: 4, ...(way === 'Basic' ? {} : list('automatic', ...targets)), ...HEVC });
    const [at] = shed.entries();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 8 * 86_400_000 });
    filmShows(at, filmWork(FULL_HD, at), 1.1, 'a film of last week');
    t.mock.timers.reset();
    const plays = async () => {
      const session = await device().plays(title(), TAKES_HEVC);
      return [where(session), session.job!.opts.form, session.job!.info!.videoCodec];
    };
    assert.deepEqual(await plays(), ['PC nvenc', FORMS.hevc, 'hevc_nvenc']);
    assert.deepEqual(await plays(), ['Shed none', FORMS.h264, 'libx264']);
  });
}

for (const twin of [false, true]) {
  test(`a list, HEVC is wished, and its first computer has no room for one more film in H.264, but would have for one in HEVC: ${twin ? 'another one has the same encoder, so it gets the film' : 'nobody could go on for it, so the film begins at the next entry'}`, NVENC, async (t) => {
    fakeConverter();
    const { at } = twoCards(t, 'a list', { shown: 1.5, twin });
    takesPlace(t, at);
    const session = await device().plays(title(), TAKES_HEVC);
    assert.deepEqual([where(session), session.job!.opts.form], [twin ? 'PC qsv' : 'here nvenc', FORMS.hevc]);
    // The others stand behind it, in the order of the list.
    assert.deepEqual(session.job!.opts.chain!.map(({ entryId }) => entryId).slice(0, 2), twin ? ['pc', 'here'] : ['here', 'pc']);
  });
}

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

for (const other of [true, false]) {
  test(`Automatic, this server's card takes one film: its viewer asks again before that has ended, and stays on the card${other ? ', though another computer has room' : ''}; nobody else gets that place`, NVENC, async (t) => {
    fakeConverter();
    const pc = other ? helper(t, 'PC', [processor({ fullHd: 1.2 })]) : null;
    thisServer(t, [card({ fullHd: 10 }), processor()], {
      maxConcurrent: 4, segmentSeconds: 4, ...list('automatic', { id: 'card', maxJobs: 1 }, ...(pc ? [{ id: 'pc', workerId: pc.id, ...CPU }] : [])), softwareFallback: false,
    });
    const same = title();
    for (const [what, first, next] of [['the same title', same, same], ['the next title', title(), title()]]) {
      const d = device();
      const { id } = await d.plays(first);
      assert.equal(goesTo(await d.asks(next)), 'here nvenc', what);
      assert.equal(getSession(id), undefined, 'it was replaced');
      assert.equal(goesTo(await device().asks(title())), pc ? 'PC none' : null, `another viewer, after ${what}`);
      stopAllSessions();
    }
  });
}

test('Automatic: NVIDIA\'s limit counts the film that a start replaces on this server\'s card too', NVENC, async (t) => {
  fakeConverter();
  thisServer(t, [card({ fullHd: 100 }), processor()], { maxConcurrent: 20, segmentSeconds: 4, ...list('automatic', { id: 'card', maxJobs: 12 }) });
  const d = device();
  assert.equal(where(await d.plays(title())), 'here nvenc');
  const [at] = entriesOf(getDetectReport(false)!);
  for (let n = 0; n < 11; n++) takesPlace(t, { ...at, entryId: 'card' });
  assert.equal(where(await d.plays(title())), 'here none');
});

test('by a list an entry of this server with a limit of its own counts the film that a start replaces, as ever', NVENC, async (t) => {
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

test('a list: this server is at its limit, so a film in Auto went to another computer: its further qualities go there as well, and here only when that takes none; it is never refused', async (t) => {
  fakeConverter();
  const pc = twoComputers(t, 'a list', card({ fullHd: 10 }), 50);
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

for (const balancing of ['automatic', 'priority'] as const) {
  for (const maxJobs of [undefined, 1]) {
    test(`CPU fallback off, and only another computer in the list, which is full (${balancing}${maxJobs ? ', it takes one film' : ''}): whoever has a place here goes on here with the next film, and the one over there keeps what it has`, async (t) => {
      fakeConverter();
      const pc = helper(t, 'PC', [processor({ fullHd: 1.6 })]);
      thisServer(t, [processor({ fullHd: 5 })], { ...HEVC, maxConcurrent: 4, segmentSeconds: 4, ...list(balancing, { id: 'pc', workerId: pc.id, maxJobs, ...CPU }), softwareFallback: false });
      /** What this server converts for a viewer: a film while that computer is away, or what only this server can convert. */
      const hasPlaceHere: [string, (d: ReturnType<typeof device>) => Promise<unknown>][] = [
        ['a film from when that computer was away', async (d) => {
          pc.leaves();
          assert.equal(where(await d.plays(title())), 'here none');
          pc.comes();
        }],
        ...ONLY_HERE.map(([what, id, o]): (typeof hasPlaceHere)[number] => [what, async (d) => assert.equal(where(await d.plays(id(), o)), 'here none')]),
      ];
      for (const [what, begins] of hasPlaceHere) {
        const [a, b] = [device(), device()];
        await begins(a);
        assert.equal(where(await b.plays(title())), 'PC none', what);
        assert.equal(await device().asks(title()), null, `${what}: a new viewer`);
        for (const player of [{}, TAKES_HEVC]) {
          const next = (await a.asks(title(), player))!;
          assert.deepEqual([goesTo(next), next.job!.opts.form, lastChoices().at(-1)!.why], ['here none', FORMS.h264, 'nobody else takes it, it has a place here'], `the next film after ${what}`);
        }
        assert.equal(worksOn(pc.entries()[0].physicalKey).length, 1, what);
        // A computer that has room gets it, as it gets any other film.
        stopAllSessions();
        await begins(a);
        assert.equal(goesTo(await a.asks(title())), 'PC none', `${what}, and that computer has room`);
        stopAllSessions();
      }
    });
  }
}

test('the same with HEVC, which two other computers would make: the film that begins here is in H.264, and could go on there in that', async (t) => {
  fakeConverter();
  const pcs = ['PC', 'Twin'].map((name) => helper(t, name, [card({ fullHd: 10 })]));
  thisServer(t, [processor({ fullHd: 5 })], { ...HEVC, segmentSeconds: 4, ...list('priority', ...pcs.map(({ id }) => ({ id, workerId: id, maxJobs: 1 }))), softwareFallback: false });
  const a = device();
  for (const pc of pcs) pc.leaves();
  await a.plays(title());
  for (const pc of pcs) pc.comes();
  assert.deepEqual((await device().plays(title(), TAKES_HEVC)).job!.opts.form, FORMS.hevc);
  assert.equal(goesTo(await device().asks(title(), TAKES_HEVC)), 'Twin nvenc');
  const { opts } = (await a.plays(title(), TAKES_HEVC)).job!;
  assert.deepEqual([opts.form, opts.chain!.map(({ workerId, codec }) => [workerId && workerName(workerId), codec])], [FORMS.h264, [[null, 'h264'], ['PC', 'h264'], ['Twin', 'h264']]]);
});

for (const balancing of ['automatic', 'priority'] as const) {
  test(`CPU fallback off, and the only computer in the list is full (${balancing}): a viewer asks once more for the film that is playing there, and it goes on there`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [processor({ fullHd: 1.6 })]);
    thisServer(t, [processor({ fullHd: 5 })], { maxConcurrent: 4, segmentSeconds: 4, ...list(balancing, { id: 'pc', workerId: pc.id, ...CPU }), softwareFallback: false });
    const [d, id] = [device(), title()];
    assert.equal(where(await d.plays(id)), 'PC none');
    takesPlace(t, { ...pc.entries()[0], entryId: 'pc' });
    assert.equal(where(await d.plays(id)), 'PC none');
  });
}

test('Automatic, CPU fallback off: neither a helper nor this server does one more film well enough, and the helper has clearly more to spare: it gets it, also from somebody who has a place here', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [processor({ fullHd: 1.8 })]);
  thisServer(t, [processor({ fullHd: 1.2 })], { maxConcurrent: 4, segmentSeconds: 4, ...list('automatic', { id: 'pc', workerId: pc.id, ...CPU }, { id: 'here', ...CPU }), softwareFallback: false });
  for (let n = 0; n < 2; n++) takesPlace(t, { ...entriesOf(getDetectReport(false)!)[0], entryId: 'here' });
  takesPlace(t, { ...pc.entries()[0], entryId: 'pc' });
  const a = device();
  await a.watches(channel());
  assert.equal(encoderLoad(), 3);
  assert.equal(goesTo(await a.asks(title())), 'PC none');
});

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

/* ---------------------------------- a film that is playing goes on elsewhere ---------------------------------- */

/** How films go by what everybody has to spare: in Basic mode, and with Automatic and every device in the list. */
const BY_RULE = ['Basic', 'Automatic'] as const;
type Helper = ReturnType<typeof helper>;
/** This server has these devices, and these computers help it. (In a list without *Automatic* they come first.) */
function house(t: TestContext, way: typeof WAYS[number], methods: HwMethodResult[], helpers: Helper[], more: Partial<Transcoding> = {}) {
  const here = methods.map(({ hwAccel, deviceKey }, i) => ({ id: `here-${i}`, hwAccel, deviceKey: deviceKey! }));
  const theirs = helpers.flatMap((pc) => pc.entries().map(({ entryId: id, hw, physicalKey }) => ({ id, workerId: pc.id, hwAccel: hw, deviceKey: physicalKey.slice(`worker:${pc.id}:`.length) })));
  thisServer(t, methods, { maxConcurrent: 10, segmentSeconds: 4, ...(way === 'Basic' ? { hwAccel: here.find((x) => x.hwAccel !== 'none')?.hwAccel ?? 'none' } : way === 'Automatic' ? list('automatic', ...here, ...theirs) : list('priority', ...theirs, ...here)), ...more });
}
/** Somebody changes the settings. */
const settingsNow = (transcoding: Partial<Transcoding>) => updateSettings({ transcoding: { ...getSettings().transcoding, ...transcoding } });
/** Films of others have their place at a device from now on. Answers what ends them. */
const othersAt = (t: TestContext, at: ResolvedTarget, n: number) => {
  const ids = Array.from({ length: n }, () => takesPlace(t, at));
  return () => ids.forEach((id) => jobLoad.delete(id));
};
/** One stream header for the whole film, for its sound stays as it is. */
const ONE_HEADER = { deviceProfile: { ...deviceProfile, audioCodecs: ['aac', 'eac3'] } };
type Playing = NonNullable<Session>;

let skipped = 0;
/** The viewer skips to where nothing is made yet. (Some time after the last skip: what follows within half a second waits.) Answers where the film goes on. */
function skips(session: Playing): string {
  pass(1000);
  void session.job!.waitForSegment(100 * (1 + (skipped++ % 16))).catch(() => {});
  return where(session);
}
/** Each run at these computers fails at once, with these words. */
function failsAlways(t: TestContext, words: string, ...computers: Helper[]) {
  const failed = new Map(computers.map((pc) => [pc, 0]));
  const timer = setInterval(() => {
    for (const [pc, n] of failed) {
      if (pc.runs.length === n) continue;
      failed.set(pc, pc.runs.length);
      pc.fails(words);
    }
  }, 10);
  t.after(() => clearInterval(timer));
}
/** A file of this run arrives: one of its parts, its header or its list. */
async function arrives({ args }: Helper['runs'][number], file: number | 'init.mp4' | 'ff.m3u8', payload: Buffer | string) {
  const address = typeof file === 'number' ? args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(file)) : args.at(-1)!.replace('ff.m3u8', file);
  const { pathname, search } = new URL(address);
  const r = await app.inject({ method: 'PUT', url: pathname + search, headers: { 'content-type': 'application/octet-stream' }, payload });
  assert.equal(r.statusCode, 200, r.body);
}
/** What the latest run at this computer has made arrives, one after the other: these parts, or its header. */
async function sends({ runs }: Helper, ...files: (number | 'init.mp4')[]) {
  for (const file of files) {
    await arrives(runs.at(-1)!, file, Buffer.alloc(200, `${file} from run ${runs.length}`));
    pass(500);
  }
}
/** The lines about where this conversion goes: each choice, and each move. */
const choicesOf = ({ job }: Playing) => recentLogLines(5000).filter((l) => l.includes(`Conversion ${job!.id}: goes to `)).map((l) => l.slice(l.indexOf(': goes to ') + 10));
const CPU_NAME = 'CPU (a processor, 4 threads)';
const CARD_NAME = 'NVIDIA GeForce RTX 3060';
const OPENS = 'Error while opening encoder';
/** These computers, each with a processor that is so many times as fast as a film plays. */
const processors = (t: TestContext, speeds: Record<string, number>) => Object.entries(speeds).map(([name, fullHd]) => helper(t, name, [processor({ fullHd })], { use: 'auto' }));

for (const way of BY_RULE) {
  test(`${way}: the computer that converts a film is lost: it goes to whoever has most to spare now, not to what was second when it began`, async (t) => {
    fakeConverter();
    const [a, b, c] = processors(t, { A: 9, B: 7, C: 5 });
    house(t, way, [processor({ fullHd: 2.5 })], [a, b, c]);
    const session = await device().plays(title());
    assert.equal(where(session), 'A none');
    othersAt(t, b.entries()[0], 1);
    a.leaves();
    assert.equal(where(session), 'C none');
    assert.deepEqual(choicesOf(session), [`A · ${CPU_NAME}, 9.00 to spare (comfortable)`, `C · ${CPU_NAME}, 5.00 to spare (comfortable, in the place of A · ${CPU_NAME})`]);
  });

  for (const [what, begins] of [['is paused', (pc: Helper) => pc.is({ paused: true })], ['is short of memory', (pc: Helper) => pc.is({ freeMemory: 0.4e9 })]] as const) {
    test(`${way}: a film has to move, and the computer that was second when it began ${what} by now: it doesn't go there`, async (t) => {
      fakeConverter();
      const [a, b] = processors(t, { A: 9, B: 7 });
      house(t, way, [processor({ fullHd: 2.5 })], [a, b]);
      const session = await device().plays(title());
      begins(b);
      a.leaves();
      assert.equal(where(session), 'here none');
    });
  }
}

for (const moves of [false, true]) {
  test(`a film ${moves ? 'has to move, and goes on' : 'begins'} at a computer whose films have shown too little: it is the last one of its kind there, so what they have shown goes only a week after it`, async (t) => {
    fakeConverter();
    const measured = Date.parse(processor({ fullHd: 1 }).speed!.fullHd!.at);
    t.mock.timers.enable({ apis: ['Date'], now: measured });
    const [a, b] = processors(t, { A: 9, B: 2 });
    house(t, 'Basic', [processor({ fullHd: 0.5 })], [a, b]);
    a.leaves();
    const [its] = b.entries();
    /** A film on this day, which is over soon. Answers its job. */
    const plays = async (day: number) => {
      t.mock.timers.setTime(measured + day * 86_400_000);
      if (moves && day === 6) a.comes();
      const session = await device().plays(title());
      if (moves && day === 6) assert.equal(where(session), 'A none');
      a.leaves();
      assert.equal(where(session), 'B none', `day ${day}`);
      stopAllSessions();
      return session.job!;
    };
    const work = filmWork((await plays(0)).opts, its);
    filmShows(its, work, 1.2, '/films/slow.mkv');
    const seen: unknown[] = [];
    for (const day of [6, 12.9, 20]) {
      await plays(day);
      seen.push([b.toMeasure.length, filmSpeed(its, work)]);
    }
    assert.deepEqual(seen, [[0, 1.2], [0, 1.2], [1, 2]]);
  });
}

for (const [way, another] of [['Automatic', false], ['Basic', true], ['Basic', false]] as const) {
  test(`${way}: a computer is lost${way === 'Automatic' ? '' : another ? ', and another one is there' : ', the only one that helps'}: its three films are placed one after the other, by what everybody has to spare`, NVENC, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
    house(t, way, [card({ fullHd: 3.5 }), processor({ fullHd: 2.5 })], [pc, ...(another ? processors(t, { Weak: 0.5 }) : [])]);
    const sessions: Playing[] = [];
    for (let n = 0; n < 3; n++) sessions.push(await device().plays(title()));
    assert.deepEqual(sessions.map(where), ['PC nvenc', 'PC nvenc', 'PC nvenc']);
    pc.leaves();
    assert.deepEqual(sessions.map(where), ['here nvenc', 'here nvenc', 'here none']);
    if (way !== 'Basic' || another) return;
    const later = await device().plays(title());
    assert.equal(where(later), 'here nvenc', 'a new film goes to the card, as without other computers');
    for (const { id } of sessions.slice(0, 2)) stopSession(id);
    assert.equal(skips(sessions[2]), 'here nvenc', 'it had to leave a card, so it goes back to one that does it comfortably');
  });
}

for (const way of BY_RULE) {
  test(`${way}: a film began when this server's card was all there was, and that fails: it goes on at a computer that has come since`, NVENC, async (t) => {
    fakeConverter((_run, args) => ({ FAKE_FAIL_AT: args.includes('h264_nvenc') ? 10 : '', FAKE_PART_MS: 50, FAKE_MESSAGE: OPENS }));
    const [pc] = processors(t, { PC: 5 });
    house(t, way, [card({ fullHd: 10 }), ...(way === 'Basic' ? [processor({ fullHd: 2.5 })] : [])], [pc], { softwareFallback: false });
    pc.leaves();
    const session = await device().plays(title());
    assert.equal(where(session), 'here nvenc');
    pc.comes();
    await until('the film to leave the card', () => session.job!.entry.hw === 'none' || !!session.job!.failed);
    assert.deepEqual([where(session), session.job!.failed, pc.runs.length], ['PC none', null, 1]);
  });
}

test('a film began when this server\'s card was all there was, and that is set aside by now: the film leaves it as soon as it fails there, before anything else is tried on the card', NVENC, async (t) => {
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 10, FAKE_PART_MS: 50, FAKE_MESSAGE: OPENS }));
  const [pc] = processors(t, { PC: 5 });
  house(t, 'Automatic', [card({ fullHd: 10 })], [pc], { softwareFallback: false });
  pc.leaves();
  const session = await device().plays(title());
  pc.comes();
  setAside({ key: 'local:pci:1', hwAccel: 'nvenc', deviceKey: 'pci:1', name: 'Card', driverVersion: null, why: 'failed', film: null, reportRanAt: null, computer: null });
  await until('the film to leave the card', () => session.job!.entry.hw === 'none' || !!session.job!.failed);
  assert.deepEqual([where(session), fake.begun], ['PC none', 1]);
});

for (const way of BY_RULE) {
  test(`${way}: a film fails at the same place on every machine: each has its turn, the last one three times, and then it can't be converted`, async (t) => {
    hurry();
    const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: 'A damaged place' }));
    const [a, b] = processors(t, { A: 9, B: 7 });
    house(t, way, [processor({ fullHd: 2.5 })], [a, b]);
    failsAlways(t, 'A damaged place', a, b);
    const { job } = await device().plays(title());
    await refused(job!, 0, 410, 'conversion_failed');
    assert.deepEqual([a.runs.length, b.runs.length, fake.begun], [1, 1, 3]);
  });

  test(`${way}: a film has failed at a computer and has got on here since: when it fails here too, that one gets it again`, async (t) => {
    fakeConverter(() => ({ FAKE_FAIL_AT: 2, FAKE_MESSAGE: 'A damaged place' }));
    const [pc] = processors(t, { PC: 5 });
    house(t, way, [processor({ fullHd: 2.5 })], [pc]);
    const session = await device().plays(title());
    pc.fails('A hiccup');
    assert.equal(where(session), 'here none');
    await until('its second run there', () => pc.runs.length === 2 || !!session.job!.failed);
    const { args } = pc.runs.at(-1)!;
    assert.deepEqual([where(session), args[args.indexOf('-start_number') + 1]], ['PC none', '2']);
  });
}

test('two computers are there and lose one run after the other all the same: the film doesn\'t go to and fro between them', async (t) => {
  fakeConverter();
  const [a, b] = processors(t, { A: 9, B: 7 });
  house(t, 'Automatic', [], [a, b], { softwareFallback: false });
  const session = await device().plays(title());
  // (Each time another program with the same key takes the line, which has none of its runs.)
  for (const [pc, name] of [[a, 'A none'], [b, 'B none']] as const) {
    for (let n = 1; n <= 3; n++) {
      assert.deepEqual([where(session), pc.runs.length], [name, n]);
      pc.comes();
    }
  }
  assert.equal(where(session), 'here none');
});

test('the same card stands in the list twice: a film that fails there doesn\'t get it again by the other entry', NVENC, async (t) => {
  fakeConverter((_run, args) => ({ FAKE_FAIL_AT: args.includes('h264_nvenc') ? 0 : '', FAKE_MESSAGE: OPENS }));
  thisServer(t, [card({ fullHd: 10 }), processor({ fullHd: 2.5 })], { segmentSeconds: 4, ...list('automatic', { id: 'one' }, { id: 'two', encoderProfile: 'quality' }, { id: 'cpu', ...CPU }) });
  const session = await device().plays(title());
  assert.equal(session.job!.entry.entryId, 'one');
  await until('the film to leave that entry', () => session.job!.entry.entryId !== 'one');
  assert.equal(where(session), 'here none');
});

test('one stream header, and nobody has asked for anything yet: what is made is thrown away with each move, so it is no progress, and a film with a damaged place doesn\'t go to and fro', async (t) => {
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 1, FAKE_MESSAGE: 'A damaged place' }));
  const [pc] = processors(t, { PC: 5 });
  house(t, 'Basic', [processor({ fullHd: 2.5 })], [pc]);
  const session = await device().plays(title(), ONE_HEADER);
  await sends(pc, 'init.mp4', 0);
  pc.fails('A damaged place');
  await until('the run here to end', () => fake.ends.length === 1 && session.job!.exited);
  assert.deepEqual([fake.parts, where(session), pc.runs.length], [[0], 'here none', 1]);
});

for (const way of BY_RULE) {
  test(`${way}: a film in HEVC, its computer is lost, and another one has the same encoder of the same FFmpeg: it goes on there in HEVC, with the header that its player has`, async (t) => {
    fakeConverter();
    const [a, b] = [['A', 20], ['B', 10]].map(([name, fullHd]) => helper(t, name as string, [card({ fullHd: fullHd as number })], { use: 'auto' }));
    house(t, way, [processor({ fullHd: 9 })], [a, b], HEVC);
    const d = device();
    const session = await d.plays(title(), TAKES_HEVC);
    const now = () => [where(session), session.job!.info!.videoCodec];
    assert.deepEqual(now(), ['A nvenc', 'hevc_nvenc']);
    await sends(a, 'init.mp4', 0);
    assert.deepEqual([await d.gets(session, 'init.mp4'), await d.gets(session, 'seg0.m4s')], [200, 200]);
    a.leaves();
    const next = d.gets(session, 'seg1.m4s');
    await until('the request', () => (session.job as unknown as { film: { waiting: Set<unknown> } }).film.waiting.size > 0);
    // (That computer could be back in a moment.)
    pass(6000);
    assert.deepEqual(now(), ['B nvenc', 'hevc_nvenc']);
    await sends(b, 'init.mp4', 1);
    assert.deepEqual([await next, session.job!.failed], [200, null]);
  });
}

/** Only the card of this computer is in the list, for which its processor stands in, and this server's processor. */
async function onItsCard(t: TestContext) {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20 }), processor({ fullHd: 9 })]);
  thisServer(t, [processor({ fullHd: 2.5 })], { maxConcurrent: 10, segmentSeconds: 4, ...list('automatic', { id: 'pc', workerId: pc.id }) });
  const session = await device().plays(title());
  assert.equal(where(session), 'PC nvenc');
  return { pc, session };
}

for (const paused of [false, true]) {
  test(`Automatic: a computer's card fails${paused ? ', and that computer is paused by now: the film goes on here' : ': its processor goes on, which stands in for it'}`, async (t) => {
    const { pc, session } = await onItsCard(t);
    pc.is({ paused });
    for (let n = 0; session.job!.entry.hw !== 'none' && n < 5; n++) pc.fails(OPENS);
    assert.equal(where(session), paused ? 'here none' : 'PC none');
  });
}

test('the card that a film plays on is set aside by now, for it has failed in another film: the next skip takes the film to the processor that stands in for the card', async (t) => {
  const { pc, session } = await onItsCard(t);
  setAside({ key: pc.entries()[0].physicalKey, hwAccel: 'nvenc', deviceKey: 'pci:1', name: 'Card', driverVersion: null, why: 'failed', film: null, reportRanAt: null, computer: pc.id });
  assert.equal(skips(session), 'PC none');
});

test('moved twice in a row: the third machine is measured from nothing', async (t) => {
  fakeConverter();
  const [a, b, c] = processors(t, { A: 9, B: 7, C: 5 });
  house(t, 'Basic', [processor({ fullHd: 1 })], [a, b, c]);
  const session = await device().plays(title());
  /** How much film the meter of its speed has seen, in seconds (keepUp.ts DelayMeter). */
  const measured = () => (session.job as unknown as { film: { speed: { measured: { film: number } } } }).film.speed.measured.film;
  a.leaves();
  assert.equal(where(session), 'B none');
  await sends(b, 0, 1, 2);
  assert.equal(measured(), 8, 'but for its first part');
  b.leaves();
  assert.deepEqual([where(session), measured()], ['C none', 0]);
});

for (const [what, others, why] of [['also above the limit', 1, 'above the limit'], ['for nobody else takes it', 0, 'nobody else takes it']] as const) {
  test(`Automatic, CPU fallback off, and only other computers in the list: when the last one is lost the film goes on here, ${what}`, async (t) => {
    fakeConverter();
    const [a, b] = processors(t, { A: 9, B: 7 });
    house(t, 'Automatic', [], [a, b], { softwareFallback: false, maxConcurrent: 1 });
    filmsHere(t, others);
    const d = device();
    const session = await d.plays(title());
    a.leaves();
    assert.equal(where(session), 'B none');
    b.leaves();
    assert.equal(where(session), 'here none');
    assert.equal(choicesOf(session).at(-1), `Software (CPU) (${why}, in the place of B · ${CPU_NAME})`);
    assert.equal(await d.gets(session, 'seg0.ts'), 200);
  });
}

/** The player asks for this part, and waits for it until `there`. */
async function asksUntil(d: ReturnType<typeof device>, session: Playing, file: string, there: string): Promise<number> {
  const answer = d.gets(session, file);
  await until(`the film to be at ${there}`, () => {
    pass(500);
    return where(session) === there || !!session.job!.failed;
  });
  return answer;
}
/** The header that the first run at a computer sends (`sends`), so that the converter here writes the same. */
const SAME_HEADER = Buffer.alloc(200, 'init.mp4 from run 1').toString();

for (const way of BY_RULE) {
  test(`${way}, one stream header, and this server is at its limit: the computer is lost, and the one with most to spare would write another header: the film goes on here, above the limit, and the log says so`, async (t) => {
    fakeConverter(() => ({ FAKE_HEADER: SAME_HEADER }));
    // (Nobody knows the version of its FFmpeg, so the header here can be the same.)
    const a = helper(t, 'A', [processor({ fullHd: 5 })], { use: 'auto', ffmpeg: null });
    const b = helper(t, 'B', [card({ fullHd: 20 })], { use: 'auto', guest: { paused: true } });
    house(t, way, [processor({ fullHd: 9 })], [a, b], { maxConcurrent: 1 });
    filmsHere(t, 1);
    const d = device();
    const session = await d.plays(title(), ONE_HEADER);
    assert.equal(where(session), 'A none');
    await sends(a, 'init.mp4', 0);
    assert.deepEqual([await d.gets(session, 'init.mp4'), await d.gets(session, 'seg0.m4s')], [200, 200]);
    b.is({ paused: false });
    a.leaves();
    assert.equal(await asksUntil(d, session, 'seg1.m4s', 'here none'), 200);
    assert.deepEqual([encoderLoad(), b.runs.length], [2, 0]);
    assert.match(choicesOf(session).at(-1)!, /CPU.*, 4\.50 to spare \(above the limit, in the place of A · /);
  });

  test(`${way}, one stream header, which this server wrote before its converter failed: the computer that went on is lost, and this server is at its limit by now: the film is back here, above the limit, and the log says so`, async (t) => {
    const fake = fakeConverter((run) => ({ FAKE_HEADER: SAME_HEADER, ...(run === 1 ? { FAKE_FAIL_AT: 2, FAKE_MESSAGE: 'A hiccup' } : {}) }));
    // (This server keeps the film at first, for it has more than twice as much to spare.)
    const a = helper(t, 'A', [processor({ fullHd: 4 })], { use: 'auto', ffmpeg: null });
    house(t, way, [processor({ fullHd: 9 })], [a], { maxConcurrent: 1 });
    const d = device();
    const session = await d.plays(title(), ONE_HEADER);
    assert.deepEqual([where(session), await d.gets(session, 'init.mp4'), await d.gets(session, 'seg0.m4s'), await d.gets(session, 'seg1.m4s')], ['here none', 200, 200, 200]);
    await until('the run here to end', () => fake.ends.length === 1 && session.job!.exited);
    const next = asksUntil(d, session, 'seg2.m4s', 'A none');
    await until('its run there', () => a.runs.length === 1);
    await sends(a, 'init.mp4', 2);
    assert.equal(await next, 200);
    filmsHere(t, 1);
    a.leaves();
    assert.equal(await asksUntil(d, session, 'seg3.m4s', 'here none'), 200);
    assert.equal(encoderLoad(), 2);
    assert.match(choicesOf(session).at(-1)!, /CPU.*, 4\.50 to spare \(above the limit, in the place of A · /);
  });
}

/* ---------------------------------- a skip ---------------------------------- */

/** This server has a processor and does the film comfortably (2.5), and a computer with a fast card takes films again by now. */
async function hereWhileACardIsIdle(t: TestContext, way: typeof BY_RULE[number], o?: Partial<PlaybackRequest>) {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto', guest: { paused: true } });
  house(t, way, [processor({ fullHd: 2.5 })], [pc]);
  const session = await device().plays(title(), o);
  assert.equal(where(session), 'here none');
  pc.is({ paused: false });
  return { pc, session };
}

for (const way of BY_RULE) {
  test(`${way}: a skip on a machine that does the film comfortably: it stays there, also when a card is idle`, async (t) => {
    const { session } = await hereWhileACardIsIdle(t, way);
    assert.equal(skips(session), 'here none');
    assert.equal(where(await device().plays(title())), 'PC nvenc', 'a new film goes to the card');
  });

  test(`${way}: a skip on a machine that isn't comfortable any more, and a card is idle: the film goes there, and nobody speaks of a failure`, async (t) => {
    const { pc, session } = await hereWhileACardIsIdle(t, way);
    othersAt(t, softwareTarget(), 1);
    pass(1000);
    assert.equal(where(session), 'here none', 'it moves by a skip alone');
    assert.equal(skips(session), 'PC nvenc');
    const { info, id } = session.job!;
    assert.deepEqual([info!.hwFallback, info!.notes, info!.computer, pc.runs.length], [null, undefined, 'PC', 1]);
    assert.deepEqual(choicesOf(session).slice(1), [`PC · ${CARD_NAME}, 20.00 to spare (comfortable, after a skip)`]);
    assert.deepEqual(recentLogLines(5000).filter((l) => l.includes(id) && /failed|WARN|continued on/i.test(l)), []);
  });

  test(`${way}: one stream header for the whole film: a skip never moves it`, async (t) => {
    const { session } = await hereWhileACardIsIdle(t, way, ONE_HEADER);
    assert.equal(session.job!.segmentExt, 'm4s');
    othersAt(t, softwareTarget(), 1);
    assert.equal(skips(session), 'here none');
  });

  test(`${way}: a film had to leave a computer's card, and that is back: the next skip takes it there again, and the dashboard says no more that it was lost`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 8 })], { use: 'auto' });
    house(t, way, [processor({ fullHd: 2.5 })], [pc]);
    const session = await device().plays(title());
    pc.leaves();
    assert.equal(where(session), 'here none');
    assert.match(session.job!.info!.hwFallback!, /the worker disconnected; continued on/);
    assert.equal(skips(session), 'here none', 'it is still away');
    pc.comes();
    assert.deepEqual([skips(session), session.job!.info!.hwFallback], ['PC nvenc', null]);
    assert.equal(skips(session), 'PC nvenc');
    // From now on it is as if it had never been away: where a skip has put it, there it stays.
    const end = othersAt(t, pc.entries()[0], 5);
    assert.equal(skips(session), 'here none');
    end();
    assert.equal(skips(session), 'here none');
  });

  test(`${way}: a 4K HDR film at a computer that has 0.8 GB of its memory left by now: a skip leaves it there, for it has its own already`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [processor({ fullHd: 20 })], { use: 'auto', guest: { freeMemory: 8e9 } });
    house(t, way, [processor({ fullHd: 9 })], [pc]);
    const uhd = () => title('movie', { width: 3840, height: 2160, hdr: 1, video_codec: 'hevc' });
    const session = await device().plays(uhd());
    assert.equal(where(session), 'PC none');
    pc.is({ freeMemory: 0.8e9 });
    assert.equal(skips(session), 'PC none');
    assert.equal(where(await device().plays(uhd())), 'here none', 'a new one needs 1.3 GB');
  });

  test(`${way}: this server is exactly at its limit: a skip leaves its films here; above it one that can move goes to a computer that has room`, async (t) => {
    fakeConverter();
    const [pc] = processors(t, { PC: 5 });
    house(t, way, [processor({ fullHd: 9 })], [pc], { maxConcurrent: 2 });
    pc.is({ paused: true });
    const [moves, fixed] = [await device().plays(title()), await device().plays(title(), ONE_HEADER)];
    pc.is({ paused: false });
    assert.deepEqual([where(moves), where(fixed), encoderLoad()], ['here none', 'here none', 2]);
    assert.deepEqual([skips(moves), skips(fixed)], ['here none', 'here none']);
    settingsNow({ maxConcurrent: 1 });
    pass(5000);
    assert.deepEqual([where(moves), encoderLoad()], ['here none', 2], 'nothing moves by itself');
    const end = othersAt(t, pc.entries()[0], 5);
    assert.equal(skips(moves), 'here none', 'with one more that computer would be too slow');
    end();
    assert.deepEqual([skips(fixed), skips(moves), encoderLoad()], ['here none', 'PC none', 1]);
  });

  test(`${way}: this server is above its limit with a film of a computer that was lost: a skip takes it to the next one that has room`, async (t) => {
    fakeConverter();
    const [a, b] = processors(t, { A: 9, B: 7 });
    house(t, way, [processor({ fullHd: 9 })], [a, b], { maxConcurrent: 1 });
    filmsHere(t, 1);
    const session = await device().plays(title());
    b.is({ paused: true });
    a.leaves();
    assert.deepEqual([where(session), encoderLoad()], ['here none', 2]);
    assert.match(choicesOf(session).at(-1)!, /CPU.*, 4\.50 to spare \(above the limit, in the place of A · /);
    b.is({ paused: false });
    assert.deepEqual([skips(session), encoderLoad()], ['B none', 1]);
  });
}

for (const way of BY_RULE) {
  for (const [what, adaptive, begins] of [['a skip', false, skips], ['another quality in Auto', true, changesQuality]] as const) {
    test(`${way}: this server is at its limit, and a film is too much by now for the computer that has it: ${what} takes it here, above the limit, and the log says so`, async (t) => {
      fakeConverter();
      const [pc] = processors(t, { PC: 5 });
      house(t, way, [processor({ fullHd: 9 })], [pc], { maxConcurrent: 1 });
      filmsHere(t, 1);
      const session = await device().plays(title(), { adaptive });
      assert.equal(where(session), 'PC none');
      othersAt(t, pc.entries()[0], 5);
      begins(session);
      assert.deepEqual([where(session), encoderLoad()], ['here none', 2]);
      assert.match(choicesOf(session).at(-1)!, adaptive ? / to spare \(above the limit, for another quality\)$/ : / 4\.50 to spare \(above the limit, after a skip\)$/);
    });
  }
}

test('a skip has taken a film to another computer, and then somebody chooses another way of balancing: when that computer fails the film leaves it, and doesn\'t get it again further down the list', async (t) => {
  fakeConverter();
  const [a, b] = processors(t, { A: 9, B: 7 });
  house(t, 'Automatic', [processor({ fullHd: 2.5 })], [a, b]);
  const session = await device().plays(title());
  a.is({ paused: true });
  assert.equal(skips(session), 'B none');
  settingsNow({ balancing: 'priority' });
  b.fails('A damaged place');
  assert.deepEqual([where(session), b.runs.length], ['here none', 1]);
});

test('a film has moved by what everybody had to spare, and then somebody chooses another way of balancing: when it has to go on once more, the log says that the settings decide', async (t) => {
  fakeConverter();
  const [a, b] = processors(t, { A: 9, B: 7 });
  house(t, 'Automatic', [processor({ fullHd: 2.5 })], [a, b]);
  const session = await device().plays(title());
  a.leaves();
  assert.equal(where(session), 'B none');
  settingsNow({ balancing: 'priority' });
  b.fails('A damaged place');
  assert.equal(where(session), 'here none');
  assert.deepEqual(choicesOf(session).slice(1), [
    `B · ${CPU_NAME}, 7.00 to spare (comfortable, in the place of A · ${CPU_NAME})`,
    `${CPU_NAME} (by the settings, in the place of B · ${CPU_NAME})`,
  ]);
});

test('somebody changes the settings while films play: nothing ends or moves by that, and the next skip goes by the new ones', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 8 })], { use: 'auto' });
  house(t, 'Basic', [processor({ fullHd: 2.5 })], [pc]);
  const session = await device().plays(title());
  assert.equal(where(session), 'PC nvenc');
  /** The film goes on for a while, in the run that it has. */
  const goesOn = (at: string, why: string) => {
    const { runs } = (session.job as unknown as { film: { runs: number } }).film;
    pass(5000);
    assert.deepEqual([where(session), (session.job as unknown as { film: { runs: number } }).film.runs, session.job!.exited], [at, runs, false], why);
  };
  setUse(pc.id, 'never');
  goesOn('PC nvenc', 'never to help');
  assert.equal(skips(session), 'here none');
  setUse(pc.id, 'auto');
  // (Two films here: not comfortable any more.)
  othersAt(t, softwareTarget(), 1);
  const targets = list('priority', { id: 'here', ...CPU }, { id: 'pc', workerId: pc.id }).targets;
  settingsNow({ mode: 'advanced', balancing: 'priority', targets });
  goesOn('here none', 'a list');
  assert.equal(skips(session), 'here none', 'by a list a skip moves nobody');
  settingsNow({ balancing: 'automatic' });
  goesOn('here none', 'Automatic');
  assert.equal(skips(session), 'PC nvenc');
  settingsNow({ balancing: 'priority' });
  othersAt(t, pc.entries()[0], 7);
  goesOn('PC nvenc', 'a list again');
  assert.equal(skips(session), 'PC nvenc');
});

/* ---------------------------------- another quality in Auto ---------------------------------- */

/** The line of the computer that converts the quality that plays is gone for 2 s, and its player has 32 s of film in hand: the film waits there. */
async function waitsFor(pc: Helper, d: ReturnType<typeof device>, session: Playing) {
  const parts = [0, 1, 2, 3, 4, 5, 6, 7];
  await sends(pc, ...parts);
  for (const n of parts) assert.equal(await d.gets(session, `r${session.abr!.activeId}_seg${n}.ts`), 200);
  assert.equal(await d.isAt(session, 0), 200);
  pc.leaves();
  pass(2000);
  assert.equal(where(session), 'PC nvenc', 'with so much in hand it waits');
}

for (const way of BY_RULE) {
  test(`${way}: another quality in Auto begins where the film is, and elsewhere only when it isn't done comfortably there any more`, async (t) => {
    const { pc, session } = await hereWhileACardIsIdle(t, way, { adaptive: true });
    changesQuality(session);
    assert.equal(where(session), 'here none');
    // (With a smaller picture it is less work.)
    assert.match(choicesOf(session)[0], /, 4\.00 to spare \(where the film is\)$/);
    othersAt(t, softwareTarget(), 2);
    changesQuality(session);
    assert.equal(where(session), 'PC nvenc');
    assert.match(choicesOf(session)[0], /20\.00 to spare \(comfortable, for another quality\)$/);
    assert.equal(pc.runs.length, 1);
  });

  test(`${way}: a film in Auto had to leave a computer's card in one quality, and that is back: the next quality goes there again`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
    house(t, way, [processor({ fullHd: 2.5 })], [pc]);
    const session = await device().plays(title(), { adaptive: true });
    pc.leaves();
    assert.equal(where(session), 'here none');
    pc.comes();
    changesQuality(session);
    assert.equal(where(session), 'PC nvenc');
  });

  for (const [what, goesOn] of [['skip', skips], ['next quality', (session: Playing) => {
    changesQuality(session);
    return where(session);
  }]] as const) {
    test(`${way}: a film in Auto still waits for the computer whose card has it, for its line is gone, when its player goes on in another quality: that begins here, and the ${what} goes to the card again once that is back`, async (t) => {
      fakeConverter();
      const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto', keepsRuns: true });
      house(t, way, [processor({ fullHd: 2.5 })], [pc]);
      const d = device();
      const session = await d.plays(title(), { adaptive: true });
      await waitsFor(pc, d, session);
      changesQuality(session);
      assert.equal(where(session), 'here none');
      pc.comes();
      pass(1000);
      assert.equal(where(session), 'here none', 'it moves by a skip or another quality alone');
      assert.equal(goesOn(session), 'PC nvenc');
      assert.equal(skips(session), 'PC nvenc');
    });
  }

  test(`${way}: a film in Auto waits for the computer whose card has it, and its player goes back to a quality that is still held here: a skip takes it to the card again all the same`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto', keepsRuns: true });
    house(t, way, [processor({ fullHd: 2.5 })], [pc]);
    const d = device();
    const session = await d.plays(title(), { adaptive: true });
    const first = session.abr!.activeId;
    pc.leaves();
    assert.equal(where(session), 'here none');
    pc.comes();
    changesQuality(session);
    await waitsFor(pc, d, session);
    assert.ok(session.abr!.heldRenditions().includes(first));
    void session.abr!.segment(first, 8).catch(() => {});
    assert.equal(where(session), 'here none');
    pc.comes();
    assert.equal(skips(session), 'PC nvenc');
  });

  for (const [what, is, goesOn, runs] of [['is paused by now: it goes on here', { paused: true }, 'here none', 1], ['still takes films: it goes on there', {}, 'PC nvenc', 2]] as const) {
    test(`${way}: the player of a film in Auto goes back to a quality that is still held, and that begins a run again; the computer that converted it ${what}`, async (t) => {
      fakeConverter();
      const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
      house(t, way, [processor({ fullHd: 2.5 })], [pc]);
      const session = await device().plays(title(), { adaptive: true });
      const { abr } = session;
      const first = abr!.activeId;
      await sends(pc, 0, 1, 2);
      pc.is({ paused: true });
      changesQuality(session);
      assert.equal(where(session), 'here none');
      pc.is(is);
      pass(6000);
      assert.ok(abr!.heldRenditions().includes(first));
      void abr!.segment(first, 3).catch(() => {});
      assert.deepEqual([where(session), pc.runs.length], [goesOn, runs]);
      if (goesOn === 'here none') assert.match(choicesOf(session).at(-1)!, /2\.50 to spare \(comfortable, for another quality\)$/);
      // (Asked once: from now on the film stays where it is.)
      pc.is({ paused: false });
      pass(5000);
      assert.equal(where(session), goesOn);
    });
  }

  test(`${way}: the player of a film in Auto is back at a quality while its run is still at work, at a computer that is paused by now: it goes on there, also when that run ends later on`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
    house(t, way, [processor({ fullHd: 2.5 })], [pc]);
    const session = await device().plays(title(), { adaptive: true });
    const { abr } = session;
    const first = abr!.activeId;
    await sends(pc, 0, 1, 2);
    void abr!.segment(first, 3).catch(() => {});
    pc.is({ paused: true });
    changesQuality(session);
    assert.equal(where(session), 'here none');
    void abr!.segment(first, 3).catch(() => {});
    assert.deepEqual([where(session), session.job!.exited, pc.runs.length], ['PC nvenc', false, 1]);
    // (Something else there has ended it, which is no failure.)
    onWorkerMessage(pc.id, { type: 'job.exit', jobId: pc.runs[0].jobId, code: null, signal: 'SIGKILL' });
    assert.deepEqual([where(session), pc.runs.length], ['PC nvenc', 2]);
  });

  test(`${way}, one stream header for each quality: back at one whose parts have come without it, at a computer that is paused by now: here it begins with the part that its player asks for`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
    house(t, way, [processor({ fullHd: 2.5 })], [pc]);
    const d = device();
    const session = await d.plays(title(), { ...ONE_HEADER, adaptive: true });
    const { abr } = session;
    const first = abr!.activeId;
    await sends(pc, 0, 1);
    pc.is({ paused: true });
    changesQuality(session);
    pass(6000);
    const next = d.gets(session, `r${first}_seg0.m4s`);
    await until('the player to be back', () => abr!.activeId === first && !session.job!.exited);
    assert.equal(where(session), 'here none');
    assert.equal(await next, 200);
    const runs = recentLogLines(5000).flatMap((l) => (l.includes(`Conversion ${session.job!.id}: run from `) ? [l.slice(l.indexOf('run from '))] : []));
    assert.deepEqual(runs, ['run from part 0 (first)', 'run from part 0 (skip)'], 'what has come from there is gone, so it isn\'t gone on from');
  });

  for (const [what, sent, goesOn] of [['its player has that: it goes on there all the same', true, 'PC nvenc'], ['its player has none yet: it begins anew here', false, 'here none']] as const) {
    test(`${way}, one stream header for each quality: back at one that is still held, at a computer that is paused and too busy by now, and ${what}`, async (t) => {
      fakeConverter();
      const pc = helper(t, 'PC', [card({ fullHd: 8 })], { use: 'auto' });
      house(t, way, [processor({ fullHd: 2.5 })], [pc]);
      const d = device();
      const session = await d.plays(title(), { ...ONE_HEADER, adaptive: true });
      const { abr } = session;
      const first = abr!.activeId;
      await sends(pc, 'init.mp4', 0, 1);
      if (sent) assert.deepEqual([await d.gets(session, `r${first}_init.mp4`), await d.gets(session, `r${first}_seg0.m4s`)], [200, 200]);
      pc.is({ paused: true });
      changesQuality(session);
      assert.equal(where(session), 'here none');
      othersAt(t, pc.entries()[0], 5);
      pass(6000);
      const next = d.gets(session, `r${first}_seg2.m4s`);
      await until('the player to be back', () => abr!.activeId === first && !session.job!.exited);
      assert.deepEqual([where(session), pc.runs.length, choicesOf(session).length], [goesOn, sent ? 2 : 1, sent ? 0 : 1], 'and nobody has sent it anywhere else in between');
      if (sent) await sends(pc, 'init.mp4', 2);
      assert.deepEqual([await next, await d.gets(session, `r${first}_init.mp4`), session.job!.failed], [200, 200, null]);
    });
  }

  test(`${way}: a film in Auto waits for a computer, and its next quality begins at another one's card: it is at such a machine again, so where a later skip has put it, there it stays`, async (t) => {
    fakeConverter();
    const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto', keepsRuns: true });
    const other = helper(t, 'Other', [card({ fullHd: 8 })], { use: 'auto' });
    house(t, way, [processor({ fullHd: 2.5 })], [pc, other]);
    const d = device();
    const session = await d.plays(title(), { adaptive: true });
    await waitsFor(pc, d, session);
    changesQuality(session);
    assert.equal(where(session), 'Other nvenc');
    const end = othersAt(t, other.entries()[0], 8);
    assert.equal(skips(session), 'here none');
    end();
    assert.equal(skips(session), 'here none');
  });

  test(`${way}: this server is at its limit, so a film in Auto went to another computer, and that is paused: its next quality begins there all the same, and here once there is room`, async (t) => {
    fakeConverter();
    const pc = twoComputers(t, way, card({ fullHd: 10 }), 50);
    const ends = othersAt(t, softwareTarget(), 1);
    const session = await device().plays(title(), { adaptive: true });
    pc.is({ paused: true });
    changesQuality(session);
    assert.deepEqual([where(session), encoderLoad()], ['PC nvenc', 1]);
    ends();
    changesQuality(session);
    assert.deepEqual([where(session), encoderLoad()], ['here none', 1]);
  });

  for (const [what, happens] of [['is comfortable where the film is', () => {}], ['is paused where the header is from', (pc: Helper) => pc.is({ paused: true })], ['is full where the header is from', (pc: Helper, t: TestContext) => {
    // (NVIDIA's own limit.)
    othersAt(t, pc.entries()[0], 12);
  }]] as const) {
    test(`${way}, one stream header for each quality: back at one that another computer has begun, and it ${what}: the film goes on at that computer, without a start again`, async (t) => {
      fakeConverter();
      const pc = helper(t, 'PC', [card({ fullHd: 8 })], { use: 'auto' });
      house(t, way, [processor({ fullHd: 2.5 })], [pc]);
      const d = device();
      const session = await d.plays(title(), { ...ONE_HEADER, adaptive: true });
      const { abr } = session;
      const first = abr!.activeId;
      assert.deepEqual([where(session), session.job!.segmentExt], ['PC nvenc', 'm4s']);
      await sends(pc, 'init.mp4', 0);
      assert.deepEqual([await d.gets(session, `r${first}_init.mp4`), await d.gets(session, `r${first}_seg0.m4s`)], [200, 200]);
      const end = othersAt(t, pc.entries()[0], 5);
      changesQuality(session);
      assert.equal(where(session), 'here none');
      end();
      changesQuality(session);
      assert.equal(where(session), 'here none');
      assert.ok(!abr!.heldRenditions().includes(first), 'the first quality has ended');
      happens(pc, t);
      void abr!.segment(first, 40).catch(() => {});
      assert.deepEqual([abr!.activeId, where(session), pc.runs.length, session.job!.failed], [first, 'PC nvenc', 2, null]);
    });
  }
}

test('another quality of a film in Auto, and the machine that the film was on is gone, is set aside or has just failed: it begins elsewhere, also when nobody does it well enough', async (t) => {
  t.after(() => forgetCards(''));
  const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
  house(t, 'Basic', [processor({ fullHd: 0.8 })], [pc, ...processors(t, { Slow: 0.9 })]);
  const [at] = pc.entries();
  const goes = (...failedOn: string[]) => where({ job: filmJob({ ...FULL_HD, film: player(), room: true, at, machineMemory: { failedOn: new Set(failedOn), leftKind: null, helped: true } }) });
  assert.equal(goes(), 'PC nvenc');
  assert.equal(goes(at.physicalKey), 'here none');
  setAside({ key: at.physicalKey, hwAccel: 'nvenc', deviceKey: 'pci:1', name: 'Card', driverVersion: null, why: 'failed', film: null, reportRanAt: null, computer: pc.id });
  assert.equal(goes(), 'here none');
  forgetCards('');
  pc.leaves();
  assert.equal(goes(), 'here none');
});

/* ---------------------------------- too slow there ---------------------------------- */

for (const way of BY_RULE) {
  test(`${way}: a film avoids a device that was only too slow for it, as long as another one does it well enough; and nobody says that it has failed there`, NVENC, async (t) => {
    fakeConverter();
    const [pc] = processors(t, { PC: 0.5 });
    house(t, way, [card({ fullHd: 10 }), processor({ fullHd: 2.5 })], [pc]);
    const d = device();
    const goes = async (id: string) => {
      const session = await d.plays(id);
      return [where(session), session.job!.info!.hwFallback];
    };
    const [slow, failed] = [title(), title()];
    avoid(path.join(root, `${slow} Nobody's Business.mkv`), 'local:pci:1', 'the converter was too slow', { slow: true });
    avoid(path.join(root, `${failed} Nobody's Business.mkv`), 'local:pci:1', OPENS);
    assert.deepEqual(await goes(title()), ['here nvenc', null], 'any other film');
    assert.deepEqual(await goes(slow), ['here none', null]);
    assert.equal((await goes(failed))[0], 'here none');
    // Now nobody does it well enough, unless that card does.
    othersAt(t, softwareTarget(), 2);
    assert.deepEqual(await goes(slow), ['here nvenc', null]);
    assert.equal((await goes(failed))[0], 'here none', 'where it has failed it goes only when nobody else takes it');
  });
}

for (const [what, how] of [['has failed', {}], ['was too slow', { slow: true }]] as const) {
  test(`a skip never takes a film to a machine where it ${what} a while ago`, async (t) => {
    const { pc, session } = await hereWhileACardIsIdle(t, 'Basic');
    othersAt(t, softwareTarget(), 1);
    avoid(session.job!.opts.input, pc.entries()[0].physicalKey, 'it had to leave that', how);
    assert.equal(skips(session), 'here none');
    forgetCards('');
    assert.equal(skips(session), 'PC nvenc');
    // It is there again, so what was before says nothing against that machine.
    avoid(session.job!.opts.input, pc.entries()[0].physicalKey, 'it had to leave that', how);
    assert.equal(skips(session), 'PC nvenc');
  });
}

test('a film in AV1 has gone down to H.264 in another quality: a skip doesn\'t take it to a card that is there for AV1 alone', { skip: lacking('h264_nvenc', 'av1_nvenc') }, async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20, makes: ['av1'] })], { guest: { paused: true } });
  thisServer(t, [card({ fullHd: 1.2, makes: ['av1'] })], { maxConcurrent: 10, segmentSeconds: 4, ...list('automatic', { id: 'here' }, { id: 'pc', workerId: pc.id, conditions: { codecs: ['av1'] } }), softwareFallback: false });
  let staysH264 = false;
  const job = filmJob({ ...FULL_HD, film: player({ headerPerPart: true }), form: { codec: 'av1', segmentType: 'fmp4' }, filmStaysH264: () => staysH264 });
  job.start(0);
  pc.is({ paused: false });
  staysH264 = true;
  assert.deepEqual([skips({ job } as Playing), job.info!.videoCodec], ['here nvenc', 'h264_nvenc']);
});

/** A move that is no failure (TranscodeJob.goTo). */
type Goes = { goTo(e: ResolvedTarget, why: string, note?: string): void };
test('a film has to leave a computer for a reason that is no failure: a note says so on the dashboard and nothing else, and a skip can take it back', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
  house(t, 'Basic', [processor({ fullHd: 2.5 })], [pc]);
  const session = await device().plays(title());
  assert.equal(where(session), 'PC nvenc');
  (session.job as unknown as Goes).goTo(softwareTarget(), 'that computer is busy', 'Moved from PC');
  const said = () => [where(session), session.job!.info!.notes, session.job!.info!.hwFallback];
  assert.deepEqual(said(), ['here none', ['Moved from PC'], null]);
  assert.equal(choicesOf(session).at(-1), 'Software (CPU) (that computer is busy)');
  pc.is({ paused: true });
  assert.equal(skips(session), 'here none');
  pc.is({ paused: false });
  skips(session);
  assert.deepEqual(said(), ['PC nvenc', undefined, null], 'it is back, so that is over');
});

const notesOf = ({ job }: Playing) => job!.info!.notes ?? [];
test('the dashboard says where a film has moved from as long as it isn\'t back there, however it gets back', async (t) => {
  fakeConverter(() => ({ FAKE_FAIL_AT: 2, FAKE_MESSAGE: 'A damaged place' }));
  const [pc, other] = processors(t, { PC: 9, Other: 7 });
  house(t, 'Basic', [processor({ fullHd: 2.5 })], [pc, other]);
  const session = await device().plays(title());
  const goesTo = (e: ResolvedTarget, note?: string) => (session.job as unknown as Goes).goTo(e, 'for a reason', note);
  const [atPc, atOther] = [pc, other].map((x) => x.entries()[0]);
  const now = () => [where(session), notesOf(session)];
  goesTo(atOther, 'Moved from PC');
  goesTo(softwareTarget());
  assert.deepEqual(now(), ['here none', ['Moved from PC']], 'on to a third computer');
  goesTo(atPc, 'Moved from this server');
  assert.deepEqual(now(), ['PC none', ['Moved from this server']], 'the last one counts');
  pc.is({ paused: true });
  other.is({ paused: true });
  pc.leaves();
  assert.equal(where(session), 'here none');
  assert.deepEqual(notesOf(session), [], 'that computer is lost, and the film is back here');
  goesTo(atOther, 'Moved from this server');
  goesTo(softwareTarget(), 'Moved from Other');
  assert.equal(skips(session), 'here none');
  assert.deepEqual(notesOf(session), ['Moved from Other']);
  other.is({ paused: false });
  await until('it to fail here', () => session.job!.entry.workerId !== null || !!session.job!.failed);
  assert.deepEqual(now(), ['Other none', []], 'it has failed here');
});

test('a film leaves a device for another one of the same computer: the dashboard says nothing of it, but it has had to leave a better kind of machine', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20 }), processor({ fullHd: 9 })], { use: 'auto' });
  const other = helper(t, 'Other', [processor({ fullHd: 5 })], { use: 'auto' });
  house(t, 'Basic', [processor({ fullHd: 2.5 })], [pc, other]);
  const session = await device().plays(title());
  assert.equal(where(session), 'PC nvenc');
  const itsProcessor = pc.entries().find((e) => e.hw === 'none')!;
  const goesTo = (e: ResolvedTarget, note: string) => (session.job as unknown as Goes).goTo(e, 'for a reason', note);
  goesTo(itsProcessor, 'Moved from PC');
  assert.deepEqual([where(session), notesOf(session)], ['PC none', []]);
  assert.equal(skips(session), 'PC nvenc', 'a skip takes it back to a card');
  // What was said before that is still true.
  goesTo(softwareTarget(), 'Moved from PC');
  goesTo(other.entries()[0], 'Moved from this server');
  goesTo(other.entries()[0], 'Moved from Other');
  assert.deepEqual([where(session), notesOf(session)], ['Other none', ['Moved from this server']]);
});

test('a film in Auto has moved to another computer in one quality and is back in the next one: the first quality, which is still held, says nothing of it any more', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20 })], { use: 'auto' });
  house(t, 'Basic', [processor({ fullHd: 2.5 })], [pc]);
  const session = await device().plays(title(), { adaptive: true });
  const first = session.abr!.activeId;
  (session.job as unknown as Goes).goTo(softwareTarget(), 'for a reason', 'Moved from PC');
  assert.deepEqual([where(session), notesOf(session)], ['here none', ['Moved from PC']]);
  changesQuality(session);
  assert.equal(where(session), 'PC nvenc');
  pc.is({ paused: true });
  void session.abr!.segment(first, 0).catch(() => {});
  assert.deepEqual([session.abr!.activeId, where(session), notesOf(session)], [first, 'here none', []]);
});

/* ---------------------------------- its computer takes none just now ---------------------------------- */

const MOVED = 'Moved from PC: it takes no films just now';
/** A computer converts films nine times as fast as they play, and this server so many times. Time passes only when the test says so. */
function aFastComputer(t: TestContext, way: typeof WAYS[number], { its = [processor({ fullHd: 9 })], fullHd = 2.5, others = [], ...more }: {
  its?: HwMethodResult[]; fullHd?: number; others?: Helper[];
} & Partial<Transcoding> = {}) {
  still();
  const fake = fakeConverter();
  const pc = helper(t, 'PC', its, { use: 'auto' });
  house(t, way, [processor({ fullHd })], [pc, ...others], more);
  return { pc, fake };
}
/** The latest run of this film at a computer. */
const runAt = (pc: Helper, { job }: Playing) => pc.runs.findLast(({ jobId }) => jobId.startsWith(`${job!.id}.`))!;
/** That run's list, with its parts up to this one. `seconds`: how long that is. */
const listUpTo = ({ args }: Helper['runs'][number], last: number, seconds = 4) => {
  const first = Number(args[args.indexOf('-start_number') + 1]);
  return listOf(Object.fromEntries(Array.from({ length: last + 1 - first }, (_, i) => [first + i, first + i === last ? seconds : 4])));
};
/** That run finishes these parts: each arrives, and with it the list that says how long it is. */
async function makes(pc: Helper, session: Playing, first: number, last = first) {
  const run = runAt(pc, session);
  for (let n = first; n <= last; n++) {
    await arrives(run, n, `part ${n} from PC`.padEnd(200, '.'));
    await arrives(run, 'ff.m3u8', listUpTo(run, n));
    pass(500);
  }
}
/** The player gets these parts, and the viewer has paused at so many seconds. */
async function watches(d: ReturnType<typeof device>, session: Playing, last: number, atSeconds: number) {
  const { activeId } = session.abr ?? {};
  for (let n = 0; n <= last; n++) assert.equal(await d.gets(session, `${activeId === undefined ? '' : `r${activeId}_`}seg${n}.${session.job!.segmentExt}`), 200);
  assert.equal(await d.isAt(session, atSeconds * 1000, 'paused'), 200);
}
/** A film at that computer whose player has 24 s in hand, or finished ahead of it. The run there is at part 6. */
async function wellAhead(pc: Helper, o?: Partial<PlaybackRequest>, d = device()) {
  const session = await d.plays(title(), o);
  assert.match(where(session), /^PC /);
  if (session.job!.segmentExt === 'm4s') await arrives(runAt(pc, session), 'init.mp4', 'the header'.padEnd(200, '.'));
  await makes(pc, session, 0, 5);
  await watches(d, session, 2, 0);
  return session;
}
/** The film's runs: where each began, and why. */
const runsOf = ({ job }: Playing) => recentLogLines(5000).flatMap((l) => (l.includes(`Conversion ${job!.id}: run from `) ? [l.slice(l.indexOf('run from '))] : []));

for (const way of WAYS) {
  test(`${way}: a computer is paused: a film that can go on elsewhere does so right after a part, one with a single stream header finishes there`, async (t) => {
    const { pc, fake } = aFastComputer(t, way);
    const [moves, stays] = [await wellAhead(pc), await wellAhead(pc, ONE_HEADER)];
    pc.is({ paused: true });
    pass(1000);
    assert.deepEqual([where(moves), fake.begun], ['PC none', 0], 'in the middle of a part');
    await makes(pc, moves, 6);
    await makes(pc, stays, 6);
    assert.deepEqual([where(moves), where(stays), encoderLoad()], ['here none', 'PC none', 1]);
    assert.deepEqual(runsOf(moves), ['run from part 0 (first)', 'run from part 7 (next)']);
    assert.match(fs.readFileSync(moves.job!.segmentPath(6), 'utf8'), /^part 6 from PC/);
    // Nothing has failed.
    const { info, id, opts } = moves.job!;
    assert.deepEqual([info!.notes, info!.hwFallback, moves.job!.failed], [[MOVED], null, null]);
    assert.match(choicesOf(moves).at(-1)!, /, 2\.50 to spare \(PC takes no films just now\)$/);
    assert.equal(choicesOf(moves).length, 2);
    assert.deepEqual(recentLogLines(5000).filter((l) => l.includes(id) && /failed|WARN|continued on/i.test(l)), []);
    assert.ok(!avoidedIn(opts.input, pc.entries()[0].physicalKey), 'it may go back there');
    for (let n = 7; n < 12; n++) {
      pass(15_000);
      await makes(pc, stays, n);
    }
    assert.deepEqual([where(stays), runsOf(stays).length, stays.job!.exited, notesOf(stays)], ['PC none', 1, false, []]);
  });

  for (const [what, fullHd, begins] of [
    ['this server is at its limit', 2.5, (t: TestContext) => othersAt(t, softwareTarget(), 1)],
    ['this server is too slow beside what it has to do', 1.8, (t: TestContext) => othersAt(t, softwareTarget(), 1)],
    ['the film has failed here a moment ago', 2.5, (_t: TestContext, { job }: Playing) => {
      avoid(job!.opts.input, 'local:cpu', OPENS);
      return () => forgetCards('');
    }],
  ] as const) {
    test(`${way}: a computer is paused, and ${what}: its films finish there, however long that takes`, async (t) => {
      const { pc, fake } = aFastComputer(t, way, { fullHd, maxConcurrent: what.endsWith('at its limit') ? 1 : 10 });
      const films = [await wellAhead(pc), await wellAhead(pc, ONE_HEADER)];
      const ends = begins(t, films[0]);
      pc.is({ paused: true });
      for (let n = 6; n < 12; n++) {
        pass(20_000);
        for (const film of films) await makes(pc, film, n);
      }
      assert.deepEqual(films.map((film) => [where(film), runsOf(film).length, film.job!.exited, notesOf(film)]), films.map(() => ['PC none', 1, false, []]));
      assert.equal(fake.begun, 0);
      ends();
      pass(30_000);
      for (const film of films) await makes(pc, film, 12);
      assert.deepEqual(films.map(where), ['here none', 'PC none'], 'nothing but that was in the way');
    });
  }

  test(`${way}: a computer is paused whose card has a film, and its processor would be next: the film goes on here, for all of that computer is paused`, async (t) => {
    const { pc } = aFastComputer(t, way, { its: [card({ fullHd: 20 }), processor({ fullHd: 9 })] });
    const session = await wellAhead(pc);
    assert.equal(where(session), 'PC nvenc');
    pc.is({ paused: true });
    await makes(pc, session, 6);
    assert.equal(where(session), 'here none');
  });

  test(`${way}: a computer is paused with two films, and elsewhere there is room for one: one goes, and the other one as soon as there is room again, which is looked for every 30 s`, async (t) => {
    const { pc } = aFastComputer(t, way, { maxConcurrent: 1 });
    const films = [await wellAhead(pc), await wellAhead(pc)];
    pc.is({ paused: true });
    // Both have a part at the same moment.
    for (const film of films) {
      await arrives(runAt(pc, film), 'ff.m3u8', listUpTo(runAt(pc, film), 6));
      await arrives(runAt(pc, film), 6, 'part 6 from PC'.padEnd(200, '.'));
    }
    pass(500);
    const [goes, waits] = where(films[0]) === 'here none' ? films : films.toReversed();
    assert.deepEqual([where(goes), where(waits), encoderLoad()], ['here none', 'PC none', 1]);
    stopSession(goes.id);
    pass(15_000);
    await makes(pc, waits, 7);
    assert.equal(where(waits), 'PC none', 'it was asked 15 s ago');
    pass(15_000);
    await makes(pc, waits, 8);
    assert.deepEqual([where(waits), notesOf(waits)], ['here none', [MOVED]]);
  });
}

test('a film has left a computer that was paused, and that goes on again: a skip takes it back, and nothing else does', async (t) => {
  const { pc } = aFastComputer(t, 'Basic');
  const session = await wellAhead(pc);
  pc.is({ paused: true });
  await makes(pc, session, 6);
  pc.is({ paused: false });
  pass(5000);
  assert.deepEqual([where(session), notesOf(session)], ['here none', [MOVED]]);
  assert.deepEqual([skips(session), notesOf(session)], ['PC none', []]);
});

test('a film leaves a computer that is paused only with 15 s in hand, or as much finished ahead of its player when nobody knows what that has', async (t) => {
  for (const [what, atSeconds, leavesAfter] of [['known', 10, 6], ['not known', null, 5]] as const) {
    const { pc } = aFastComputer(t, 'Basic');
    const d = device();
    const session = await d.plays(title());
    await makes(pc, session, 0, 3);
    if (atSeconds !== null) await watches(d, session, 3, atSeconds);
    else assert.equal(await d.gets(session, 'seg2.ts'), 200);
    pc.is({ paused: true });
    pass(1000);
    for (let n = 4; n <= leavesAfter; n++) {
      assert.equal(where(session), 'PC none', `${what}, before part ${n}`);
      await makes(pc, session, n);
    }
    assert.equal(where(session), 'here none', what);
    stopAllSessions();
  }
});

test('a film that is only prepared stays at a computer that is paused, also when its first parts are so long that one that plays would leave: nothing begins elsewhere for a film that nobody watches', async (t) => {
  const { pc, fake } = aFastComputer(t, 'Basic', { fullHd: 6, segmentSeconds: 6 });
  const [d, next] = [device(), title()];
  const plays = await device().plays(title());
  assert.equal((await d.prepares(next)).warm, 'job');
  const prepared = warmSlots.entries()[0].job.spawned;
  assert.deepEqual([where(plays), where(prepared)], ['PC none', 'PC none']);
  pc.is({ paused: true });
  for (const film of [plays, prepared]) {
    const run = runAt(pc, film as Playing);
    for (const n of [0, 1, 2]) await arrives(run, n, `part ${n} from PC`.padEnd(200, '.'));
    await arrives(run, 'ff.m3u8', listOf({ 0: 6, 1: 6, 2: 6 }));
  }
  pass(500);
  assert.deepEqual([where(plays), where(prepared), fake.begun], ['here none', 'PC none', 1]);
  stopSession(plays.id);
  // (Longer than until it is asked again.)
  pass(35_000);
  assert.deepEqual([where(prepared), fake.begun, choicesOf(prepared as Playing).length, prepared.job.info!.notes], ['PC none', 1, 1, undefined]);
});

test('one stream header for each quality in Auto, and the player has asked for nothing yet: what is made at a computer wouldn\'t go with the film, so that stays there when the computer is paused, and finishes there', async (t) => {
  const { pc, fake } = aFastComputer(t, 'Basic');
  const d = device();
  const session = await d.plays(title(), { ...ONE_HEADER, adaptive: true });
  await arrives(runAt(pc, session), 'init.mp4', 'the header'.padEnd(200, '.'));
  await makes(pc, session, 0, 5);
  pc.is({ paused: true });
  await makes(pc, session, 6);
  assert.deepEqual([where(session), runsOf(session), fake.begun], ['PC none', ['run from part 0 (first)'], 0], '28 s are finished, and its player has none of that');
  assert.match(fs.readFileSync(session.job!.segmentPath(0), 'utf8'), /^part 0 from PC/);
  await watches(d, session, 2, 0);
  for (let n = 7; n < 12; n++) {
    pass(15_000);
    await makes(pc, session, n);
  }
  assert.deepEqual([where(session), runsOf(session).length, session.job!.exited, notesOf(session)], ['PC none', 1, false, []]);
});

for (const [what, platform, atSeconds, goesOn] of [
  ['its player has 24 s of the one before: it leaves', 'web', 0, 'here none'],
  ['its player has 12 s of the one before: it stays', 'web', 12, 'PC none'],
  ['nobody knows what its player has of the one before: it stays', 'ios', 0, 'PC none'],
] as const) {
  test(`one stream header for each quality in Auto, the next one has begun at a computer that is paused by now, its header isn't here yet, and ${what}`, async (t) => {
    const { pc } = aFastComputer(t, 'Basic');
    const d = device(platform);
    const session = await d.plays(title(), { ...ONE_HEADER, adaptive: true });
    await arrives(runAt(pc, session), 'init.mp4', 'the header'.padEnd(200, '.'));
    await makes(pc, session, 0, 5);
    await watches(d, session, 5, atSeconds);
    changesQuality(session, 6);
    await makes(pc, session, 6, 9);
    assert.equal(where(session), 'PC none');
    pc.is({ paused: true });
    await makes(pc, session, 10);
    assert.equal(where(session), goesOn);
  });
}

test('two viewers have paused, and so much is finished that nothing is made at the moment: a film leaves a computer that is paused at once, and goes on elsewhere when it is needed; its place there counts for the other one', async (t) => {
  const { pc, fake } = aFastComputer(t, 'Basic', { fullHd: 1.8 });
  const [d, other] = [device(), device()];
  const [session, stays] = [await d.plays(title()), await other.plays(title())];
  for (const [its, film] of [[d, session], [other, stays]] as const) {
    await makes(pc, film, 0, 45);
    await watches(its, film, 0, 0);
    assert.ok(recentLogLines(5000).some((l) => l.includes(`Conversion ${film.job!.id}: paused after part 45 `)));
  }
  pc.is({ paused: true });
  pass(1000);
  assert.deepEqual([where(session), where(stays), fake.begun, notesOf(session)], ['here none', 'PC none', 0, [MOVED]], 'two would be too many here');
  pass(3600_000);
  assert.equal(fake.begun, 0);
  for (let n = 1; n < 27; n++) assert.equal(await d.gets(session, `seg${n}.ts`), 200);
  assert.equal(fake.begun, 0);
  assert.equal(await d.gets(session, 'seg27.ts'), 200);
  assert.deepEqual([fake.begun, runsOf(session).at(-1)], [1, 'run from part 46 (next)']);
});

/** What the dashboard says of who converts this film, from its details. */
const saysWho = ({ id }: Playing) => listSessions().find((s) => s.id === id)!.details!.video!.notes.filter((note) => /^(Hardware|Software|Converted by|Transcoding entry|Moved from)|disconnected/.test(note));
for (const [what, happens, why] of [
  ['is paused', (pc: Helper) => pc.is({ paused: true }), () => MOVED],
  ['says goodbye and is switched off', (pc: Helper) => {
    onWorkerMessage(pc.id, { type: 'goodbye', why: 'shutdown' });
    pc.leaves();
  }, (from: string, to: string) => `${from}: the worker disconnected; continued on ${to}`],
] as const) {
  for (const [way, atPc, here, atOther] of [
    ['Basic', [], [], []],
    ['Automatic', [`Transcoding entry: PC · ${CARD_NAME}`], [], [`Transcoding entry: Other · ${CPU_NAME}`]],
  ] as const) {
    for (const goesTo of ['here', 'Other'] as const) {
      test(`${way}: a viewer has paused, and so much is finished that nothing is made for hours; the computer of the film ${what}: the dashboard names whoever has it now (${goesTo}) at once, and not only when its next run begins`, async (t) => {
        const other = goesTo === 'Other' ? helper(t, 'Other', [processor({ fullHd: 8 })], { use: 'auto' }) : null;
        const { pc, fake } = aFastComputer(t, way, { its: [card({ fullHd: 20 })], others: other ? [other] : [] });
        const d = device();
        const session = await d.plays(title());
        await makes(pc, session, 0, 45);
        await watches(d, session, 0, 0);
        assert.deepEqual(saysWho(session), ['Hardware: NVENC', 'Converted by PC', ...atPc]);
        happens(pc);
        pass(1000);
        const says = goesTo === 'here' ? ['Software (CPU)', ...here, why(`PC · ${CARD_NAME}`, "this server's CPU")] : ['Software (CPU)', 'Converted by Other', ...atOther, why(`PC · ${CARD_NAME}`, `Other · ${CPU_NAME}`)];
        assert.deepEqual([where(session), fake.begun + (other?.runs.length ?? 0)], [`${goesTo} none`, 0]);
        assert.deepEqual(saysWho(session), says);
        for (let n = 1; n < 28; n++) assert.equal(await d.gets(session, `seg${n}.ts`), 200);
        assert.equal(fake.begun + (other?.runs.length ?? 0), 1);
        assert.deepEqual(saysWho(session), says, 'its next run says the same');
      });
    }
  }
}

test('no run is at work, for the viewer has gone back to where much is finished: the film leaves a computer that is paused at once', async (t) => {
  const { pc, fake } = aFastComputer(t, 'Basic');
  const d = device();
  const session = await d.plays(title());
  await makes(pc, session, 0, 29);
  await watches(d, session, 1, 0);
  void d.gets(session, 'seg200.ts').catch(() => {});
  await until('the run there', () => runsOf(session).length === 2);
  await makes(pc, session, 200, 201);
  assert.equal(await d.gets(session, 'seg2.ts'), 200);
  pass(3000);
  assert.deepEqual([where(session), session.job!.exited], ['PC none', true]);
  pc.is({ paused: true });
  pass(1000);
  assert.deepEqual([where(session), encoderLoad(), fake.begun], ['here none', 1, 0]);
});

test('a film whose last part has just been made stays at a computer that is paused: nothing is left to go on with', async (t) => {
  const { pc, fake } = aFastComputer(t, 'Basic');
  const d = device();
  const session = await d.plays(title('movie', { duration_ms: 40_000 }));
  await makes(pc, session, 0, 8);
  await watches(d, session, 2, 0);
  pc.is({ paused: true });
  await makes(pc, session, 9);
  pass(60_000);
  assert.deepEqual([where(session), session.job!.busy, fake.begun, notesOf(session)], ['PC none', false, 0, []]);
});

test('a computer is paused and goes on again before anybody has looked: its films stay', async (t) => {
  const { pc } = aFastComputer(t, 'Basic');
  const session = await wellAhead(pc);
  pc.is({ paused: true });
  pc.is({ paused: false });
  await makes(pc, session, 6, 8);
  assert.deepEqual([where(session), runsOf(session).length], ['PC none', 1]);
});

for (const [what, says, leaves] of [
  ['somebody uses it', { inUse: true }, false], ['somebody uses it, and it is to convert only when nobody does', { inUse: true, onlyWhenUnused: true }, true],
  ['nobody uses it, and only then it is to convert', { onlyWhenUnused: true }, false], ['it runs on battery', { battery: true }, true], ['a game fills its screen', { fullScreen: true }, false],
] as const) {
  test(`a film is at another computer, and ${what}: it ${leaves ? 'goes on elsewhere' : 'stays there'}`, async (t) => {
    const { pc } = aFastComputer(t, 'Basic');
    const session = await wellAhead(pc);
    pc.is(says);
    await makes(pc, session, 6);
    assert.equal(where(session), leaves ? 'here none' : 'PC none');
  });
}

for (const way of WAYS) {
  test(`${way}: two computers are paused, and nobody else has room for a film: as soon as one of them goes on again it gets the film, after the next part`, async (t) => {
    const other = helper(t, 'Other', [processor({ fullHd: 1.2 })], { use: 'auto' });
    const { pc } = aFastComputer(t, way, { others: [other], maxConcurrent: 1 });
    const session = await wellAhead(pc);
    filmsHere(t, 1);
    for (const one of [pc, other]) one.is({ paused: true });
    await makes(pc, session, 6);
    assert.equal(where(session), 'PC none');
    other.is({ paused: false });
    pass(1000);
    assert.equal(where(session), 'PC none');
    await makes(pc, session, 7);
    assert.deepEqual([where(session), notesOf(session), other.runs.length], ['Other none', [MOVED], 1]);
  });

  test(`${way}: a computer with a film in Auto is paused: the quality that plays goes on elsewhere, and the next one begins there too; one that the player has left finishes where it is`, async (t) => {
    const { pc } = aFastComputer(t, way);
    const session = await wellAhead(pc, { adaptive: true });
    const left = { ...session, job: session.job! };
    // (Somebody still waits for a part of it.)
    void session.abr!.segment(session.abr!.activeId, 7).catch(() => {});
    changesQuality(session);
    assert.deepEqual([where(session), where(left)], ['PC none', 'PC none']);
    await makes(pc, session, 0, 5);
    pc.is({ paused: true });
    await makes(pc, left, 6);
    assert.deepEqual([where(left), left.job.exited], ['PC none', false]);
    await makes(pc, session, 6);
    assert.deepEqual([where(session), notesOf(session), where(left)], ['here none', [MOVED], 'PC none']);
    changesQuality(session);
    assert.equal(where(session), 'here none');
  });
}

for (const [what, seconds, begins] of [['whole', 4, 7], ['cut short, for the converter there has ended in the middle of it', 1.5, 6], ['lost', null, 7]] as const) {
  test(`a film leaves a computer that is paused right after a part, whose list comes a moment later and says how long that is: it is ${what}`, async (t) => {
    const { pc } = aFastComputer(t, 'Basic');
    // (Here nothing comes after that part, which would show that it is whole.)
    fakeConverter(() => ({ FAKE_HANG_AT: 7 }));
    const d = device();
    const session = await wellAhead(pc, {}, d);
    const run = runAt(pc, session);
    pc.is({ paused: true });
    await arrives(run, 6, 'part 6 from PC'.padEnd(200, '.'));
    pass(500);
    assert.equal(where(session), 'PC none', 'for a moment nobody can say whether that part is whole');
    if (seconds === null) pass(1000);
    else {
      await arrives(run, 'ff.m3u8', listUpTo(run, 6, seconds));
      pass(500);
    }
    assert.deepEqual([where(session), runsOf(session).at(-1)], ['here none', `run from part ${begins} (next)`]);
    let got = 0;
    void d.gets(session, 'seg6.ts').then((status) => (got = status));
    await until('the part, without any time passing', () => got === 200);
  });
}

test('a run at a computer that is paused has just failed, for want of its film: that goes on elsewhere at once, for what has failed there says nothing about it', async (t) => {
  const { pc, fake } = aFastComputer(t, 'Basic');
  const session = await wellAhead(pc);
  pc.fails('Stream map \'0:v:0\' matches no streams.');
  pass(500);
  assert.deepEqual([where(session), session.job!.exited], ['PC none', true], 'it is tried again there when somebody waits for a part');
  pc.is({ paused: true });
  pass(500);
  assert.deepEqual([where(session), runsOf(session).at(-1), fake.begun, session.job!.info!.hwFallback], ['here none', 'run from part 6 (next)', 1, null]);
});

test('a film stands still in the middle of a part, for another one that has just begun beside it: it leaves a computer that is paused at once', async (t) => {
  const { pc } = aFastComputer(t, 'Basic');
  const session = await wellAhead(pc);
  pass(2000);
  await device().plays(title());
  pass(500);
  assert.ok(recentLogLines(5000).some((l) => l.includes(`Room: ${session.job!.id} is held for`)));
  pc.is({ paused: true });
  pass(500);
  assert.deepEqual([where(session), runsOf(session).at(-1)], ['here none', 'run from part 6 (next)']);
});

/* ---------------------------------- a conversion of unknown length ---------------------------------- */

test('a list: nobody knows how long a film is, and its computer is gone: it goes past that computer\'s other entry at once', async (t) => {
  fakeConverter();
  const pc = helper(t, 'PC', [card({ fullHd: 20 }), processor({ fullHd: 5 })]);
  thisServer(t, [processor()], { segmentSeconds: 4, ...list('priority', { id: 'card', workerId: pc.id }, { id: 'cpu', workerId: pc.id, ...CPU }) });
  const session = await device().plays(title('movie', { duration_ms: null }));
  assert.equal(where(session), 'PC nvenc');
  pc.leaves();
  assert.equal(where(session), 'here none');
  assert.match(session.job!.info!.hwFallback!, /^PC · NVIDIA .*continued on this server's CPU$/);
});

for (const [what, happens] of [['is away', (pc: Helper) => pc.leaves()], ['is paused', (pc: Helper) => pc.is({ paused: true })], ['is never to help', (pc: Helper) => void setUse(pc.id, 'never')]] as const) {
  test(`a list: nobody knows how long a film is, its computer's converter fails, and the next one ${what} by now: it goes past that`, async (t) => {
    fakeConverter();
    const [first, second, third] = processors(t, { First: 5, Second: 5, Third: 5 });
    const entries = [first, second, third].map((pc, i) => ({ id: `pc-${i}`, workerId: pc.id, ...CPU }));
    thisServer(t, [processor()], { segmentSeconds: 4, ...list('priority', ...entries) });
    const session = await device().plays(title('movie', { duration_ms: null }));
    assert.equal(where(session), 'First none');
    happens(second);
    first.fails('Conversion failed!');
    assert.deepEqual([where(session), second.runs.length, third.runs.length], ['Third none', 0, 1]);
    assert.match(session.job!.info!.hwFallback!, /^First · .*continued on Third/);
  });
}
