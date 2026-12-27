// Which file of a title the server opens (planPlayback, startPlayback): an equal copy that needs no converting instead of
// the main (widest) file, with the viewer's tracks matched in it. Apps that don't send `tracksFrom` get the main file as ever.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken, updateMe, updateUser } = await import('../src/services/auth.ts');
const { getSession, listSessions, planCache, stopAllSessions, stopSession, warmSlots, warmTuning } = await import('../src/services/playback.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { diskCheck } = await import('../src/util/onDisk.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { buildApp } = await import('../src/app.ts');

const user = await createUser({ username: 'copyuser', password: 'pw-123456', isAdmin: true });
const tok = issueToken(user.id, { deviceId: 'copy-web', deviceName: 'Test browser', platform: 'web' }).token;
warmTuning.minIntervalMs = 0;
const app = await buildApp();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-copies-'));
// Nothing else keeps the test running while it waits for a disk.
const awake = setInterval(() => {}, 1000);
after(async () => {
  clearInterval(awake);
  stopAllSessions();
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});
const auth = { authorization: `Bearer ${tok}` };
const otherDevice = { authorization: `Bearer ${issueToken(user.id, { deviceId: 'copy-tv', deviceName: 'Test TV', platform: 'web' }).token}` };

const TB = 1024 ** 4;
const GB = 1024 ** 3;
let free = TB;
const asked: string[] = [];
freeSpace.bytes = (dir) => {
  asked.push(dir);
  return free;
};
/** The copies looked for, and the files whose disk answers only after something else. */
const looked: string[] = [];
const answersAfter = new Map<string, Promise<unknown>>();
const stat = diskCheck.stat;
diskCheck.stat = (file) => {
  // (The main files aren't on the disk.)
  if (!file.startsWith('/nowhere/')) looked.push(file);
  // Its date and size are those of the last scan: a file that has changed since would be read again.
  const { size, mtime } = db.get('SELECT size, mtime FROM media WHERE path = ?', file)!;
  return (answersAfter.get(file) ?? Promise.resolve()).then(() => stat(file)).then((st) => Object.assign(st, { size, mtimeMs: mtime }));
};
const WAIT = diskCheck.waitMs;
/** What the tests let a job write. */
const written: string[] = [];
function write(job: { dir: string }, bytes: number) {
  const file = path.join(job.dir, 'written.ts');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, bytes);
  written.push(file);
}
/** End everything, as if the folders were gone at once (the server takes two seconds). */
function endAll() {
  stopAllSessions();
  warmSlots.clear();
  for (const file of written.splice(0)) fs.rmSync(file, { force: true });
}
beforeEach(() => {
  endAll();
  planCache.invalidate();
  free = TB;
  asked.length = 0;
  looked.length = 0;
  diskCheck.waitMs = WAIT;
});

/* --------------------------------- titles --------------------------------- */

const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('copy-lib', 'Movies', 'movies', '[]', 0, ?)", now);

const sound = (index: number, language: string, o: object = {}) => ({ index, codec: 'aac', language, title: null, channels: 2, default: index === 1, formatLabel: 'AAC', ...o });
const text = (index: number, language: string, o: object = {}) => ({ index, codec: 'subrip', language, title: null, default: false, forced: false, external: false, ...o });
const pictures = (index: number, language: string) => text(index, language, { codec: 'hdmv_pgs_subtitle' });
const HDR10 = { hdrFormat: 'hdr10', fallback: 'hdr10', label: 'HDR10', bitDepth: 10, colorTransfer: 'smpte2084', frameRate: 24, dolbyVision: null };

interface FileSpec {
  codec: string; width: number; height: number; bitrate: number; hdr?: boolean;
  name?: string; container?: string; lengthMs?: number; size?: number; audio?: object[]; subs?: object[];
  /** A copy whose file isn't on the disk. */
  gone?: boolean;
  /** What the file holds. */
  content?: Buffer;
  /** A copy whose disk doesn't answer yet: its start waits until something stops it. */
  silent?: boolean;
  /** Never read by the scanner. */
  unread?: boolean;
  /** Its disk only answers after this. */
  after?: Promise<unknown>;
}
const LENGTH = 7_200_000;
let titles = 0;

/** A title with these files, the first being the widest: `<title>-0`, `<title>-1`, … Only the copies are on the disk. */
function item(...files: FileSpec[]): string {
  return itemOf('movie', ...files);
}
function itemOf(type: string, ...files: FileSpec[]): string {
  const id = `copy-${++titles}`;
  db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, 'copy-lib', type, `Film ${id}`, id, now, now, LENGTH);
  files.forEach((f, i) => {
    const container = f.container ?? (i ? 'mp4' : 'mkv');
    const file = i && !f.gone ? path.join(root, `${id}-${i}`, f.name ?? `Film (2020).${container}`) : `/nowhere/${id}-${i}/${f.name ?? `Film (2020).${container}`}`;
    if (i && !f.gone) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (f.silent) assert.equal(spawnSync('mkfifo', [file]).status, 0);
      else fs.writeFileSync(file, f.content ?? 'a film');
    }
    if (f.after) answersAfter.set(file, f.after);
    db.insert('media', {
      id: `${id}-${i}`, item_id: id, path: file, container, duration_ms: f.lengthMs ?? LENGTH, size: f.size ?? 5 * GB, bitrate: f.bitrate, width: f.width, height: f.height,
      video_codec: f.codec, hdr: f.hdr ? 1 : 0, video_range: f.hdr ? JSON.stringify(HDR10) : 'null', audio: JSON.stringify(f.audio ?? [sound(1, 'eng')]),
      subs: JSON.stringify(f.subs ?? []), mtime: 1, probed_at: f.unread ? null : now,
    });
  });
  return id;
}
const main4k: FileSpec = { codec: 'hevc', width: 3840, height: 2160, bitrate: 60_000, hdr: true };
const copy1080: FileSpec = { codec: 'h264', width: 1920, height: 1080, bitrate: 9_000 };

/* -------------------------------- requests -------------------------------- */

/** An H.264 browser on a 1080p screen. */
const h264 = { maxBitrate: null, maxWidth: 1920, maxOutputHeight: 1080, videoCodecs: ['h264'], audioCodecs: ['aac', 'mp3'], containers: ['mp4', 'm4v', 'mov'], supportsHls: true };
const screen4k = { ...h264, maxWidth: 3840, maxOutputHeight: 2160 };
/** Plays the 4K file as it is. */
const hdrTv = { ...screen4k, videoCodecs: ['h264', 'hevc'], containers: ['mp4', 'mkv'], videoRange: { hdr10: true } };

