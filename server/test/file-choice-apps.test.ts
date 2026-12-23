// The apps against the real server, for a 4K film with an equal 1080p copy whose tracks have other numbers. First the web
// player's own request and answer code (web/src/player) through an evening: file, sound and subtitle after every step.
// Then what the apps of 1.0.56 send: they get the main file, as ever.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { DeviceProfile, Item, PlaybackInfo, PlaybackRequest } from '@mediamax/shared';
import type { FileKind } from '../../web/src/player/fileFollow.ts';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { authenticate, createUser, issueToken, updateMe } = await import('../src/services/auth.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { listSessions, startPlayback, stopAllSessions } = await import('../src/services/playback.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { diskCheck } = await import('../src/util/onDisk.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { buildApp } = await import('../src/app.ts');
const { fileFields, fileTracks, newFollow } = await import('../../web/src/player/fileFollow.ts');
const { answerOf, kindOver, linkedTracks, subtitleAfterChange, tracksAfter } = await import('../../web/src/player/filmStart.ts');
const { buildCastRequest, buildPlaybackRequest, warmStartMs } = await import('../../web/src/player/warmupCore.ts');
const { castDeviceProfile } = await import('../../web/src/player/cast.ts');

/* ----------------------------------- the film ----------------------------------- */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-apps-'));
const now = new Date().toISOString();
const LENGTH = 600_000;
db.insert('libraries', { id: 'apps-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
freeSpace.bytes = () => 1024 ** 4;

const sound = (index: number, language: string) => ({ index, codec: 'aac', language, title: null, channels: 2, default: language === 'eng', formatLabel: 'AAC' });
const text = (index: number, language: string) => ({ index, codec: 'subrip', language, title: null, default: false, forced: false, external: false });
const HDR10 = { hdrFormat: 'hdr10', fallback: 'hdr10', label: 'HDR10', bitDepth: 10, colorTransfer: 'smpte2084', frameRate: 24, dolbyVision: null };

// The copy is a real film (French sound first): another sound track than its default one has to be repackaged.
const copyFile = path.join(root, 'copy.mp4');
const made = spawnSync(config.ffmpeg, [
  '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=s=64x36:r=5:d=${LENGTH / 1000}`, '-f', 'lavfi', '-i', `anullsrc=r=8000:cl=mono:d=${LENGTH / 1000}`,
  '-map', '0:v', '-map', '1:a', '-map', '1:a', '-metadata:s:a:0', 'language=fre', '-metadata:s:a:1', 'language=eng',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '10', '-c:a', 'aac', copyFile,
]);
assert.equal(made.status, 0, String(made.stderr));

let films = 0;
/** A film with the files `<id>-4k` (the main one) and `<id>-hd`. */
function film() {
  const id = `apps-${++films}`;
  db.insert('items', { id, library_id: 'apps-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: LENGTH, added_at: now, updated_at: now });
  const file = (key: string, name: string, columns: object) => {
    const at = path.join(root, id, name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    if (key === 'hd') fs.copyFileSync(copyFile, at);
    else fs.writeFileSync(at, 'never read: a conversion answers before it has a picture');
    db.insert('media', { id: `${id}-${key}`, item_id: id, path: at, duration_ms: LENGTH, size: 5 * 1024 ** 3, mtime: 1, probed_at: now, ...columns });
  };
  file('4k', 'Film.2020.2160p.BluRay.x265-ONE.mkv', {
    container: 'mkv', bitrate: 60_000, width: 3840, height: 2160, video_codec: 'hevc', hdr: 1, video_range: JSON.stringify(HDR10),
    audio: JSON.stringify([sound(1, 'eng'), sound(2, 'fre')]), subs: JSON.stringify([text(3, 'eng'), text(4, 'fre')]),
  });
  file('hd', 'Film.2020.1080p.WEB-DL.x264-TWO.mp4', {
    container: 'mp4', bitrate: 6_000, width: 1920, height: 1080, video_codec: 'h264', hdr: 0, video_range: 'null',
    audio: JSON.stringify([sound(1, 'fre'), sound(2, 'eng')]), subs: JSON.stringify([text(3, 'fre'), text(4, 'eng')]),
  });
  return { id, uhd: `${id}-4k`, hd: `${id}-hd` };
}

/* ----------------------------------- the server --------------------------------- */

// English subtitles are always wanted.
const user = await createUser({ username: 'apps-user', password: 'pw-123456', isAdmin: true });
await updateMe(user.id, { preferences: { subtitleLanguage: 'en', subtitleMode: 'always' } });
const tok = issueToken(user.id, { deviceId: 'apps-web', deviceName: 'Browser', platform: 'web' }).token;
setJellyfinEnabled(true, user);
updateSettings({ openSubtitles: { ...getSettings().openSubtitles, apiKey: 'os-key' } });
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});
/** As the web app's http client: an answer that isn't one is an error. */
async function call<T>(method: 'GET' | 'POST' | 'DELETE', url: string, body?: object): Promise<T> {
  const r = await app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${tok}` }, ...(body ? { payload: body } : {}) });
  if (r.statusCode >= 400) throw Object.assign(new Error(r.body), { code: r.json().error });
  return r.json();
}
const askToPlay = (itemId: string, body: PlaybackRequest) => call<PlaybackInfo>('POST', `/playback/${itemId}`, body);

/* ------------------------------- the web player's evening ------------------------------ */

/** An H.264 browser with a 4K screen. */
const browser = (maxBitrate: number | null): DeviceProfile =>
  ({ maxBitrate, maxWidth: 3840, maxOutputHeight: 2160, videoCodecs: ['h264'], audioCodecs: ['aac', 'mp3'], containers: ['mp4', 'm4v', 'mov'], supportsHls: true });

const nameOf = (tracks: { index: number; language?: string | null }[], index: number | null | undefined) =>
  index === null ? 'off' : tracks.find((t) => t.index === index)?.language ?? `no track ${index}`;

/** What VideoPlayer.tsx does with a request and its answer, without the video. */
class Player {
  follow = newFollow();
  maxBitrate: number | null = null;
  info!: PlaybackInfo;
  subtitle: number | null | undefined;
  constructor(readonly itemId: string) {}

  body(kind: FileKind, startMs: number) {
    const auto = this.maxBitrate == null;
    return buildPlaybackRequest({ startMs, file: fileFields(this.follow, kind), burn: false, maxBitrate: this.maxBitrate, auto, kbps: auto ? 200_000 : null, profile: browser, comforts: {} });
  }
  async ask(body: PlaybackRequest) {
    this.info = await askToPlay(this.itemId, body);
    const shown = tracksAfter(this.follow, this.info, false);
    this.follow = shown.follow;
    this.subtitle = shown.subtitle;
    return [this.info.mediaId, nameOf(this.info.audioStreams, shown.audio), nameOf(this.info.subtitles, shown.subtitle)];
  }
  play = (startMs = 0) => this.ask(this.body('start', startMs));
  skip = (startMs: number) => this.ask(this.body('carry', startMs));
  quality(maxBitrate: number | null, startMs: number) {
    this.maxBitrate = maxBitrate;
    return this.play(startMs);
  }
  cast = (startMs: number) => this.ask(buildCastRequest({ startMs, file: fileFields(this.follow, 'start'), burn: false, deviceProfile: castDeviceProfile(this.maxBitrate) }));
}

/** OpenSubtitles, for as long as `run` takes. */
async function withOpenSubtitles<T>(run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === 'files.example') return new Response('1\n00:00:01,000 --> 00:00:02,000\nHello\n');
    if (url.host === 'api.opensubtitles.com' && url.pathname.endsWith('/download')) return Response.json({ link: 'https://files.example/1.srt' });
    return real(input, init);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

test('an evening with one film: file, sound and subtitle after every step', async () => {
  const { id, uhd, hd } = film();
  const p = new Player(id);
  assert.deepEqual(await p.play(), [hd, 'eng', 'eng'], 'Play');
  assert.equal(p.info.method, 'direct');
  assert.deepEqual(await p.skip(60_000), [hd, 'eng', 'eng'], 'skip');

  p.follow = fileTracks(p.follow, { audio: p.info.audioStreams.find((a) => a.language === 'fre')!.index });
  assert.deepEqual(await p.skip(60_000), [hd, 'fre', 'eng'], 'French sound');

  // Off: the player draws the subtitles itself, so nothing is sent until the next request.
  p.follow = fileTracks(p.follow, { subtitle: null });
  assert.deepEqual(await p.quality(40_000, 70_000), [uhd, 'fre', 'off'], '40 Mbps by hand is 4K');
  assert.equal(p.info.method, 'transcode');
  assert.deepEqual(await p.skip(120_000), [uhd, 'fre', 'off'], 'skip');
  // The error screen's button carries on with the file; the same quality picked in the menu may take another one.
  p.maxBitrate = 8_000;
  assert.deepEqual(await p.skip(120_000), [uhd, 'fre', 'off'], 'Try lower quality');
  assert.deepEqual(await p.quality(8_000, 130_000), [hd, 'fre', 'off'], '8 Mbps by hand');

  assert.deepEqual(await p.cast(140_000), [hd, 'fre', 'off'], 'on a Cast device');
  assert.deepEqual(await p.play(150_000), [hd, 'fre', 'off'], 'back from it');

  stopAllSessions();
  assert.deepEqual(await p.skip(160_000), [hd, 'fre', 'off'], 'a dropped session');

  const before = await call<Item>('GET', `/items/${id}`);
  const updated = await withOpenSubtitles(() => call<Item>('POST', `/items/${id}/subtitles/download`, { fileId: '11', language: 'en', mediaId: p.info.mediaId }));
  const added = subtitleAfterChange(before.media, updated.media, p.info.mediaId, null);
  assert.ok(added, 'in the list of the file that plays');
  assert.equal(subtitleAfterChange(before.media, updated.media, uhd, null), undefined, 'and only there');
  p.follow = fileTracks(p.follow, { subtitle: added });
  assert.deepEqual(await p.skip(170_000), [hd, 'fre', 'eng'], 'a downloaded subtitle');
  assert.equal(p.info.subtitleIndex, added);
  assert.equal(p.subtitle, added);

  await call('POST', `/playback/sessions/${p.info.sessionId}/progress`, { positionMs: 180_000, durationMs: LENGTH, state: 'stopped' });
  db.run('DELETE FROM media WHERE id = ?', hd);
  // Its numbers mean nothing in another file: the viewer's settings choose.
  assert.deepEqual(await p.skip(180_000), [uhd, 'eng', 'eng'], 'the copy deleted meanwhile');
  assert.deepEqual(await p.skip(190_000), [uhd, 'eng', 'eng'], 'and the next skip');

  const nextDay = new Player(id);
  const resume = warmStartMs(await call<Item>('GET', `/items/${id}`));
  assert.equal(resume, 180_000);
  assert.deepEqual(await nextDay.play(resume), [uhd, 'eng', 'eng'], 'resume next day');
  assert.equal(nextDay.info.startMs, resume);
});

test('tracks picked on the title page are found in the copy', async () => {
  const { id, hd } = film();
  const listed = (await call<Item>('GET', `/items/${id}`)).media![0];
  const p = new Player(id);
  p.follow = linkedTracks(listed, '2', '4');
  assert.deepEqual(await p.play(), [hd, 'fre', 'fre']);
  p.follow = linkedTracks(listed, null, 'off');
  assert.deepEqual(await p.play(), [hd, 'eng', 'off']);
});

test('a skip while the server still chooses a file for the new quality', async () => {
  const { id, uhd, hd } = film();
  const p = new Player(id);
  assert.deepEqual(await p.play(), [hd, 'eng', 'eng']);

  // The copy's disk is slow to answer.
  let wake!: () => void;
  const awake = new Promise<void>((resolve) => (wake = resolve));
  let looked!: () => void;
  const looking = new Promise<void>((resolve) => (looked = resolve));
  const stat = diskCheck.stat;
  const copy = db.get<{ path: string }>('SELECT path FROM media WHERE id = ?', hd)!.path;
  diskCheck.stat = (file) => (file === copy ? (looked(), awake.then(() => stat(file))) : stat(file));
  try {
    const ended: string[] = [];
    const errors: string[] = [];
    let latest = 1;
    // Not over HTTP, so that the second start is there before the disk answers the first.
    const ask = (n: number, body: PlaybackRequest) => answerOf(startPlayback(authenticate(tok)!, id, body, '127.0.0.1').catch((e) => {
      errors.push(e.code);
      throw e;
    }), () => n !== latest, (sessionId) => ended.push(sessionId));

    p.maxBitrate = 40_000;
    const quality = ask(1, p.body('start', 70_000));
    await looking;
    latest = 2;
    const skip = ask(2, p.body(kindOver('start', 'carry'), 90_000));
    wake();
    assert.equal(await quality, null, 'no error on the screen');
    assert.deepEqual(errors, ['stream_failed'], 'though the server refused it');
    const pi = (await skip)!;
    assert.equal(pi.mediaId, uhd, 'the quality picked before the skip');
    assert.equal(pi.startMs, 90_000);
    assert.deepEqual(ended, []);
    assert.deepEqual(listSessions().map((s) => s.id), [pi.sessionId]);
  } finally {
    diskCheck.stat = stat;
  }
});

/* ------------------------------- the apps of 1.0.56 ------------------------------ */

const NEW_FIELDS = ['audioIndex', 'subtitleIndex', 'mainFile'];
/** Exactly these bodies, whether the copy would do or not: the file they name, else the main one. */
const oldApp = async (body: (f: ReturnType<typeof film>) => object, playing: 'uhd' | 'hd' = 'uhd') => {
  const f = film();
  const pi = await askToPlay(f.id, body(f));
  assert.equal(pi.mediaId, f[playing]);
  for (const field of NEW_FIELDS) assert.ok(!(field in pi), field);
  stopAllSessions();
  return pi;
};

test('web player of 1.0.56', async () => {
  const web = { startMs: 0, deviceProfile: browser(null), subtitleFormats: ['srt', 'vtt', 'ass', 'pgs'], adaptive: true, measuredBandwidth: 200_000 };
  assert.equal((await oldApp(() => web)).method, 'transcode');
  const french = await oldApp(() => ({ ...web, startMs: 60_000, audioStreamIndex: 2 }));
  assert.equal(nameOf(french.audioStreams, 2), 'fre');
  await oldApp(() => ({ ...web, adaptive: undefined, measuredBandwidth: undefined, deviceProfile: browser(8_000) }));
  await oldApp(() => ({ ...web, subtitleStreamIndex: 4, burnSubtitles: true }));
  await oldApp(() => ({ startMs: 0, deviceProfile: castDeviceProfile(null) }));
});

test('phone app 1.0.49', async () => {
  const phone = {
    startMs: 0, subtitleStreamIndex: null, subtitleFormats: ['srt', 'vtt', 'ass'], adaptive: true, measuredBandwidth: 200_000,
    deviceProfile: { maxBitrate: null, maxWidth: 1920, videoCodecs: ['h264'], audioCodecs: ['aac', 'ac3', 'eac3', 'mp3', 'alac', 'flac'], containers: ['mp4', 'm4v', 'mov'], supportsHls: true },
  };
  await oldApp(() => phone);
  await oldApp(() => ({ ...phone, audioStreamIndex: 2 }));
  // A version picked on the title page.
  assert.equal((await oldApp((f) => ({ ...phone, mediaId: f.hd }), 'hd')).method, 'direct');
});

test('Roku channel', async () => {
  // As in roku.test.ts: an HD model without HEVC.
  const deviceProfile = {
    maxWidth: 1920, maxHeight: 1080, videoCodecs: ['h264'], tenBitCodecs: [], audioCodecs: ['aac', 'mp3', 'ac3'], audioPassthrough: ['ac3'],
    maxAudioChannels: 2, multichannelAudioCodecs: ['ac3'], containers: ['mp4', 'm4v', 'mov', 'mkv', 'mp3', 'm4a', 'aac', 'flac'],
    supportsHls: true, canSelectAudioTrack: false, videoRange: { hdr10: false, hdr10Plus: false, hlg: false, dolbyVision: false, hdrDisplay: false }, player: 'roku',
  };
  const roku = { startMs: 0, deviceProfile, subtitleFormats: ['vtt', 'srt'], adaptive: true };
  await oldApp(() => roku);
  await oldApp(() => ({ ...roku, audioStreamIndex: 2, forceTranscode: true }));
});

test('Jellyfin apps', async () => {
  const { id, uhd } = film();
  const DeviceProfile = {
    DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4,m4v', VideoCodec: 'h264', AudioCodec: 'aac' }],
    TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
  };
  const r = await app.inject({ method: 'POST', url: `/jellyfin/Items/${toGuid('item', id)}/PlaybackInfo`, headers: { 'x-emby-token': tok }, payload: { DeviceProfile } });
  assert.equal(r.statusCode, 200, r.body);
  const [source] = r.json().MediaSources;
  assert.equal(source.Id, toGuid('media', uhd));
  assert.equal(source.SupportsDirectPlay, false);
});
