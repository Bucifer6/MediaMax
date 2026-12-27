// The apps against the real server, for a 4K film with an equal 1080p copy whose tracks have other numbers. First the web
// player's own request and answer code (web/src/player) through an evening: file, sound and subtitle after every step.
// Then the phone and TV app's (apps/mobile/src/player), and what the apps of 1.0.56 send: they get the main file, as ever.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { DeviceProfile, HomeRow, Item, PlaybackInfo, PlaybackPrepareResult, PlaybackRequest, SubtitleDownloadAnswer } from '@mediamax/shared';
import type { FileKind } from '../../web/src/player/fileFollow.ts';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { authenticate, createUser, issueToken, updateMe } = await import('../src/services/auth.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { listSessions, startPlayback, stopAllSessions, warmSlots } = await import('../src/services/playback.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { diskCheck } = await import('../src/util/onDisk.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { buildApp } = await import('../src/app.ts');
const { fileFailed, fileFields, fileGone, fileShown, fileTracks, mainLeft, newFollow } = await import('../../web/src/player/fileFollow.ts');
const { answerOf, kindOver, linkedTracks, streamHas, subtitleRestarts, subtitlesChanged, tracksAfter } = await import('../../web/src/player/filmStart.ts');
const { copyCutOff, fileAfter, mainAbove, stepKind, subtitleLost } = await import('../../web/src/player/mainStep.ts');
const { SUBTITLE_FORMATS, buildCastRequest, buildPlaybackRequest, warmStartMs } = await import('../../web/src/player/warmupCore.ts');
const { castDeviceProfile } = await import('../../web/src/player/cast.ts');
const { DRAWN_SUBTITLES, castPlaybackBody, videoPlaybackBody } = await import('../../apps/mobile/src/player/playbackBody.ts');
const { failureAction } = await import('../../apps/mobile/src/player/failurePolicy.ts');

/* ----------------------------------- the film ----------------------------------- */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-apps-'));
const now = new Date().toISOString();
const LENGTH = 600_000;
db.insert('libraries', { id: 'apps-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
freeSpace.bytes = () => 1024 ** 4;

const sound = (index: number, language: string) => ({ index, codec: 'aac', language, title: null, channels: 2, default: language === 'eng', formatLabel: 'AAC' });
const text = (index: number, language: string, codec = 'subrip') => ({ index, codec, language, title: null, default: false, forced: false, external: false });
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
    audio: JSON.stringify([sound(1, 'eng'), sound(2, 'fre')]), subs: JSON.stringify([text(3, 'eng'), text(4, 'fre'), text(5, 'ger', 'dvd_subtitle')]),
  });
  file('hd', 'Film.2020.1080p.WEB-DL.x264-TWO.mp4', {
    container: 'mp4', bitrate: 6_000, width: 1920, height: 1080, video_codec: 'h264', hdr: 0, video_range: 'null',
    audio: JSON.stringify([sound(1, 'fre'), sound(2, 'eng')]), subs: JSON.stringify([text(3, 'fre'), text(4, 'eng'), text(5, 'ger', 'dvd_subtitle')]),
  });
  return { id, uhd: `${id}-4k`, hd: `${id}-hd` };
}

// The files are as the last scan found them, with the size and date of their rows: one that has changed since would be read again.
const statFile = diskCheck.stat;
diskCheck.stat = async (file) => {
  const { size, mtime } = db.get('SELECT size, mtime FROM media WHERE path = ?', file)!;
  return Object.assign(await statFile(file), { size, mtimeMs: mtime });
};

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
  /** What the connection was measured at. */
  kbps = 200_000;
  info!: PlaybackInfo;
  subtitle: number | null | undefined;
  item!: Item;
  constructor(readonly itemId: string) {}

  body(kind: FileKind, startMs: number | undefined, burn = false): PlaybackRequest {
    const auto = this.maxBitrate == null;
    return buildPlaybackRequest({ startMs, file: fileFields(this.follow, kind), burn, maxBitrate: this.maxBitrate, auto, kbps: auto ? this.kbps : null, profile: browser, comforts: {} });
  }
  async ask(body: PlaybackRequest) {
    this.info = await askToPlay(this.itemId, body);
    const shown = tracksAfter(this.follow, this.info, !!body.burnSubtitles);
    this.follow = shown.follow;
    this.subtitle = shown.subtitle;
    const subtitle = shown.burned ? `${nameOf(this.info.burnInSubtitles!, shown.subtitle)} in the picture` : nameOf(this.info.subtitles, shown.subtitle);
    return [this.info.mediaId, nameOf(this.info.audioStreams, shown.audio), subtitle];
  }
  play = (startMs = 0, burn = false) => this.ask(this.body('start', startMs, burn));
  skip = (startMs: number, burn = false) => this.ask(this.body('carry', startMs, burn));
  quality(maxBitrate: number | null, startMs: number) {
    this.maxBitrate = maxBitrate;
    return this.play(startMs);
  }
  cast = (startMs: number, kind: FileKind = 'start') => this.ask(buildCastRequest({ startMs, file: fileFields(this.follow, kind), burn: false, deviceProfile: castDeviceProfile(this.maxBitrate) }));
  /** A download or delete in the file that played when it was asked for (`mediaId`) is done. */
  async changed(updated: SubtitleDownloadAnswer, mediaId: string) {
    const change = subtitlesChanged(this.follow, false, this.item.media, updated.media, mediaId, updated.addedSubtitle);
    this.item = updated;
    if (!change) return null;
    this.follow = change.follow;
    return (await this.skip(60_000)).at(-1);
  }
  download = (fileId: string, language: string, mediaId = this.info.mediaId!) => withOpenSubtitles(() => call<SubtitleDownloadAnswer>('POST', `/items/${this.itemId}/subtitles/download`, { fileId, language, mediaId }));
  remove = (index: number, mediaId = this.info.mediaId!) => call<Item>('DELETE', `/items/${this.itemId}/subtitles/${index}?mediaId=${mediaId}`);

  /** The browser keeps a subtitle it has loaded for as long as its address is the same. */
  private readonly loaded = new Map<string, string>();
  async onScreen() {
    const track = this.info.subtitles.find((t) => t.index === this.subtitle);
    if (!track) return null;
    if (!this.loaded.has(track.rawUrl!)) this.loaded.set(track.rawUrl!, await subtitleText(track.rawUrl!));
    return this.loaded.get(track.rawUrl!);
  }
}
const subtitleText = async (url: string) => (await app.inject({ method: 'GET', url })).body.split('\n')[2];