const post = async (url: string, body: object, headers = auth) => app.inject({ method: 'POST', url: `/api/v1/playback/${url}`, headers, payload: body });
/** The plan the server makes for a request (nothing is started). */
async function play(itemId: string, body: object) {
  planCache.invalidate();
  const r = await post(`${itemId}/prepare`, { metered: true, deviceProfile: h264, ...body });
  assert.equal(r.statusCode, 200, r.body);
  const [entry] = [...(planCache as any).map.values()];
  return entry.plan;
}
async function start(itemId: string, body: object) {
  const r = await post(itemId, { deviceProfile: h264, ...body });
  assert.equal(r.statusCode, 200, r.body);
  return r.json();
}
const sessionReasons = (id: string) => listSessions().find((s) => s.id === id)?.details?.stream.reasons ?? [];
const setPrefs = (preferences: object) => updateMe(user.id, { preferences } as any);
/** A plan without what belongs to the cache alone. */
const facts = ({ key: _k, settings: _s, choice: _c, mainFile: _m, subtitleIndex: _i, ...p }: any) => p;

const MAIN = 0;
const COPY = 1;
const isFile = (p: any, itemId: string, n: number) => assert.equal(p.media.id, `${itemId}-${n}`);
const PLAYING_COPY = 'Playing the 1080p version: the 4K file would need converting';

/* ------------------------------- the choice ------------------------------- */

test('H.264 browser, 4K HDR film with a 1080p copy: plays the copy, converts nothing', async () => {
  const p = await play(item(main4k, copy1080), { tracksFrom: 'none', deviceProfile: h264 });
  assert.equal(p.media.height, 1080);
  assert.equal(p.decision.method, 'direct');
  assert.ok(p.decision.reasons.includes(PLAYING_COPY));
});

test('an app that doesn\'t send the field gets the main file', async () => {
  const id = item(main4k, copy1080);
  const p = await play(id, {});
  isFile(p, id, MAIN);
  assert.equal(p.decision.method, 'transcode');
  assert.equal(p.choice, null);
  assert.equal(p.mainFile, undefined);
  assert.ok(!p.decision.reasons.some((r: string) => /version/.test(r)));
  // Nor does its answer say anything new, and the subtitle number alone doesn't count.
  const s = await start(id, { subtitleShown: null });
  assert.equal(s.mediaId, `${id}-0`);
  for (const k of ['audioIndex', 'subtitleIndex', 'mainFile']) assert.ok(!(k in s), k);
});

test('a device that plays the 4K file gets it, and the copies are not looked at', async () => {
  const id = item(main4k, copy1080);
  const p = await play(id, { tracksFrom: 'none', deviceProfile: hdrTv });
  isFile(p, id, MAIN);
  assert.equal(p.decision.method, 'direct');
  assert.deepEqual(p.decision.reasons, []);
  assert.equal(p.choice.rule, 1);
});

test('a named file always wins', async () => {
  const id = item(main4k, copy1080);
  const p = await play(id, { mediaId: `${id}-0`, tracksFrom: `${id}-0` });
  isFile(p, id, MAIN);
  assert.equal(p.decision.method, 'transcode');
  assert.equal(p.choice, null);
});

test('another version of the film with the same length is not started by itself, but plays when it is picked', async () => {
  const id = item({ ...main4k, name: 'Mad Max Fury Road (2015) - 2160p.mkv' }, { ...copy1080, name: 'Mad Max Fury Road (2015) - Black & Chrome.mp4' });
  const s = await start(id, { tracksFrom: 'none' });
  assert.deepEqual([s.mediaId, s.method], [`${id}-0`, 'transcode']);
  assert.ok(sessionReasons(s.sessionId).includes('1080p copy not used: another version by its name'), sessionReasons(s.sessionId).join(' | '));
  // Picked on the title page, by an app that says where its track numbers are from and by an older one.
  for (const body of [{ mediaId: `${id}-1`, tracksFrom: `${id}-1` }, { mediaId: `${id}-1` }]) {
    const picked = await start(id, body);
    assert.deepEqual([picked.mediaId, picked.method], [`${id}-1`, 'direct']);
  }
});

test('a deleted named file is chosen again; older apps get 404', async () => {
  const id = item(main4k, copy1080);
  const p = await play(id, { mediaId: 'gone', tracksFrom: 'gone' });
  isFile(p, id, COPY);
  assert.equal((await post(id, { mediaId: 'gone', deviceProfile: h264 })).statusCode, 404);
  // A file of another title is no file of this one.
  isFile(await play(id, { mediaId: `${item(main4k)}-0`, tracksFrom: 'none' }), id, COPY);
});

test('4K by hand, 1080p by hand', async () => {
  const id = item(main4k, copy1080);
  const byHand = (profile: object, maxBitrate: number) => play(id, { tracksFrom: 'none', deviceProfile: { ...profile, maxBitrate } });
  const uhd = await byHand(screen4k, 40_000);
  isFile(uhd, id, MAIN);
  assert.equal(uhd.decision.method, 'transcode');
  assert.deepEqual(uhd.choice.notUsed, [{ id: `${id}-1`, why: { why: 'size' } }]);
  const hd = await byHand(screen4k, 20_000);
  isFile(hd, id, COPY);
  assert.equal(hd.decision.method, 'direct');
  const small = await byHand(h264, 40_000);
  isFile(small, id, COPY);
  assert.equal(small.decision.method, 'direct');
  // The same limit in Auto isn't a choice by hand.
  isFile(await play(id, { tracksFrom: 'none', adaptive: true, deviceProfile: { ...screen4k, maxBitrate: 40_000 } }), id, COPY);
});

test('720p by hand', async () => {
  const id = item(main4k, { ...copy1080, width: 1280, height: 720, bitrate: 3500 });
  const p = await play(id, { tracksFrom: 'none', deviceProfile: { ...h264, maxBitrate: 4000 } });
  isFile(p, id, COPY);
  assert.equal(p.decision.method, 'direct');
  // Without the limit the conversion would be 1080p.
  isFile(await play(id, { tracksFrom: 'none' }), id, MAIN);
});

test('a wide film: the picture counts as what the conversion makes, not as the screen', async () => {
  const wide = { ...main4k, height: 1600 };
  for (const adaptive of [false, true]) {
    const small = item(wide, { ...copy1080, width: 1280, height: 536 });
    isFile(await play(small, { tracksFrom: 'none', adaptive }), small, MAIN);
    const same = item(wide, { ...copy1080, height: 800 });
    isFile(await play(same, { tracksFrom: 'none', adaptive }), same, COPY);
  }
});

test('when every file needs converting, the 1080p copy is converted rather than the 4K HDR file', async () => {
  const id = item(main4k, { ...copy1080, codec: 'hevc' });
  const p = await play(id, { tracksFrom: 'none', deviceProfile: { ...screen4k, maxBitrate: 8000 } });
  isFile(p, id, COPY);
  assert.equal(p.decision.method, 'transcode');
  assert.equal(p.choice.rule, 5);
  assert.ok(p.decision.reasons.includes('Converting the 1080p version: the 4K file takes more work'), p.decision.reasons.join(' | '));
});

test('no permission to convert: a copy the device can play instead of a file it can\'t', async () => {
  const id = item(main4k, copy1080);
  await updateUser(user.id, { allowTranscode: false } as any, user.id);
  try {
    isFile(await play(id, {}), id, MAIN);
    const p = await play(id, { tracksFrom: 'none' });
    isFile(p, id, COPY);
    assert.deepEqual(p.decision.reasons, [PLAYING_COPY]);
  } finally {
    await updateUser(user.id, { allowTranscode: true } as any, user.id);
  }
});

test('episodes and other videos have copies too', async () => {
  for (const type of ['episode', 'video']) {
    const id = itemOf(type, main4k, copy1080);
    isFile(await play(id, { tracksFrom: 'none' }), id, COPY);
  }
});

test('a copy that isn\'t the same film', async () => {
  for (const [copy, line] of [
    [{ ...copy1080, lengthMs: LENGTH - 14_000 }, '1080p copy not used: 14 s shorter'],
    [{ ...copy1080, lengthMs: LENGTH + 14_000 }, '1080p copy not used: 14 s longer'],
    [{ ...copy1080, name: 'Film (2020) Extended.mp4' }, '1080p copy not used: another version by its name'],
    [{ ...copy1080, gone: true }, '1080p copy not used: its file is missing'],
    [{ ...copy1080, unread: true }, '1080p copy not used: could not be read'],
    [{ ...copy1080, lengthMs: 0 }, '1080p copy not used: its length is not known'],
  ] as const) {
    const id = item(main4k, copy);
    const s = await start(id, { tracksFrom: 'none' });
    assert.equal(s.mediaId, `${id}-0`, line);
    assert.equal(s.method, 'transcode');
    assert.ok(sessionReasons(s.sessionId).includes(line), `${line}: ${sessionReasons(s.sessionId).join(' | ')}`);
    assert.ok(!s.reasons.some((r: string) => /copy not used/.test(r)), 'only the dashboard says so');
    stopAllSessions();
  }
});

test('copies that fail take none of the four places; the reasons keep the order of the files', async () => {
  const extended = { ...copy1080, name: 'Film (2020) Extended.mp4' };
  const five = item(main4k, extended, extended, extended, { ...copy1080, gone: true }, copy1080);
  isFile(await play(five, { tracksFrom: 'none' }), five, 5);
  const none = item(main4k, extended, { ...copy1080, codec: 'hevc', width: 1280, height: 720 }, { ...copy1080, gone: true });
  const p = await play(none, { tracksFrom: 'none' });
  isFile(p, none, MAIN);
  // Widest first, as the title page lists them.
  assert.deepEqual(p.choice.notUsed, [
    { id: `${none}-1`, why: { why: 'marks' } }, { id: `${none}-3`, why: { why: 'missing' } }, { id: `${none}-2`, why: { why: 'size' } },
  ]);
});

/* -------------------------------- the tracks ------------------------------- */

const enFr = [sound(1, 'fre', { default: false }), sound(2, 'eng', { default: true })];
const frenchFirst = [sound(1, 'eng'), sound(2, 'fre')];

test('the copy lacks the chosen language', async () => {
  const id = item({ ...main4k, audio: enFr }, copy1080);
  const s = await start(id, { tracksFrom: `${id}-0`, audioStreamIndex: 1 });
  assert.equal(s.mediaId, `${id}-0`);
  assert.equal(s.audioIndex, 1);
  assert.ok(sessionReasons(s.sessionId).includes('1080p copy not used: no matching sound track'), sessionReasons(s.sessionId).join(' | '));
});

test('tracks in another order', async () => {
  const id = item({ ...main4k, audio: enFr }, { ...copy1080, audio: frenchFirst });
  const profile = { ...h264, canSelectAudioTrack: true };
  const s = await start(id, { tracksFrom: `${id}-0`, audioStreamIndex: 1, deviceProfile: profile });
  assert.equal(s.mediaId, `${id}-1`);
  assert.equal(s.audioIndex, 2);
  // Without a number the viewer's language decides, in the main file.
  await setPrefs({ audioLanguage: 'fr' });
  try {
    const p = await play(id, { tracksFrom: 'none', deviceProfile: profile });
    isFile(p, id, COPY);
    assert.equal(p.audio.index, 2);
  } finally {
    await setPrefs({ audioLanguage: null });
  }
});

test('a needed subtitle keeps a copy out', async () => {
  const id = item({ ...main4k, subs: [text(2, 'eng')] }, copy1080);
  const shown = await start(id, { tracksFrom: `${id}-0`, subtitleShown: 2 });
  assert.equal(shown.mediaId, `${id}-0`);
  assert.equal(shown.subtitleIndex, 2);
  assert.ok(sessionReasons(shown.sessionId).includes('1080p copy not used: no matching subtitle'));
  isFile(await play(id, { tracksFrom: `${id}-0`, subtitleShown: null }), id, COPY);
  isFile(await play(id, { tracksFrom: `${id}-0` }), id, COPY);
  await setPrefs({ subtitleMode: 'always' });
  try {
    isFile(await play(id, { tracksFrom: `${id}-0` }), id, MAIN);
    // Switched off by the viewer, whatever the rules say.
    isFile(await play(id, { tracksFrom: `${id}-0`, subtitleShown: null }), id, COPY);
  } finally {
    await setPrefs({ subtitleMode: 'auto' });
  }
});

test('the copy has the subtitle only as pictures', async () => {
  const id = item({ ...main4k, subs: [text(2, 'eng')] }, { ...copy1080, subs: [pictures(3, 'eng')] });
  const shown = { tracksFrom: `${id}-0`, subtitleShown: 2 };
  isFile(await play(id, { ...shown, subtitleFormats: ['srt', 'vtt', 'ass'] }), id, MAIN);
  const p = await play(id, { ...shown, subtitleFormats: ['srt', 'vtt', 'ass', 'pgs'] });
  isFile(p, id, COPY);
  assert.equal(p.subtitleIndex, 3);
  assert.equal(p.effectiveBurn, null);
});

test('burned-in subtitle after a quality change', async () => {
  const id = item({ ...main4k, subs: [text(4, 'fre'), pictures(5, 'fre')].slice(1) }, { ...copy1080, subs: [pictures(3, 'fre')] });
  const p = await play(id, {
    tracksFrom: `${id}-1`, burnSubtitles: true, subtitleStreamIndex: 3, subtitleShown: 3, subtitleFormats: ['srt', 'vtt', 'ass'],
    deviceProfile: { ...screen4k, maxBitrate: 40_000 },
  });
  isFile(p, id, MAIN);
  assert.equal(p.effectiveBurn.index, 5);
  assert.equal(p.opts.burnSubtitle.streamIndex, 5);
  assert.equal(p.subtitleIndex, 5);
});

test('a burned-in number without a match: the viewer\'s settings choose and nothing is burned in', async () => {
  const id = item({ ...main4k, subs: [text(2, 'eng')] }, { ...copy1080, subs: [pictures(3, 'fre')] });
  const p = await play(id, { mediaId: `${id}-0`, tracksFrom: `${id}-1`, burnSubtitles: true, subtitleStreamIndex: 3, subtitleShown: 3 });
  isFile(p, id, MAIN);
  assert.equal(p.effectiveBurn, null);
  assert.equal(p.subtitleIndex, null);
  // Without the field the number is read in the named file, as ever: 3 is no track there, 2 is.
  assert.equal((await play(id, { mediaId: `${id}-0`, burnSubtitles: true, subtitleStreamIndex: 2 })).effectiveBurn.index, 2);
});