/** OpenSubtitles, for as long as `run` takes. The text of every file says which one it is. */
let release = 1;
async function withOpenSubtitles<T>(run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === 'files.example') return new Response(`1\n00:00:01,000 --> 00:00:02,000\nFile ${url.pathname.slice(1)} release ${release}\n`);
    if (url.host === 'api.opensubtitles.com' && url.pathname.endsWith('/download')) return Response.json({ link: `https://files.example/${JSON.parse(String(init?.body)).file_id}` });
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

  p.item = await call<Item>('GET', `/items/${id}`);
  assert.equal(await p.changed(await p.download('11', 'en'), hd), 'eng', 'a downloaded subtitle');
  assert.equal(p.info.subtitleIndex, 2000);
  assert.deepEqual(await p.skip(170_000), [hd, 'fre', 'eng']);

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
  p.follow = linkedTracks(listed, '2', '4', SUBTITLE_FORMATS).follow;
  assert.deepEqual(await p.play(), [hd, 'fre', 'fre']);
  p.follow = linkedTracks(listed, null, 'off', SUBTITLE_FORMATS).follow;
  assert.deepEqual(await p.play(), [hd, 'eng', 'off']);
});

test('a picture subtitle picked on the title page is in the picture from the first start', async () => {
  const { id, hd } = film();
  // Another number in the copy.
  const own = [text(3, 'fre'), text(4, 'eng'), text(6, 'spa', 'dvd_subtitle'), text(7, 'ger', 'dvd_subtitle')];
  db.run('UPDATE media SET subs = ? WHERE id = ?', JSON.stringify(own), hd);
  const listed = (await call<Item>('GET', `/items/${id}`)).media![0];
  const p = new Player(id);
  p.maxBitrate = 2_000;
  // The title page has a start prepared as soon as it opens, when nothing is picked yet: the server drops it.
  assert.equal((await call<PlaybackPrepareResult>('POST', `/playback/${id}/prepare`, p.body('start', 0))).warm, 'job');
  assert.equal(warmSlots.size, 1);
  const { follow, burn } = linkedTracks(listed, null, '5', SUBTITLE_FORMATS);
  p.follow = follow;
  assert.deepEqual(await p.play(0, burn), [hd, 'eng', 'ger in the picture']);
  assert.equal(p.info.subtitleIndex, 7);
  assert.equal(p.info.method, 'transcode');
  assert.equal(warmSlots.size, 0);
  assert.deepEqual(await p.skip(60_000, true), [hd, 'eng', 'ger in the picture']);

  // Nothing picked: what was prepared is what Play asks for.
  const other = new Player(id);
  const prepared = other.body('start', 0);
  const nothing = linkedTracks(listed, null, null, SUBTITLE_FORMATS);
  other.follow = nothing.follow;
  assert.deepEqual(other.body('start', 0, nothing.burn), prepared);
  assert.deepEqual(await other.play(0, nothing.burn), [hd, 'eng', 'eng']);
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

test('Auto goes up to the main file, with what the viewer picks on the way', async () => {
  const { id, uhd, hd } = film();
  // A main file that this browser plays, once the connection is fast enough. Dutch is only in the copy.
  fs.copyFileSync(copyFile, db.get<{ path: string }>('SELECT path FROM media WHERE id = ?', uhd)!.path);
  db.run("UPDATE media SET container = 'mp4', video_codec = 'h264', hdr = 0, video_range = 'null', subs = ? WHERE id = ?", JSON.stringify([text(3, 'eng'), text(4, 'fre')]), uhd);
  db.run('UPDATE media SET subs = ? WHERE id = ?', JSON.stringify([text(3, 'fre'), text(4, 'eng'), text(5, 'dut')]), hd);
  const p = new Player(id);
  let latest = 0;
  const ask = (sent: Promise<PlaybackInfo>) => {
    const n = ++latest;
    return answerOf(sent, () => n !== latest, () => {});
  };
  const up = stepKind('main');
  p.kbps = 30_000;
  assert.deepEqual(await p.play(60_000), [hd, 'eng', 'eng']);
  assert.equal(mainAbove(p.follow, p.info), 60_000);

  p.kbps = 200_000;
  // Its answer is still on its way when the viewer picks another subtitle.
  let arrive!: () => void;
  const late = await askToPlay(id, p.body(up, 70_000));
  const overtaken = ask(new Promise<void>((resolve) => (arrive = resolve)).then(() => late));
  const french = p.info.subtitles.find((s) => s.language === 'fre')!.index;
  p.follow = fileTracks(p.follow, { subtitle: french });
  const second = ask(askToPlay(id, p.body(up, 70_000)));
  arrive();
  assert.equal(await overtaken, null);
  assert.equal(nameOf(late.subtitles, late.subtitleIndex), 'eng', 'it would have put the English one back');
  const answer = (await second)!;
  assert.deepEqual([answer.mediaId, nameOf(answer.subtitles, answer.subtitleIndex)], [uhd, 'fre']);

  // Another sound makes a new stream of the copy at once; the next step up has it too.
  p.follow = fileTracks(p.follow, { audio: p.info.audioStreams.find((a) => a.language === 'fre')!.index });
  p.kbps = 30_000;
  assert.deepEqual(await p.skip(80_000), [hd, 'fre', 'fre']);
  const { subtitles } = p.info;
  p.kbps = 200_000;

  // The player draws a subtitle itself, so the server learns of Dutch with the step up.
  p.follow = fileTracks(p.follow, { subtitle: subtitles.find((s) => s.language === 'dut')!.index });
  const without = await askToPlay(id, p.body(up, 90_000));
  assert.equal(without.mediaId, uhd);
  assert.equal(subtitleLost(p.follow.subtitle, subtitles, without), true);
  assert.deepEqual(await p.skip(90_000), [hd, 'fre', 'dut'], 'the copy carries on');

  p.follow = fileTracks(p.follow, { subtitle: french });
  const copy = p.follow.playing;
  assert.deepEqual(await p.ask(p.body(up, 100_000)), [uhd, 'fre', 'fre']);
  assert.equal(p.info.method, 'remux');
  assert.equal(mainAbove(p.follow, p.info), null, 'nothing above it');
  assert.equal(subtitleLost(french, subtitles, p.info), false);

  // The main file can't be played after all: the copy again. Until it is there, the menu lists the main file's tracks.
  p.follow = fileAfter(p.follow, uhd, copy)!;
  p.follow = fileTracks(p.follow, { audio: p.info.audioStreams.find((a) => a.language === 'eng')!.index });
  assert.deepEqual(await p.skip(110_000), [hd, 'eng', 'fre'], 'English sound picked meanwhile');
  assert.deepEqual(await p.skip(120_000), [hd, 'eng', 'fre']);
});

test('a copy that can\'t be played: a subtitle picked, or Off, before the main file is there', async () => {
  for (const [picked, language] of [[3, 'fre'], [null, 'off']] as const) {
    const { id, uhd, hd } = film();
    const p = new Player(id);
    assert.deepEqual(await p.play(60_000), [hd, 'eng', 'eng']);
    let latest = 0;
    const ask = (kind: FileKind) => {
      const n = ++latest;
      return answerOf(askToPlay(id, p.body(kind, 60_000)), () => n !== latest, () => {});
    };
    p.follow = fileAfter(p.follow, hd, null)!;
    const first = ask('carry');
    p.follow = fileTracks(p.follow, { subtitle: picked });
    const again = subtitleRestarts(p.follow, false, false, 'carry', false);
    assert.equal(again, 'carry');
    const answer = (await ask(again))!;
    assert.equal(await first, null);
    assert.deepEqual([answer.mediaId, nameOf(answer.subtitles, answer.subtitleIndex)], [uhd, language]);
  }
});

test('the main file can\'t be repackaged: the stream of the copy has ended by then, and is there again when asked for', async () => {
  const { id, uhd, hd } = film();
  // By what is known of it this browser plays it, but nothing in it can be read.
  db.run("UPDATE media SET video_codec = 'h264', hdr = 0, video_range = 'null' WHERE id = ?", uhd);
  const p = new Player(id);
  p.kbps = 30_000;
  await p.play(60_000);
  p.follow = fileTracks(p.follow, { audio: 1 });
  assert.deepEqual(await p.skip(60_000), [hd, 'fre', 'eng']);
  assert.equal(p.info.method, 'remux');
  const playlist = async () => (await app.inject({ method: 'GET', url: p.info.url })).statusCode;
  assert.equal(await playlist(), 200);

  p.kbps = 200_000;
  assert.equal(mainAbove(p.follow, p.info), 60_000);
  const code = await askToPlay(id, p.body(stepKind('main'), 70_000)).then(() => null, (e) => e.code);
  assert.equal(copyCutOff(code), true, String(code));
  assert.equal(await playlist(), 404);
  assert.deepEqual(await p.skip(70_000), [hd, 'fre', 'eng']);
  assert.equal(await playlist(), 200);
});

test('subtitles downloaded and deleted: the text on screen, though the numbers of the others shift', async () => {
  const { id, hd } = film();
  const p = new Player(id);
  p.item = await call<Item>('GET', `/items/${id}`);
  await p.play(60_000);
  const numbers = () => p.info.subtitles.filter((s) => s.external).map((s) => `${s.index}=${s.language}`).join(' ');

  assert.equal(await p.changed(await p.download('22', 'fr'), hd), 'fre');
  assert.equal(await p.onScreen(), 'File 22 release 1');
  assert.equal(await p.changed(await p.download('11', 'en'), hd), 'eng', 'English after French');
  assert.equal(numbers(), '2000=eng 2001=fre');
  assert.equal(await p.onScreen(), 'File 11 release 1', 'not the French text that had this number');
  await p.changed(await p.download('10', 'en'), hd);
  assert.equal(await p.onScreen(), 'File 10 release 1', 'a second English one');
  release = 2;
  await p.changed(await p.download('10', 'en'), hd);
  assert.equal(await p.onScreen(), 'File 10 release 2', 'the same one again, corrected');

  assert.equal(numbers(), '2000=eng 2001=eng 2002=fre');
  p.follow = fileTracks(p.follow, { subtitle: 2002 });
  assert.equal(await p.changed(await p.remove(2000), hd), 'fre', 'one before the shown one deleted');
  assert.equal(await p.onScreen(), 'File 22 release 1');
  p.follow = fileTracks(p.follow, { subtitle: 2000 });
  assert.equal((await p.skip(60_000)).at(-1), 'eng');
  assert.equal(await p.changed(await p.remove(2000), hd), 'off', 'the shown one deleted');
  assert.equal(numbers(), '2000=fre', 'though another one has its number now');

  // Somebody else's download comes in between.
  await p.download('30', 'nl');
  assert.equal(await p.changed(await p.download('40', 'it'), hd), 'ita');
  assert.equal(await p.onScreen(), 'File 40 release 2');
});

test('the address of a subtitle stays with its text', async () => {
  const { id, hd } = film();
  const p = new Player(id);
  await p.play();
  await p.download('22', 'fr');
  await p.skip(60_000);
  const french = p.info.subtitles.find((s) => s.index === 2000)!;
  await p.download('11', 'en');
  // A player that doesn't know of the download yet, on this device or another.
  assert.match(await subtitleText(french.rawUrl!), /^File 22 /);
  assert.match((await app.inject({ method: 'GET', url: french.url })).body, /File 22 /);
  // Without the part that names the file, as older links: the number.
  assert.match(await subtitleText(french.rawUrl!.replace(/&v=[^&]*/, '')), /^File 11 /);
  await p.remove(2001, hd);
  assert.equal((await app.inject({ method: 'GET', url: french.rawUrl! })).statusCode, 404, 'deleted');
});

test('a download that is done after another file has started to play changes nothing there', async () => {
  const { id, uhd, hd } = film();
  const p = new Player(id);
  await p.download('31', 'nl', uhd);
  p.item = await call<Item>('GET', `/items/${id}`);
  assert.deepEqual(await p.play(60_000), [hd, 'eng', 'eng']);
  const italian = await p.download('40', 'it');
  assert.deepEqual(await p.quality(40_000, 70_000), [uhd, 'eng', 'eng'], 'the download still runs');
  assert.equal(await p.changed(italian, hd), null);
  assert.deepEqual(await p.skip(80_000), [uhd, 'eng', 'eng'], 'not the Dutch one, which has the same number in this file');
});

test('a subtitle that has to be in the picture, then Off before that stream is there', async () => {
  const { id, hd } = film();
  const p = new Player(id);
  await p.play(60_000);
  assert.deepEqual(p.info.burnInSubtitles?.map((s) => s.index), [5]);
  let latest = 0;
  const ask = (startMs: number, burn: boolean) => {
    const n = ++latest;
    return answerOf(askToPlay(id, p.body('carry', startMs, burn)), () => n !== latest, () => {});
  };
  p.follow = fileTracks(p.follow, { subtitle: 5 });
  assert.equal(subtitleRestarts(p.follow, true, false, null, false), 'carry');
  const german = ask(60_000, true);
  p.follow = fileTracks(p.follow, { subtitle: null });
  assert.equal(subtitleRestarts(p.follow, false, false, 'carry', true), 'carry', 'the request on its way would put it there');
  const off = await ask(60_000, false);
  assert.equal(await german, null);
  assert.deepEqual([off!.mediaId, off!.subtitleIndex, off!.method], [hd, null, 'direct']);
});

test('a Cast device goes back to before the place where casting began', async () => {
  const { id, hd } = film();
  const p = new Player(id);
  await p.play(300_000);
  const playlist = async () => (await app.inject({ method: 'GET', url: p.info.url })).body;
  p.follow = fileTracks(p.follow, { audio: 1 });
  assert.deepEqual(await p.cast(300_000), [hd, 'fre', 'eng']);
  assert.equal(p.info.method, 'remux', 'French isn\'t its first choice of sound');
  assert.equal(p.info.streamStartMs, 300_000);
  assert.equal(await streamHas(p.info, 301_000, playlist), true, 'the server\'s playlist says so');
  assert.equal(await streamHas(p.info, 290_000, playlist), false);
  assert.deepEqual(await p.cast(290_000, 'carry'), [hd, 'fre', 'eng']);
  assert.equal(await streamHas(p.info, 290_000, playlist), true);
});

/* ------------------------------- the phone and TV app ------------------------------ */

/** A phone or TV that shows 1080p at most and no HDR. */
const phone = (maxBitrate: number | null): DeviceProfile =>
  ({ maxBitrate, maxWidth: 1920, videoCodecs: ['h264'], audioCodecs: ['aac', 'ac3', 'eac3', 'mp3', 'alac', 'flac'], containers: ['mp4', 'm4v', 'mov'], supportsHls: true });
const androidTv = (maxBitrate: number | null): DeviceProfile => ({
  maxBitrate, maxWidth: 1920, maxHeight: 1080, videoCodecs: ['h264', 'hevc', 'vp9'], tenBitCodecs: [], audioCodecs: ['aac', 'ac3', 'eac3', 'mp3', 'opus', 'flac', 'vorbis'],
  containers: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ts'], supportsHls: true, player: 'exoplayer',
  videoRange: { hdr10: false, hdr10Plus: false, hlg: false, dolbyVision: false, dolbyVisionProfiles: [], hdrDisplay: false },
});
/** What a phone sends for a Chromecast (apps/mobile/src/api/profiles.ts). */
const chromecast = (maxBitrate: number | null): DeviceProfile => ({ maxBitrate, maxWidth: 1920, videoCodecs: ['h264'], audioCodecs: ['aac', 'mp3'], containers: ['mp4'], supportsHls: true });

/** What VideoPlayerScreen.tsx does with a request and its answer, without the video. */
class AppPlayer extends Player {
  constructor(itemId: string, readonly profile = phone, picked: Parameters<typeof newFollow>[0] = {}) {
    super(itemId);
    this.follow = newFollow(picked);
  }
  override body(kind: FileKind, startMs: number | undefined, burn = false) {
    const auto = this.maxBitrate == null;
    return videoPlaybackBody({ startMs, file: fileFields(this.follow, kind), burn, auto, measuredBps: auto ? this.kbps * 1000 : null, deviceProfile: this.profile(this.maxBitrate), comforts: {} });
  }
  /** No start given: Continue watching and the next episode leave the place to the server. */
  open = () => this.ask(this.body('start', undefined));
  override cast = (startMs: number, kind: FileKind = 'start') => this.ask(castPlaybackBody({ startMs, file: fileFields(this.follow, kind), burn: false, deviceProfile: chromecast(this.maxBitrate) }));
  leave = (positionMs: number) => call('POST', `/playback/sessions/${this.info.sessionId}/progress`, { positionMs, durationMs: LENGTH, state: 'stopped' });
}

test('an evening with the phone: quality, sound, a skip, a Chromecast and back, a long pause, and the next day', async () => {
  const { id, uhd, hd } = film();
  const p = new AppPlayer(id);
  // The title page has a start prepared: Play takes it over.
  const prepared = p.body('start', 0);
  assert.equal((await call<PlaybackPrepareResult>('POST', `/playback/${id}/prepare`, prepared)).method, 'direct');
  assert.deepEqual(await p.play(), [hd, 'eng', 'eng'], 'Play');
  assert.equal(p.info.method, 'direct');
  assert.deepEqual(await p.quality(3_000, 60_000), [hd, 'eng', 'eng'], '3 Mbps by hand');
  assert.equal(p.info.method, 'transcode');
  assert.deepEqual(await p.quality(null, 60_000), [hd, 'eng', 'eng'], 'and Auto again');
  assert.equal(p.info.method, 'direct');

  p.follow = fileTracks(p.follow, { audio: p.info.audioStreams.find((a) => a.language === 'fre')!.index });
  assert.deepEqual(await p.skip(60_000), [hd, 'fre', 'eng'], 'French sound');
  assert.equal(p.info.method, 'remux');
  p.follow = fileTracks(p.follow, { subtitle: null });
  assert.deepEqual(await p.skip(300_000), [hd, 'fre', 'off'], 'subtitles off, then a skip');

  assert.deepEqual(await p.cast(300_000), [hd, 'fre', 'off'], 'on a Chromecast');
  const playlist = async () => (await app.inject({ method: 'GET', url: p.info.url })).body;
  assert.equal(await streamHas(p.info, 290_000, playlist), false);
  assert.deepEqual(await p.cast(290_000, 'carry'), [hd, 'fre', 'off'], 'back to before the place where casting began');
  assert.deepEqual(await p.play(310_000), [hd, 'fre', 'off'], 'back on the phone');

  // An hour's pause: the server has ended the session, and playing on fails until the app asks again.
  stopAllSessions();
  assert.equal((await app.inject({ method: 'GET', url: p.info.url })).statusCode, 404);
  assert.deepEqual(await p.skip(310_000), [hd, 'fre', 'off'], 'after a long pause');
  await p.leave(320_000);

  const nextDay = new AppPlayer(id);
  assert.deepEqual(await nextDay.open(), [hd, 'eng', 'eng'], 'come back');
  assert.equal(nextDay.info.startMs, 320_000);

  // Tracks picked on the title page, which lists the main file.
  const listed = (await call<Item>('GET', `/items/${id}`)).media![0];
  assert.equal(listed.id, uhd);
  const picked = new AppPlayer(id, phone, linkedTracks(listed, 2, 4, DRAWN_SUBTITLES).follow);
  assert.deepEqual(await picked.play(), [hd, 'fre', 'fre']);
  // A version picked there is the one that plays, whatever it costs.
  const version = new AppPlayer(id, phone, { picked: uhd, from: uhd, audio: 2 });
  assert.deepEqual(await version.play(), [uhd, 'fre', 'eng']);
  assert.deepEqual(await version.quality(3_000, 60_000), [uhd, 'fre', 'eng']);
});

test('the phone goes on with the main file when the copy it plays is gone from the disk', async () => {
  const { id, uhd, hd } = film();
  const p = new AppPlayer(id);
  await p.play();
  p.follow = fileTracks(p.follow, { audio: 1 });
  assert.deepEqual(await p.skip(60_000), [hd, 'fre', 'eng']);
  assert.equal(p.info.method, 'remux');
  p.follow = fileShown(p.follow);

  stopAllSessions();
  fs.rmSync(db.get<{ path: string }>('SELECT path FROM media WHERE id = ?', hd)!.path);
  const code = await p.skip(90_000).then(() => null, (e) => e.code);
  assert.equal(code, 'stream_failed');
  assert.equal(failureAction({
    source: 'request', played: true, streamFailed: true, canPlayOther: fileFailed(p.follow) !== null, gone: fileGone(p.follow), mainLeft: mainLeft(p.follow),
    copyPlayed: false, liveNow: false, offline: false, casting: false, reencoded: false, take: () => true,
  }), 'otherFile');
  p.follow = fileFailed(p.follow)!;
  const [playing, , subtitle] = await p.skip(90_000);
  assert.deepEqual([playing, subtitle], [uhd, 'eng']);
  assert.equal(p.info.startMs, 90_000);
});

test('Android TV: the next episode, and Continue watching', async () => {
  const [first, second] = [film(), film()];
  db.insert('items', { id: 'apps-show', library_id: 'apps-lib', type: 'show', title: 'Show', sort_title: 'show', added_at: now, updated_at: now });
  db.insert('items', { id: 'apps-season', library_id: 'apps-lib', type: 'season', title: 'Season 1', sort_title: 'season 1', parent_id: 'apps-show', idx: 1, added_at: now, updated_at: now });
  for (const [n, f] of [first, second].entries()) db.run("UPDATE items SET type = 'episode', parent_id = 'apps-season', grandparent_id = 'apps-show', parent_idx = 1, idx = ? WHERE id = ?", n + 1, f.id);

  const p = new AppPlayer(first.id, androidTv);
  assert.deepEqual(await p.open(), [first.hd, 'eng', 'eng']);
  p.follow = fileTracks(p.follow, { audio: p.info.audioStreams.find((a) => a.language === 'fre')!.index });
  assert.deepEqual(await p.skip(60_000), [first.hd, 'fre', 'eng']);
  assert.equal(p.info.nextItemId, second.id);
  await p.leave(LENGTH);

  const next = new AppPlayer(p.info.nextItemId!, androidTv);
  assert.deepEqual(await next.open(), [second.hd, 'eng', 'eng'], 'nothing of the episode before');
  assert.equal(next.info.startMs, 0);
  await next.leave(200_000);

  const { rows } = await call<{ rows: HomeRow[] }>('GET', '/home?view=tv');
  const going = rows.find((r) => r.type === 'continue')!.items.map((i) => i.id);
  assert.deepEqual([going.includes(first.id), going.includes(second.id)], [false, true]);
  const again = new AppPlayer(second.id, androidTv);
  assert.deepEqual(await again.open(), [second.hd, 'eng', 'eng']);
  assert.equal(again.info.startMs, 200_000);
  assert.deepEqual(await again.skip(0), [second.hd, 'eng', 'eng'], 'back to the beginning');
  assert.equal(again.info.startMs, 0);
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