test('numbers from the copy, no match in the main file', async () => {
  const id = item(main4k, { ...copy1080, audio: frenchFirst });
  const p = await play(id, { tracksFrom: `${id}-1`, audioStreamIndex: 2, deviceProfile: { ...h264, maxBitrate: 2000 } });
  isFile(p, id, COPY);
  assert.equal(p.decision.method, 'transcode');
  assert.equal(p.audio.index, 2);
  assert.equal(p.choice.rule, 'tracks');
  assert.deepEqual(p.mainFile, { mediaId: `${id}-0`, bitrate: 60_000, speedOnly: false });
});

test('four copies are looked at, no more', async () => {
  const hevc = { ...copy1080, codec: 'hevc' };
  const id = item(main4k, hevc, hevc, hevc, hevc, copy1080);
  const p = await play(id, { tracksFrom: 'none' });
  isFile(p, id, COPY);
  assert.equal(p.choice.rule, 5);
  const three = item(main4k, hevc, hevc, hevc, copy1080);
  isFile(await play(three, { tracksFrom: 'none' }), three, 4);
});

test('the copy the numbers came from stays, also from the fifth place on', async () => {
  const id = item(main4k, copy1080, copy1080, copy1080, copy1080, { ...copy1080, width: 1900, audio: frenchFirst });
  const p = await play(id, { tracksFrom: `${id}-5`, audioStreamIndex: 2, deviceProfile: { ...h264, canSelectAudioTrack: true } });
  isFile(p, id, 5);
  assert.equal(p.choice.rule, 'tracks');
  // Another cut never plays unless it is named, whatever the numbers say.
  const cut = item(main4k, { ...copy1080, name: 'Film (2020) Extended.mp4', audio: frenchFirst });
  isFile(await play(cut, { tracksFrom: `${cut}-1`, audioStreamIndex: 2 }), cut, MAIN);
});

test('numbers of a file that is gone are not read in another file', async () => {
  const id = item({ ...main4k, audio: enFr, subs: [text(3, 'eng')] }, { ...copy1080, audio: frenchFirst });
  const p = await play(id, { mediaId: 'gone', tracksFrom: 'gone', audioStreamIndex: 1, subtitleShown: 3 });
  isFile(p, id, COPY);
  assert.equal(p.audio.language, 'eng');
  assert.equal(p.subtitleIndex, null);
});

test('surround', async () => {
  const id = item({ ...main4k, audio: [sound(1, 'eng', { channels: 6 })] }, copy1080);
  const tv = await start(id, { tracksFrom: 'none', deviceProfile: { ...h264, maxAudioChannels: 6 } });
  assert.equal(tv.mediaId, `${id}-0`);
  assert.ok(sessionReasons(tv.sessionId).includes('1080p copy not used: fewer sound channels'));
  isFile(await play(id, { tracksFrom: 'none', deviceProfile: { ...h264, maxAudioChannels: 2 } }), id, COPY);
  // A receiver gets every channel of a format it is handed as it is, whatever the device itself plays.
  const receiver = { ...h264, maxAudioChannels: 2, audioPassthrough: ['eac3'] };
  const dd = item({ ...main4k, audio: [sound(1, 'eng', { codec: 'eac3', channels: 6, formatLabel: 'E-AC-3' })] }, copy1080);
  isFile(await play(dd, { tracksFrom: 'none', deviceProfile: receiver }), dd, MAIN);
});

/* ------------------------------ repackaging ------------------------------- */

test('no room for repackaging', async () => {
  const id = item(main4k, { ...copy1080, container: 'mkv', size: 5 * GB });
  free = GB;
  const s = await start(id, { tracksFrom: 'none' });
  assert.equal(s.mediaId, `${id}-0`);
  assert.ok(sessionReasons(s.sessionId).includes('1080p copy not used: not enough space in the segment folder'));
  assert.ok(asked.length > 0 && asked.every((d) => d === config.transcodeDir), asked.join());
  // Only what is left of the film is written.
  isFile(await play(id, { tracksFrom: 'none', startMs: LENGTH * 0.9 }), id, COPY);
  db.run('INSERT INTO user_data (user_id, item_id, position_ms) VALUES (?, ?, ?)', user.id, id, LENGTH * 0.9);
  isFile(await play(id, { tracksFrom: 'none' }), id, COPY);
  isFile(await play(id, { tracksFrom: 'none', startMs: 0 }), id, MAIN);
  free = 100 * GB;
  const p = await play(id, { tracksFrom: 'none', startMs: 0 });
  isFile(p, id, COPY);
  assert.equal(p.decision.method, 'remux');
  assert.equal(p.decision.reasons[0], PLAYING_COPY);
});

test('room is counted again when a prepared resume becomes a start from the beginning', async () => {
  const id = item(main4k, { ...copy1080, container: 'mkv', size: 5 * GB });
  db.run('INSERT INTO user_data (user_id, item_id, position_ms) VALUES (?, ?, ?)', user.id, id, LENGTH * 0.9);
  free = GB;
  const media = () => [...(planCache as any).map.values()].map((e: any) => e.plan.media.id);
  const prepare = (body: object) => post(`${id}/prepare`, { metered: true, tracksFrom: 'none', deviceProfile: h264, ...body });
  await prepare({});
  assert.deepEqual(media(), [`${id}-1`], 'the last tenth fits');
  await prepare({ startMs: LENGTH * 0.95 });
  assert.deepEqual(media(), [`${id}-1`]);
  await prepare({ startMs: 0 });
  assert.deepEqual(media(), [`${id}-0`], 'the whole film does not');
});

test('a copy that had no room is chosen again from a position where the rest fits', async () => {
  // Alone, and next to a copy that would be converted instead.
  for (const others of [[], [hevc1080]]) {
    const id = item(main4k, { ...copy1080, container: 'mkv', size: 5 * GB }, ...others);
    free = GB;
    const file = async (body: object) => {
      await post(`${id}/prepare`, { metered: true, tracksFrom: 'none', deviceProfile: h264, ...body });
      const [entry, ...more] = [...(planCache as any).map.values()];
      assert.deepEqual(more, [], 'the same request but for the position');
      return entry.plan.media.id;
    };
    const instead = `${id}-${others.length ? 2 : 0}`;
    assert.equal(await file({ startMs: 0 }), instead);
    const kept = [...(planCache as any).map.values()][0].plan;
    assert.equal(await file({ startMs: LENGTH * 0.5 }), instead);
    assert.equal([...(planCache as any).map.values()][0].plan, kept, 'still no room: nothing to decide');
    assert.equal(await file({ startMs: LENGTH * 0.9 }), `${id}-1`);
    assert.equal(await file({ startMs: 0 }), instead);
    // Without a position the film goes on where the viewer left it.
    db.run('INSERT INTO user_data (user_id, item_id, position_ms) VALUES (?, ?, ?)', user.id, id, LENGTH * 0.9);
    assert.equal(await file({}), `${id}-1`);
    planCache.invalidate();
  }
});

test('a chosen repackaged copy that can\'t start', async () => {
  const id = item(main4k, { ...copy1080, container: 'mkv', content: Buffer.alloc(200_000, 7), audio: frenchFirst });
  const s = await start(id, { tracksFrom: 'none' });
  assert.equal(s.mediaId, `${id}-0`);
  assert.equal(s.method, 'transcode');
  assert.deepEqual(s.mainFile, { mediaId: `${id}-0`, bitrate: 60_000, speedOnly: false });
  assert.deepEqual(listSessions().map((x) => x.id), [s.sessionId], 'only one session is left');
  // A copy the app named has nothing to fall back on here: the app sees the error.
  assert.equal((await post(id, { mediaId: `${id}-1`, tracksFrom: `${id}-1`, deviceProfile: h264 })).statusCode, 500);
  assert.equal(listSessions().length, 0);
});

const noPipes = process.platform === 'win32' && 'no named pipes';
/** Press Play on a film whose chosen copy, repackaged, is still starting; `answer`: what the app gets in the end. */
async function startSlowly() {
  const id = item(main4k, { ...copy1080, container: 'mkv', silent: true });
  const answer = post(id, { tracksFrom: 'none', deviceProfile: h264 });
  while (!listSessions().length) await new Promise((r) => setTimeout(r, 5));
  const [s] = listSessions();
  assert.equal(getSession(s.id)?.mediaId, `${id}-1`, 'the copy was chosen');
  return { session: s.id, answer };
}

test('the next film started while a chosen copy is still starting keeps playing', { skip: noPipes }, async () => {
  const { answer } = await startSlowly();
  const next = await start(item(copy1080), { tracksFrom: 'none', deviceProfile: { ...h264, containers: ['mkv'] } });
  assert.equal(next.method, 'direct');
  assert.equal((await answer).statusCode, 500, 'the copy did not fail: nothing is started in its place');
  assert.deepEqual(listSessions().map((x) => x.id), [next.sessionId]);
});

test('a session stopped while its chosen copy is starting stays stopped', { skip: noPipes }, async () => {
  for (const [who, stop] of [['an admin', (id: string) => stopSession(id, 'Stopped by the administrator')], ['shutdown', () => stopAllSessions()]] as const) {
    const { session, answer } = await startSlowly();
    stop(session);
    assert.equal((await answer).statusCode, 500, who);
    assert.deepEqual(listSessions(), [], who);
  }
});

/* ----------------------- disks that are slow to answer ---------------------- */

const never = new Promise<never>(() => {});
const inMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A disk that answers once the test says so. */
function sleepingDisk() {
  let wake!: (failure?: Error) => void;
  const after = new Promise<void>((ok, fail) => (wake = (e) => (e ? fail(e) : ok())));
  after.catch(() => {});
  return { after, wake };
}
/** The file a request gets, and how long the server took to choose it. */
async function timed(itemId: string, body: object = {}): Promise<[string, number]> {
  const from = Date.now();
  const p = await play(itemId, { tracksFrom: 'none', ...body });
  return [p.media.id, Date.now() - from];
}
const hevc1080 = { ...copy1080, codec: 'hevc' };

test('copies are looked for on their disks only when one of them can play instead', async () => {
  const id = item(main4k, { ...copy1080, after: never }, { ...copy1080, after: never });
  isFile(await play(id, { tracksFrom: 'none', deviceProfile: hdrTv }), id, MAIN);
  assert.deepEqual(looked, []);
  // The main file would do but for a track that only the copy playing now has: the other copies don't matter.
  const dub = item(main4k, { ...copy1080, audio: frenchFirst }, { ...copy1080, after: never });
  const [file, ms] = await timed(dub, { tracksFrom: `${dub}-1`, audioStreamIndex: 2, deviceProfile: { ...hdrTv, canSelectAudioTrack: true } });
  assert.equal(file, `${dub}-1`);
  assert.equal(looked.length, 1);
  assert.ok(ms < 500, `${ms} ms`);
});

test('a copy whose disk doesn\'t answer holds up a start by a second at most when another copy is ready', async () => {
  const id = item(main4k, { ...copy1080, after: never }, copy1080);
  const [file, ms] = await timed(id);
  assert.equal(file, `${id}-2`);
  assert.ok(ms > 800 && ms < 2000, `${ms} ms`);
  // One that answers within that second still counts: this one needs no repackaging.
  const better = item(main4k, { ...copy1080, container: 'mkv' }, { ...copy1080, after: inMs(300) });
  assert.equal((await timed(better))[0], `${better}-2`);
  // A copy that would be converted itself is no reason to give up on the others.
  const slow = item(main4k, hevc1080, { ...copy1080, after: inMs(1500) });
  assert.equal((await timed(slow))[0], `${slow}-2`);
  // The copy that is playing stays because only it has the track: nothing to wait for.
  const dub = item(main4k, { ...copy1080, audio: frenchFirst }, { ...copy1080, after: never });
  const [stays, soon] = await timed(dub, { tracksFrom: `${dub}-1`, audioStreamIndex: 2, deviceProfile: { ...h264, canSelectAudioTrack: true } });
  assert.equal(stays, `${dub}-1`);
  assert.ok(soon < 500, `${soon} ms`);
});

test('a folder that didn\'t answer in time isn\'t asked again for a minute, unless the answer still comes', async () => {
  diskCheck.waitMs = 300;
  const disk = sleepingDisk();
  const id = item(main4k, { ...copy1080, after: disk.after });
  const [first, wait] = await timed(id);
  assert.equal(first, `${id}-0`);
  assert.ok(wait >= 290, `${wait} ms`);
  const [second, noWait] = await timed(id);
  assert.equal(second, `${id}-0`);
  assert.ok(noWait < 200, `${noWait} ms`);
  assert.equal(looked.length, 1, 'no second call is left waiting');
  // One that answers in time stays trusted after the limit has passed.
  const quick = item(main4k, copy1080);
  assert.equal((await timed(quick))[0], `${quick}-1`);
  await inMs(diskCheck.waitMs + 50);
  assert.equal((await timed(quick))[0], `${quick}-1`);
  looked.length = 1;
  // Another folder is asked for itself.
  const other = item(main4k, copy1080);
  assert.equal((await timed(other))[0], `${other}-1`);
  // The disk has woken up: also a choice that is still kept is made again.
  const prepare = () => post(`${id}/prepare`, { metered: true, tracksFrom: 'none', deviceProfile: h264 });
  planCache.invalidate();
  assert.equal((await prepare()).json().method, 'transcode');
  disk.wake();
  await inMs(20);
  assert.equal((await prepare()).json().method, 'direct');
  assert.equal(looked.length, 3);

  // A share that is away ends the call with an error in the end: that is no answer. After the minute it is asked again.
  const share = sleepingDisk();
  const away = item(main4k, { ...copy1080, after: share.after });
  const minute = diskCheck.silentMs;
  diskCheck.silentMs = 500;
  try {
    looked.length = 0;
    await timed(away);
    share.wake(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }));
    await inMs(20);
    await timed(away);
    assert.equal(looked.length, 1);
    await inMs(500);
    answersAfter.clear();
    assert.equal((await timed(away))[0], `${away}-1`);
    assert.equal(looked.length, 2);
  } finally {
    diskCheck.silentMs = minute;
  }
});

test('a prepared start and Play wait for the same look at a disk', async () => {
  const id = item(main4k, { ...copy1080, after: inMs(400) });
  const prepared = post(`${id}/prepare`, { metered: true, tracksFrom: 'none', deviceProfile: h264 });
  await inMs(200);
  const s = await start(id, { tracksFrom: 'none' });
  assert.equal(s.mediaId, `${id}-1`);
  assert.equal((await prepared).json().method, 'direct');
  assert.equal(looked.length, 1);
});

/* ---------------------------- two starts in a row --------------------------- */

test('a start that is still choosing its file doesn\'t end a newer one', async () => {
  const one = item(copy1080);
  for (const field of [{ tracksFrom: 'none' }, {}]) {
    const disk = sleepingDisk();
    const film = item(main4k, { ...copy1080, after: disk.after });
    const older = post(film, { tracksFrom: 'none', deviceProfile: h264 });
    while (!looked.some((f) => f.includes(film))) await inMs(5);
    const newer = await start(one, { ...field, deviceProfile: { ...h264, containers: ['mkv'] } });
    disk.wake();
    const r = await older;
    assert.equal(r.statusCode, 500, r.body);
    assert.equal(r.json().error, 'stream_failed');
    const mine = listSessions().filter((x) => x.deviceName === 'Test browser');
    assert.deepEqual(mine.map((x) => x.id), [newer.sessionId]);
    assert.equal(db.get<{ n: number }>('SELECT count(*) n FROM play_history WHERE item_id = ?', film)!.n, 0, 'as if it was never started');
    stopAllSessions();
  }
});

test('of several starts that are choosing, the last one plays', async () => {
  const disks = [sleepingDisk(), sleepingDisk(), sleepingDisk()];
  const films = disks.map((d) => item(main4k, { ...copy1080, after: d.after }));
  const answers: ReturnType<typeof post>[] = [];
  for (const f of films) {
    answers.push(post(f, { tracksFrom: 'none', deviceProfile: h264 }));
    while (!looked.some((x) => x.includes(`${f}-1`))) await inMs(5);
  }
  for (const n of [2, 0, 1]) {
    disks[n].wake();
    assert.equal((await answers[n]).statusCode, n === 2 ? 200 : 500);
  }
  assert.deepEqual(listSessions().map((x) => x.itemId), [films[2]]);
  // Later starts are not held back by what came before.
  assert.equal((await start(films[0], { tracksFrom: 'none' })).mediaId, `${films[0]}-1`);
});

test('another device and a trailer preview don\'t take a start\'s place', async () => {
  const disk = sleepingDisk();
  const film = item(main4k, { ...copy1080, after: disk.after });
  const trailer = itemOf('video', copy1080);
  db.run('UPDATE items SET parent_id = ?, extra = ? WHERE id = ?', film, JSON.stringify({ extraType: 'trailer' }), trailer);
  const answer = post(film, { tracksFrom: 'none', deviceProfile: h264 });
  while (!looked.length) await inMs(5);
  const playsAnything = { ...h264, containers: ['mkv'] };
  assert.equal((await post(item(copy1080), { deviceProfile: playsAnything }, otherDevice)).statusCode, 200);
  assert.equal((await post(trailer, { preview: true, deviceProfile: playsAnything })).statusCode, 200);
  disk.wake();
  assert.equal((await answer).json().mediaId, `${film}-1`);
});

test('a chosen copy that can\'t start gives way to a newer start that is choosing', { skip: noPipes }, async () => {
  const { session, answer } = await startSlowly();
  const disk = sleepingDisk();
  const next = item(main4k, { ...copy1080, after: disk.after });
  const newer = post(next, { tracksFrom: 'none', deviceProfile: h264 });
  while (!looked.some((f) => f.includes(`${next}-1`))) await inMs(5);
  getSession(session)!.job!.failed = 'Invalid data found';
  assert.equal((await answer).statusCode, 500, 'no second try');
  disk.wake();
  assert.equal((await newer).statusCode, 200);
  assert.deepEqual(listSessions().map((x) => x.itemId), [next]);
});

/* ------------------------------- the way back ------------------------------ */

test('measured speed alone', async () => {
  const id = item(main4k, copy1080);
  const auto = await play(id, { tracksFrom: 'none', deviceProfile: hdrTv, adaptive: true, measuredBandwidth: 20_000 });
  isFile(auto, id, COPY);
  assert.equal(auto.decision.method, 'direct');
  assert.deepEqual(auto.mainFile, { mediaId: `${id}-0`, bitrate: 60_000, speedOnly: true });
  const byHand = await play(id, { tracksFrom: 'none', deviceProfile: { ...hdrTv, maxBitrate: 20_000 } });
  isFile(byHand, id, COPY);
  assert.equal(byHand.mainFile.speedOnly, false);
  // The main file converted for the speed keeps its own flag.
  const only = await play(item(main4k), { tracksFrom: 'none', deviceProfile: hdrTv, adaptive: true, measuredBandwidth: 20_000 });
  assert.equal(only.bandwidthLimited, true);
  assert.equal(only.mainFile.speedOnly, false);
});

test('a skip keeps the way back', async () => {
  const id = item({ ...main4k, subs: [text(4, 'eng')] }, { ...copy1080, subs: [text(3, 'eng')] });
  const skip = { mediaId: `${id}-1`, tracksFrom: `${id}-1`, audioStreamIndex: 1, subtitleShown: 3, startMs: 60_000 };
  const auto = await start(id, { ...skip, deviceProfile: hdrTv, adaptive: true, measuredBandwidth: 20_000 });
  assert.equal(auto.mediaId, `${id}-1`);
  assert.deepEqual(auto.mainFile, { mediaId: `${id}-0`, bitrate: 60_000, speedOnly: true });
  assert.equal(auto.audioIndex, 1);
  assert.equal(auto.subtitleIndex, 3);
  const byHand = await start(id, { ...skip, deviceProfile: { ...hdrTv, maxBitrate: 20_000 } });
  assert.equal(byHand.mediaId, `${id}-1`);
  assert.equal(byHand.mainFile.speedOnly, false);
  // A sound track the main file lacks: no way back to it.
  const dub = item(main4k, { ...copy1080, audio: frenchFirst });
  const stuck = await play(dub, { mediaId: `${dub}-1`, tracksFrom: `${dub}-1`, audioStreamIndex: 2, deviceProfile: { ...hdrTv, canSelectAudioTrack: true }, adaptive: true, measuredBandwidth: 20_000 });
  assert.equal(stuck.mainFile.speedOnly, false);
});

/* -------------------------- prepared starts, cache ------------------------- */

/** A short film that is really there. */
function realFilm(soundCodec: string): Buffer {
  const film = path.join(root, `real-${soundCodec}.mkv`);
  assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=20', '-f', 'lavfi', '-i', 'sine=d=20', '-shortest', '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', soundCodec, film]).status, 0);
  return fs.readFileSync(film);
}

test('prepared start and Play', async () => {
  const id = item(main4k, { ...copy1080, container: 'mkv', content: realFilm('aac') });
  const prepared = await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264 });
  assert.equal(prepared.json().warm, 'job', prepared.body);
  const job = warmSlots.entries()[0].job.spawned.job.id;
  const s = await start(id, { tracksFrom: `${id}-0` });
  assert.equal(s.mediaId, `${id}-1`);
  assert.equal((planCache as any).map.size, 1);
  assert.equal(getSession(s.sessionId)?.job?.id, job, 'the prepared repackaging became the session\'s');
});

const FILM = 20_000;
const MB = 1024 ** 2;
/** A 4K film with a copy to repackage that is really there. */
const shortFilm = (size: number) => item({ ...main4k, lengthMs: FILM }, { ...copy1080, container: 'mkv', content: realFilm('aac'), lengthMs: FILM, size });
const prepared = () => warmSlots.entries()[0]?.job.spawned;

test('Start Over without room for the whole film doesn\'t get what was prepared of the copy', async () => {
  for (const preparedAgain of [false, true]) {
    const id = shortFilm(5 * GB);
    db.run('INSERT INTO user_data (user_id, item_id, position_ms) VALUES (?, ?, ?)', user.id, id, FILM * 0.9);
    free = GB;
    await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264 });
    const resume = prepared();
    assert.match(resume.job.opts.input, new RegExp(`${id}-1`), 'the last tenth of the copy fits');
    assert.equal(resume.streamStartMs, FILM * 0.9);
    if (preparedAgain) {
      const r = await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264, startMs: 0 });
      assert.deepEqual([r.json().method, r.json().warm], ['transcode', 'job']);
      assert.match(prepared().job.opts.input, new RegExp(`${id}-0`), 'the main file is prepared instead');
    }
    const s = await start(id, { tracksFrom: 'none', startMs: 0 });
    assert.deepEqual([s.mediaId, s.method, s.streamStartMs], [`${id}-0`, 'transcode', 0]);
    const { opts } = getSession(s.sessionId)!.job!;
    assert.equal(opts.mode, 'transcode');
    assert.match(opts.input, new RegExp(`${id}-0`), 'the file the answer names');
    assert.equal(resume.job.killed, true);
    stopAllSessions();
  }
});

// Large enough that the few MB the converter really writes, also in folders that are about to be removed, don't matter.
test('what the prepared job has written itself doesn\'t count as used space', async () => {
  // Where the converter can't be paused (Windows), a prepared copy may be repackaged to its end before Play.
  for (const planGone of [false, true]) {
    const id = shortFilm(200 * MB);
    await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264, startMs: 0 });
    const { job } = prepared();
    write(job, 160 * MB);
    free = 60 * MB;
    if (planGone) planCache.invalidate();
    // The other device's start frees nothing of it.
    const other = await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264, startMs: 0, metered: true }, otherDevice);
    assert.equal(other.json().method, 'transcode');
    const s = await start(id, { tracksFrom: 'none', startMs: 0 });
    assert.equal(s.mediaId, `${id}-1`);
    assert.equal(getSession(s.sessionId)?.job?.id, job.id, 'the prepared repackaging became the session\'s');
    endAll();
    free = TB;
  }
  // Something else has filled the disk meanwhile.
  const id = shortFilm(200 * MB);
  await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264, startMs: 0 });
  write(prepared().job, 160 * MB);
  free = 2 * MB;
  assert.equal((await start(id, { tracksFrom: 'none', startMs: 0 })).mediaId, `${id}-0`);
});

test('what this device was playing doesn\'t count as used space: its next start frees it', async () => {
  for (const ended of ['by the new start', 'by the player, just before']) {
    const id = shortFilm(200 * MB);
    const first = await start(id, { tracksFrom: 'none', startMs: 0 });
    assert.equal(first.mediaId, `${id}-1`);
    const { job } = getSession(first.sessionId)!;
    write(job!, 160 * MB);
    free = 60 * MB;
    // Another device's start ends nothing here.
    const other = await post(`${id}/prepare`, { tracksFrom: 'none', deviceProfile: h264, startMs: 0, metered: true }, otherDevice);
    assert.equal(other.json().method, 'transcode');
    if (ended !== 'by the new start') {
      const r = await app.inject({ method: 'DELETE', url: `/api/v1/playback/sessions/${first.sessionId}`, headers: auth });
      assert.equal(r.statusCode, 200, r.body);
      assert.ok(fs.existsSync(job!.dir), 'its folder goes a moment later');
    }
    // A change of quality.
    const next = { tracksFrom: `${id}-1`, audioStreamIndex: 1, subtitleShown: null, startMs: 0 };
    const second = await start(id, { ...next, deviceProfile: { ...h264, maxBitrate: 20_000 } });
    assert.equal(second.mediaId, `${id}-1`, ended);
    // Something else has filled the disk: what is given back isn't enough.
    free = 2 * MB;
    assert.equal((await start(id, { ...next, deviceProfile: { ...h264, maxBitrate: 15_000 } })).mediaId, `${id}-0`);
    endAll();
    free = TB;
  }
});

test('a copy scanned long ago is read before it plays, the others are not', async () => {
  // Its sound was stored without the details, and as a format this browser plays.
  const longAgo = { ...copy1080, audio: [{ index: 1, codec: 'aac', language: 'eng', title: null, channels: 1, default: true }], content: realFilm('ac3') };
  const id = item({ ...main4k, audio: [sound(1, 'eng', { channels: 1 })] }, longAgo, { ...longAgo, width: 1280, height: 720 });
  const p = await play(id, { tracksFrom: 'none' });
  isFile(p, id, COPY);
  assert.equal(p.audio.codec, 'ac3');
  assert.equal(p.decision.audioCopy, false, 'decided on what the file really holds');
  const stored = (n: number) => JSON.parse(db.get<{ audio: string }>('SELECT audio FROM media WHERE id = ?', `${id}-${n}`)!.audio)[0].codec;
  assert.deepEqual([stored(1), stored(2)], ['ac3', 'aac']);
});

test('what a decision depends on makes another plan', async () => {
  const id = item({ ...main4k, audio: enFr, subs: [text(3, 'eng')] }, copy1080);
  const plans = () => (planCache as any).map.size;
  const prepare = (body: object) => post(`${id}/prepare`, { metered: true, deviceProfile: h264, ...body });
  await prepare({ tracksFrom: 'none' });
  await prepare({ tracksFrom: `${id}-0` });
  assert.equal(plans(), 1, 'without numbers it doesn\'t matter where they would be from');
  await prepare({});
  assert.equal(plans(), 2, 'an app without the field');
  await prepare({ tracksFrom: `${id}-0`, audioStreamIndex: 1 });
  await prepare({ tracksFrom: `${id}-1`, audioStreamIndex: 1 });
  assert.equal(plans(), 4, 'the same number of two files');
  await prepare({ tracksFrom: `${id}-0`, subtitleShown: null });
  await prepare({ tracksFrom: `${id}-0`, subtitleShown: 3 });
  assert.equal(plans(), 6, 'off, a subtitle and the viewer\'s rules');
  await prepare({ tracksFrom: 'none', fullTimeline: true });
  assert.equal(plans(), 7, 'a request that never gets a copy');
});

test('a changed subtitle language decides again', async () => {
  const id = item({ ...main4k, subs: [text(2, 'eng')] }, copy1080);
  const prepare = () => post(`${id}/prepare`, { metered: true, tracksFrom: 'none', deviceProfile: h264 });
  await prepare();
  for (const [i, prefs] of [{ subtitleLanguage: 'en' }, { secondarySubtitleLanguage: 'fr' }, { subtitleMode: 'off' }].entries()) {
    await setPrefs(prefs);
    await prepare();
    assert.equal((planCache as any).map.size, i + 2);
  }
  await setPrefs({ subtitleLanguage: null, secondarySubtitleLanguage: null, subtitleMode: 'auto' });
});

/* -------------------------------- the answer ------------------------------- */

test('the answer', async () => {
  const id = item({ ...main4k, subs: [text(2, 'eng')] }, { ...copy1080, subs: [text(4, 'eng')] });
  const s = await start(id, { tracksFrom: 'none' });
  assert.equal(s.mediaId, `${id}-1`);
  assert.equal(s.method, 'direct');
  assert.equal(s.audioIndex, 1);
  assert.equal(s.subtitleIndex, null);
  assert.deepEqual(s.mainFile, { mediaId: `${id}-0`, bitrate: 60_000, speedOnly: false });
  assert.ok(s.reasons.includes(PLAYING_COPY));
  assert.ok(sessionReasons(s.sessionId).includes(PLAYING_COPY));
  const on = await start(id, { tracksFrom: `${id}-0`, subtitleShown: 2 });
  assert.equal(on.subtitleIndex, 4);
  // The copy already plays: the numbers come from it now.
  assert.equal((await start(id, { mediaId: `${id}-1`, tracksFrom: `${id}-1`, subtitleShown: 4 })).subtitleIndex, 4);
  // Only the choice is skipped for a request that must convert.
  const forced = await start(id, { tracksFrom: `${id}-0`, subtitleShown: 2, forceTranscode: true });
  assert.equal(forced.mediaId, `${id}-0`);
  assert.equal(forced.method, 'transcode');
  assert.equal(forced.audioIndex, 1);
  assert.equal(forced.subtitleIndex, 2);
  assert.equal(forced.mainFile.mediaId, `${id}-0`);
});

test('the choice is in the debug log once per start, with the session', async () => {
  const id = item(main4k, copy1080);
  const s = await start(id, { tracksFrom: 'none' });
  const lines = recentLogLines(300).filter((l) => l.includes(s.sessionId) && /file choice/i.test(l));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], new RegExp(`${id}-1.*rule 3`));
  const old = await start(id, {});
  assert.deepEqual(recentLogLines(300).filter((l) => l.includes(old.sessionId) && /file choice/i.test(l)), []);
});

/* ---------------------------- unchanged for others --------------------------- */

test('unchanged for others: a song, a trailer preview, a full-timeline request, a title with one file, a title with a remote main file', async () => {
  const song = itemOf('track', { ...main4k, codec: null as any, container: 'flac', audio: [sound(0, 'eng', { codec: 'flac', formatLabel: 'FLAC' })], hdr: false }, { ...copy1080, codec: null as any });
  const film = item(main4k, copy1080);
  const single = item(main4k);
  const iptv = item(main4k, copy1080);
  db.run("UPDATE media SET path = NULL, remote_url = 'http://127.0.0.1:9/film.mkv' WHERE id = ?", `${iptv}-0`);
  const trailer = itemOf('video', main4k, copy1080);
  db.run("UPDATE items SET parent_id = ?, extra = ? WHERE id = ?", film, JSON.stringify({ extraType: 'trailer' }), trailer);
  for (const [name, id, body, answers] of [
    ['song', song, {}, false], ['preview', trailer, { preview: true }, false], ['full timeline', film, { fullTimeline: true }, true],
    ['one file', single, {}, true], ['remote', iptv, {}, true], ['forced', film, { forceTranscode: true }, true],
  ] as const) {
    const before = await play(id, body);
    const with_ = await play(id, { ...body, tracksFrom: 'none' });
    isFile(before, id, MAIN);
    assert.deepEqual(facts(with_), facts(before), name);
    assert.equal(!!with_.mainFile, answers, name);
  }
});

test('unchanged for others: Jellyfin apps', async () => {
  const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
  const { toGuid } = await import('../src/services/jellyfin/ids.ts');
  setJellyfinEnabled(true, user);
  const id = item(main4k, copy1080);
  const r = await app.inject({
    method: 'POST', url: `/jellyfin/Items/${toGuid('item', id)}/PlaybackInfo`, headers: { 'x-emby-token': tok, 'content-type': 'application/json' },
    payload: JSON.stringify({
      AutoOpenLiveStream: true, MediaSourceId: toGuid('media', `${id}-0`),
      DeviceProfile: {
        DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4,m4v', VideoCodec: 'h264', AudioCodec: 'aac' }],
        TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
      },
    }),
  });
  assert.equal(r.statusCode, 200, r.body);
  const plans = [...(planCache as any).map.values()].map((e: any) => e.plan);
  assert.ok(plans.length > 0);
  for (const p of plans) {
    assert.equal(p.choice, null);
    assert.equal(p.mainFile, undefined);
  }
  assert.ok(plans.some((p) => p.media.id === `${id}-0` && p.decision.method === 'transcode'), plans.map((p) => `${p.media.id} ${p.decision.method}`).join());
});

test('unchanged for others: Play To sends the main file', async () => {
  const renderers = await import('../src/services/renderers/index.ts');
  const { setKv } = await import('../src/services/settings.ts');
  setKv('renderers.settings', { enabled: true, mdns: false, allowPublicHosts: false, streamBaseUrl: null });
  const kodi = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const j = JSON.parse(body);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result: j.method === 'Player.GetActivePlayers' ? [{ playerid: 1, type: 'video' }] : {} }));
    });
  });
  const port = await new Promise<number>((r) => kodi.listen(0, '127.0.0.1', () => r((kodi.address() as AddressInfo).port)));
  try {
    const id = item(main4k, copy1080);
    const device = renderers._test.addKodi('127.0.0.1', port, 'Test Kodi');
    const r = await app.inject({ method: 'POST', url: `/api/v1/renderers/${device}/play`, headers: auth, payload: { itemId: id, startMs: 0 } });
    assert.equal(r.statusCode, 200, r.body);
    const s = listSessions().find((x) => x.itemId === id);
    assert.equal(getSession(s!.id)?.mediaId, `${id}-0`);
    assert.equal((planCache as any).map.size, 0, 'it never asks for a plan');
  } finally {
    renderers._test.reset();
    kodi.close();
  }
});
