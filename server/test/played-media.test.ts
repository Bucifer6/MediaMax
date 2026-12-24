// A title with several files: subtitle search, download and delete, AI subtitles, subtitle OCR, trick pictures and "what's
// this song?" are about the file the app names (the one it plays), and about the main (widest) file when it names none.
// Play To opens the main file and finds the viewer's tracks there. ffmpeg, fpcalc, AcoustID, OpenSubtitles, Kodi: stand-ins.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-played-'));
const ffmpegLog = path.join(root, 'ffmpeg-args.log');
const program = (name: string, script: string) => {
  const file = path.join(root, name);
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
};
process.env.MEDIAMAX_FPCALC = program('fpcalc', 'if [ "$1" = "-version" ]; then echo "fpcalc version 1.5.1"; exit 0; fi\necho \'{"duration": 12.0, "fingerprint": "AQADtSnippet"}\'');
// Queued OCR jobs stay queued.
process.env.MEDIAMAX_TESSERACT = '/nowhere/tesseract';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
(config as { ffmpeg: string }).ffmpeg = program('ffmpeg', `echo "$@" >> "${ffmpegLog}"\nfor last; do :; done\nhead -c 4096 /dev/zero > "$last"`);
const { authenticate, createUser, issueToken, updateMe } = await import('../src/services/auth.ts');
const { getSettings, setKv, updateSettings } = await import('../src/services/settings.ts');
const { updateMusicSettings } = await import('../src/services/music/settings.ts');
const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
const { autoDownload, buildQuery } = await import('../src/services/subtitleProviders/index.ts');
const { movieHash } = await import('../src/services/subtitleProviders/opensubtitles.ts');
const { getItem } = await import('../src/services/items.ts');
const { pickSubtitle } = await import('../src/services/playerPrefs.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const pairing = await import('../src/services/pairing.ts');
const songid = await import('../src/services/songid.ts');
const renderers = await import('../src/services/renderers/index.ts');
const { verifyStream } = await import('../src/services/renderers/stream.ts');
const { buildApp } = await import('../src/app.ts');
const { WebSocket } = await import('ws');

/* ----------------------------------- titles ----------------------------------- */

const now = new Date().toISOString();
db.insert('libraries', { id: 'played-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: now });

const sound = (index: number, language: string | null, o: object = {}) => ({ index, codec: 'aac', language, title: null, channels: 2, default: index === 1, formatLabel: 'AAC', ...o });
const text = (index: number, language: string, o: object = {}) => ({ index, codec: 'subrip', language, title: null, default: false, forced: false, external: false, ...o });
const pictures = (index: number, language: string) => text(index, language, { codec: 'hdmv_pgs_subtitle' });

const RELEASE: Record<string, string> = { uhd: '2160p.BluRay.x265-ONE', hd: '1080p.WEB-DL.x264-TWO' };
/** A title whose files are `<title>-<key>`; the widest is the main file. `name`: the file's own name, else one after its release. */
function title(id: string, files: Record<string, { width: number; audio?: object[]; subs?: object[]; url?: string; name?: string }>) {
  db.insert('items', { id, library_id: 'played-lib', type: 'movie', title: `Film ${id}`, sort_title: id, duration_ms: 7_200_000, added_at: now, updated_at: now });
  for (const [key, f] of Object.entries(files)) {
    const file = f.url ? null : path.join(root, id, f.name ?? `Film.${id}.2020.${RELEASE[key] ?? key}.mkv`);
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Large enough for a movie hash, and each its own.
      fs.writeFileSync(file, Buffer.alloc(200_000, file));
    }
    db.insert('media', {
      id: `${id}-${key}`, item_id: id, path: file, remote_url: f.url ?? null, container: 'mkv', duration_ms: 7_200_000, size: 200_000, width: f.width, height: Math.round(f.width * 9 / 16),
      video_codec: 'h264', audio: JSON.stringify(f.audio ?? [sound(1, 'eng')]), subs: JSON.stringify(f.subs ?? []), probed_at: now,
    });
  }
}
// The same tracks under other numbers.
title('film', {
  uhd: { width: 3840, audio: [sound(1, 'eng'), sound(2, 'fre')], subs: [text(3, 'eng'), text(4, 'fre'), pictures(5, 'fre')] },
  hd: { width: 1920, audio: [sound(1, 'fre'), sound(2, 'eng'), sound(7, 'jpn')], subs: [text(3, 'fre'), text(4, 'eng'), pictures(6, 'fre'), text(8, 'jpn')] },
});
title('other', { hd: { width: 1920, subs: [pictures(6, 'fre')] } });
const UHD = 'film-uhd';
const HD = 'film-hd';
const OTHER = 'other-hd';
const pathOf = (mediaId: string) => db.get<{ path: string }>('SELECT path FROM media WHERE id = ?', mediaId)!.path;

/* ----------------------------------- server ----------------------------------- */

const admin = await createUser({ username: 'played-admin', password: 'pw-123456', isAdmin: true });
const tok = issueToken(admin.id, { deviceId: 'played-phone', deviceName: 'Phone', platform: 'web' }).token;
const tvTok = issueToken(admin.id, { deviceId: 'played-tv', deviceName: 'TV', platform: 'web' }).token;
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${tok}` }, ...(payload ? { payload } : {}) });

const acoustid = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'ok', results: [] }));
});
/** What Kodi was told to play, as the claims in the signed links it got. */
let opened: { m: string; a: number | null; subtitle: number | null } | null = null;
const kodi = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const j = JSON.parse(body);
    const claims = (url: string) => verifyStream(url.split('/').pop()!.replace(/\.\w+$/, ''))!;
    let result: unknown = 'OK';
    if (j.method === 'Player.Open') opened = { m: claims(j.params.item.file).m, a: claims(j.params.item.file).a, subtitle: null };
    if (j.method === 'Player.AddSubtitle') opened!.subtitle = claims(j.params.subtitle).a;
    if (j.method === 'Player.GetActivePlayers') result = [{ playerid: 1, type: 'video' }];
    if (j.method === 'Application.GetProperties') result = { volume: 50, muted: false, name: 'Kodi' };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result }));
  });
});
const listen = async (s: http.Server) => {
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  return (s.address() as AddressInfo).port;
};
setProviderHttpOptions('acoustid', { base: `http://127.0.0.1:${await listen(acoustid)}/acoustid`, minIntervalMs: 0 });
const kodiPort = await listen(kodi);
setKv('renderers.settings', { enabled: true, mdns: false, allowPublicHosts: false, streamBaseUrl: null });
updateMusicSettings({ acoustid: { apiKey: 'song-key', autoIdentify: false, autoApplyScore: 0 } });
updateSettings({ openSubtitles: { ...getSettings().openSubtitles, apiKey: 'os-key' } });

const sockets: InstanceType<typeof WebSocket>[] = [];
after(async () => {
  for (const s of sockets) s.close();
  renderers._test.reset();
  await app.close();
  acoustid.close();
  kodi.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const lastClip = () => {
  const args = fs.readFileSync(ffmpegLog, 'utf8').trim().split('\n').at(-1)!.split(' ');
  return { file: args[args.indexOf('-i') + 1], audio: args[args.indexOf('-map') + 1] };
};

/* ---------------------------------- which file ---------------------------------- */

test('the named file, else the widest; a file of another title is not found', async () => {
  const { playedMedia } = await import('../src/services/playedMedia.ts');
  const notFound = { statusCode: 404 };
  assert.equal(playedMedia('film', HD)?.id, HD);
  assert.equal(playedMedia('film', HD)?.path, pathOf(HD), 'the whole row');
  for (const none of [undefined, null, '']) assert.equal(playedMedia('film', none)?.id, UHD);
  assert.throws(() => playedMedia('film', OTHER), notFound);
  assert.throws(() => playedMedia('film', 'gone'), notFound);
  assert.equal(playedMedia('no-such-title', null), undefined);

  // A provider's file is not on this server.
  title('mixed', { vod: { width: 3840, url: 'http://provider.example/film.mkv' }, disk: { width: 1280 } });
  assert.equal(playedMedia('mixed', null)?.id, 'mixed-vod');
  assert.equal(playedMedia('mixed', null, { localOnly: true })?.id, 'mixed-disk');
  assert.equal(playedMedia('mixed', 'mixed-disk', { localOnly: true })?.id, 'mixed-disk');
  assert.equal(playedMedia('mixed', 'mixed-vod', { localOnly: true }), undefined, 'the named one or none, never another');
  assert.throws(() => playedMedia('mixed', OTHER, { localOnly: true }), notFound);

  // Two as wide: the one the title page lists first. Among local files the database picks, by its statistics: as ever too.
  title('twice', { z: { width: 1920 }, a: { width: 1920 }, small: { width: 1280 } });
  const asEver = (local: string) => db.get<{ id: string }>(`SELECT id FROM media WHERE item_id = ? ${local} ORDER BY COALESCE(width,0) DESC LIMIT 1`, 'twice')!.id;
  const first: (string | undefined)[] = [];
  for (const statistics of ['none', 'fresh']) {
    if (statistics === 'fresh') db.exec('ANALYZE');
    assert.equal(playedMedia('twice', null)?.id, getItem(admin, 'twice', true).media![0].id);
    assert.equal(playedMedia('twice', null)?.id, asEver(''));
    first.push(playedMedia('twice', null, { localOnly: true })?.id);
    assert.equal(first.at(-1), asEver('AND path IS NOT NULL'));
    assert.equal(first.at(-1), asEver("AND path IS NOT NULL AND path NOT LIKE 'http%'"));
  }
  assert.deepEqual(first, ['twice-a', 'twice-z']);
});

/* ----------------------------------- subtitles ---------------------------------- */

/**
 * OpenSubtitles, for as long as `run` takes: every search finds one subtitle, with the number `found` gives for the movie
 * hash. Returns the movie hashes searched for and the numbers of the subtitles downloaded.
 */
async function withOpenSubtitles(run: () => Promise<void>, found: (hash: string | null) => number = () => 11) {
  const real = globalThis.fetch;
  const hashes: (string | null)[] = [];
  const downloads: number[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === 'files.example') return new Response(`1\n00:00:01,000 --> 00:00:02,000\nHello from ${url.pathname.slice(1)}\n`);
    if (url.host !== 'api.opensubtitles.com') return real(input, init);
    if (url.pathname.endsWith('/download')) {
      downloads.push(JSON.parse(String(init!.body)).file_id);
      return Response.json({ link: `https://files.example/${downloads.at(-1)}` });
    }
    hashes.push(url.searchParams.get('moviehash'));
    return Response.json({ data: [{ attributes: { language: 'en', release: `Film.film.2020.${RELEASE.hd}`, files: [{ file_id: found(hashes.at(-1)!), file_name: 'x.srt' }] } }] });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = real;
  }
  return { hashes, downloads };
}
const subtitleFiles = (mediaId: string) => db.all<{ path: string }>('SELECT path FROM subtitle_downloads WHERE media_id = ?', mediaId).map((r) => r.path);

test('subtitle search asks for the release that plays', async () => {
  assert.notEqual(movieHash(pathOf(HD)), movieHash(pathOf(UHD)));
  const asked = (mediaId?: string) => {
    const q = buildQuery('film', ['en'], mediaId);
    return [q.media, q.releaseName, q.movieHash];
  };
  const about = (id: string) => [{ id, path: pathOf(id), size: 200_000 }, path.basename(pathOf(id)), movieHash(pathOf(id))];
  assert.deepEqual(asked(HD), about(HD));
  assert.deepEqual(asked(), about(UHD));
  assert.throws(() => asked(OTHER), { statusCode: 404 });

  const { hashes } = await withOpenSubtitles(async () => {
    const hd = await call('GET', `/items/film/subtitles/search?languages=en&mediaId=${HD}`);
    assert.equal(hd.statusCode, 200, hd.body);
    const main = await call('GET', '/items/film/subtitles/search?languages=en');
    assert.ok(hd.json()[0].score > main.json()[0].score, 'the hit is named after the 1080p file');
    assert.equal((await call('GET', `/items/film/subtitles/search?languages=en&mediaId=${OTHER}`)).statusCode, 404);
    // Sent twice: not a file's id.
    assert.equal((await call('GET', `/items/film/subtitles/search?languages=en&mediaId=${HD}&mediaId=${UHD}`)).statusCode, 200);
  });
  assert.deepEqual(hashes, [HD, UHD, UHD].map((id) => movieHash(pathOf(id))));
});

test('a subtitle is saved with, and deleted from, the file that plays', async () => {
  const download = (body: object) => call('POST', '/items/film/subtitles/download', { fileId: '11', language: 'en', release: `Film.film.2020.${RELEASE.hd}`, ...body });
  await withOpenSubtitles(async () => {
    assert.equal((await download({ mediaId: OTHER })).statusCode, 404);
    const hd = await download({ mediaId: HD });
    assert.equal(hd.statusCode, 200, hd.body);
    assert.deepEqual([HD, UHD, OTHER].map((id) => subtitleFiles(id).length), [1, 0, 0]);
    assert.ok(hd.json().media.find((m: { id: string }) => m.id === HD).subtitleStreams.some((s: { index: number }) => s.index === 2000));
    assert.equal((await download({})).statusCode, 200);
    assert.equal((await download({ mediaId: 5 })).statusCode, 200);
    assert.deepEqual([HD, UHD, OTHER].map((id) => subtitleFiles(id).length), [1, 1, 0]);
  });
  const score = (mediaId: string) => db.get<{ score: number }>('SELECT score FROM subtitle_downloads WHERE media_id = ?', mediaId)!.score;
  assert.ok(score(HD) > score(UHD), 'rated against the file it is saved with');

  // The first download of every file is number 2000.
  const [hdFile] = subtitleFiles(HD);
  const [uhdFile] = subtitleFiles(UHD);
  assert.equal((await call('DELETE', `/items/film/subtitles/2000?mediaId=${OTHER}`)).statusCode, 404);
  assert.deepEqual([hdFile, uhdFile].map((f) => fs.existsSync(f)), [true, true]);
  assert.equal((await call('DELETE', `/items/film/subtitles/2000?mediaId=${HD}`)).statusCode, 200);
  assert.deepEqual([hdFile, uhdFile].map((f) => fs.existsSync(f)), [false, true]);
  assert.equal((await call('DELETE', '/items/film/subtitles/2000')).statusCode, 200);
  assert.equal(fs.existsSync(uhdFile), false);
});

test('next to the video: files that differ only in their extension keep a subtitle each', async (t) => {
  title('stems', { uhd: { width: 3840, name: 'Stems (2020).mkv' }, hd: { width: 1920, name: 'Stems (2020).mp4' }, sd: { width: 640, name: 'Stems (2020).avi' } });
  const [uhd, hd, sd] = ['stems-uhd', 'stems-hd', 'stems-sd'];
  const beside = (name: string) => path.join(root, 'stems', name);
  const plain = beside('Stems (2020).en.srt');
  const tagged = beside('Stems (2020).en.opensubtitles.srt');
  updateSettings({ subtitles: { ...getSettings().subtitles!, saveMode: 'sidecar' } });
  t.after(() => updateSettings({ subtitles: { ...getSettings().subtitles!, saveMode: 'data' } }));

  const download = async (fileId: string, mediaId?: string) => {
    const r = await call('POST', '/items/stems/subtitles/download', { fileId, language: 'en', mediaId });
    assert.equal(r.statusCode, 200, r.body);
  };
  const remove = async (index: number, mediaId?: string) => (await call('DELETE', `/items/stems/subtitles/${index}${mediaId ? `?mediaId=${mediaId}` : ''}`)).statusCode;
  const textOf = (file: string) => /Hello from (\d+)/.exec(fs.readFileSync(file, 'utf8'))![1];
  /** The numbers a file's list has, and that every subtitle in it is there. */
  const listed = (mediaId: string) => (JSON.parse(db.get<{ subs: string }>('SELECT subs FROM media WHERE id = ?', mediaId)!.subs) as { index: number; path: string }[]).map((s) => {
    assert.ok(fs.existsSync(s.path), `${mediaId} lists ${path.basename(s.path)}, which is gone`);
    return s.index;
  }).sort();

  await withOpenSubtitles(async () => {
    await download('31');
    assert.deepEqual([subtitleFiles(uhd), textOf(plain)], [[plain], '31']);
    await download('32', hd);
    assert.deepEqual([subtitleFiles(uhd), textOf(plain)], [[plain], '31'], "the main file's subtitle is left alone");
    assert.deepEqual([subtitleFiles(hd), textOf(tagged)], [[tagged], '32']);
    // Both names belong to other files: the data folder.
    await download('33', sd);
    const [inData] = subtitleFiles(sd);
    assert.ok(inData.startsWith(path.join(config.dataDir, 'subtitles', sd)), inData);
    assert.deepEqual([plain, tagged, inData].map(textOf), ['31', '32', '33']);
    // A file's own subtitle is replaced, as ever.
    await download('34');
    await download('35', hd);
    assert.deepEqual([plain, tagged, inData].map(textOf), ['34', '35', '33']);
    assert.deepEqual([uhd, hd, sd].map((id) => subtitleFiles(id).length), [1, 1, 1]);
  });

  // Each can delete its own (3000: next to the video, 2000: data folder); the others' are listed, not deletable.
  assert.deepEqual([uhd, hd, sd].map(listed), [[1000, 3000], [1000, 3000], [1000, 1001, 2000]]);
  assert.equal(await remove(3000), 200);
  assert.deepEqual([plain, tagged].map((f) => fs.existsSync(f)), [false, true]);
  assert.deepEqual([uhd, hd, sd].map(listed), [[1000], [3000], [1000, 2000]]);
  assert.equal(await remove(3000), 404);
  assert.equal(await remove(3000, hd), 200);
  assert.equal(fs.existsSync(tagged), false);
  assert.deepEqual([uhd, hd, sd].map(listed), [[], [], [2000]]);
  assert.equal(await remove(2000, sd), 200);
  assert.deepEqual([uhd, hd, sd].flatMap(subtitleFiles), []);
});

test('next to the video: a file that takes the place of one with another extension takes its subtitle over with the next download', async (t) => {
  title('upgrade', { old: { width: 1280, name: 'Upgrade (2020).mkv' }, new: { width: 1920, name: 'Upgrade (2020).mp4' } });
  const [plain, tagged] = ['Upgrade (2020).en.srt', 'Upgrade (2020).en.opensubtitles.srt'].map((name) => path.join(root, 'upgrade', name));
  updateSettings({ subtitles: { ...getSettings().subtitles!, saveMode: 'sidecar' } });
  t.after(() => updateSettings({ subtitles: { ...getSettings().subtitles!, saveMode: 'data' } }));
  const download = async (fileId: string, mediaId: string) => {
    const r = await call('POST', '/items/upgrade/subtitles/download', { fileId, language: 'en', mediaId });
    assert.equal(r.statusCode, 200, r.body);
  };
  await withOpenSubtitles(async () => {
    await download('41', 'upgrade-old');
    // What a scan does when the old file is gone. The subtitle stays, and so does its record.
    fs.rmSync(pathOf('upgrade-old'));
    db.run('DELETE FROM media WHERE id = ?', 'upgrade-old');
    assert.deepEqual([subtitleFiles('upgrade-old'), fs.existsSync(plain)], [[plain], true]);
    await download('42', 'upgrade-new');
  });
  assert.match(fs.readFileSync(plain, 'utf8'), /Hello from 42/);
  assert.deepEqual([subtitleFiles('upgrade-new'), subtitleFiles('upgrade-old'), fs.existsSync(tagged)], [[plain], [], false], 'one subtitle, and it is the new file\'s');
  assert.equal((await call('DELETE', '/items/upgrade/subtitles/3000')).statusCode, 200);
  assert.equal(fs.existsSync(plain), false);
});

/** "Download missing subtitles" in English for the files of these titles. */
async function missingSubtitles(titles: string[], numbers: Record<string, number>, saveMode: 'data' | 'sidecar' = 'data') {
  const before = getSettings().subtitles!;
  updateSettings({ subtitles: { ...before, languages: ['en'], minScore: 0, saveMode } });
  const byHash = new Map(Object.entries(numbers).map(([mediaId, n]) => [movieHash(pathOf(mediaId)), n]));
  let saved = 0;
  try {
    const { hashes, downloads } = await withOpenSubtitles(async () => {
      saved = await autoDownload(() => {}, (file) => titles.includes(path.basename(path.dirname(file))));
    }, (hash) => byHash.get(hash) ?? 0);
    return { saved, searches: hashes.length, downloads: downloads.sort() };
  } finally {
    updateSettings({ subtitles: before });
  }
}
const nothing = { saved: 0, searches: 0, downloads: [] };
const numbersOf = (mediaId: string) => db.all<{ n: string }>('SELECT provider_file_id n FROM subtitle_downloads WHERE media_id = ?', mediaId).map((r) => Number(r.n));

test('"Download missing subtitles" gets each file its own, and nothing on the next run', async () => {
  title('auto', { uhd: { width: 3840 }, hd: { width: 1920 } });
  title('half', { uhd: { width: 3840, subs: [text(3, 'eng')] }, hd: { width: 1920 } });
  title('single', { hd: { width: 1920 } });
  const titles = ['auto', 'half', 'single'];
  const numbers = { 'auto-uhd': 41, 'auto-hd': 42, 'half-uhd': 43, 'half-hd': 44, 'single-hd': 45 };
  assert.deepEqual(await missingSubtitles(titles, numbers), { saved: 4, searches: 4, downloads: [41, 42, 44, 45] });
  assert.deepEqual(['auto-uhd', 'auto-hd', 'half-uhd', 'half-hd', 'single-hd'].map(numbersOf), [[41], [42], [], [44], [45]]);
  assert.deepEqual(await missingSubtitles(titles, numbers), nothing);
});

test('"Download missing subtitles" fetches a subtitle that fits several files of a title once', async () => {
  for (const id of ['same-a', 'same-b']) title(id, { uhd: { width: 3840 }, hd: { width: 1920 } });
  const files = ['same-a-uhd', 'same-a-hd', 'same-b-uhd', 'same-b-hd'];
  const numbers = { 'same-a-uhd': 51, 'same-a-hd': 51, 'same-b-uhd': 52, 'same-b-hd': 52 };
  assert.deepEqual(await missingSubtitles(['same-a', 'same-b'], numbers), { saved: 4, searches: 4, downloads: [51, 52] });
  assert.deepEqual(files.map(numbersOf), [[51], [51], [52], [52]]);
  for (const id of files) assert.match(fs.readFileSync(subtitleFiles(id)[0], 'utf8'), new RegExp(`Hello from ${numbers[id as keyof typeof numbers]}`));
  assert.deepEqual(await missingSubtitles(['same-a', 'same-b'], numbers), nothing);

  // Next to the video, one subtitle is there for both files of that name.
  title('beside', { uhd: { width: 3840, name: 'Beside (2020).mkv' }, hd: { width: 1920, name: 'Beside (2020).mp4' } });
  const first = await missingSubtitles(['beside'], { 'beside-uhd': 53, 'beside-hd': 54 }, 'sidecar');
  assert.deepEqual([first.saved, first.searches, first.downloads.length], [1, 1, 1]);
  assert.deepEqual(fs.readdirSync(path.join(root, 'beside')).sort(), ['Beside (2020).en.srt', 'Beside (2020).mkv', 'Beside (2020).mp4']);
  assert.deepEqual(await missingSubtitles(['beside'], {}, 'sidecar'), nothing);
});

test('next to the video: a file whose name goes on after another file\'s name keeps its subtitle to itself', async (t) => {
  const films = path.join(root, 'labels');
  const folderOf = (name: string) => /^\w+ \(\d+\)/.exec(name)![0];
  const put = (name: string, content: string | Buffer = Buffer.alloc(200_000, name)) => {
    fs.mkdirSync(path.join(films, folderOf(name)), { recursive: true });
    fs.writeFileSync(path.join(films, folderOf(name), name), content);
  };
  const remove = (name: string) => fs.rmSync(path.join(films, folderOf(name), name));
  // Each with the number of the subtitle that fits it. "uhd" could be a language, and "Forced" the kind of a subtitle.
  const fits: Record<string, number> = {
    'Cut (2020).mkv': 61, 'Cut (2020) - Extended.mkv': 62, 'Size (2021) - 4K.mkv': 63, 'Size (2021).mkv': 64,
    'Dots (2022).mkv': 65, 'Dots (2022).uhd.mkv': 66, 'Dots (2022) - Forced.mkv': 67,
  };
  for (const name of Object.keys(fits)) put(name);
  const folders = [...new Set(Object.keys(fits).map(folderOf))];
  db.insert('libraries', { id: 'labels-lib', name: 'Labels', type: 'movies', paths: JSON.stringify([films]), fetch_metadata: 0, created_at: now });
  t.after(() => db.run('DELETE FROM libraries WHERE id = ?', 'labels-lib'));
  const row = (name: string) => db.get<{ id: string; item_id: string; subs: string }>("SELECT id, item_id, subs FROM media WHERE path LIKE '%' || ?", path.sep + name)!;
  const list = (name: string) => (JSON.parse(row(name).subs) as { index: number; path: string; language: string; title: string | null; forced: boolean; default: boolean }[]).map((s) => {
    assert.ok(fs.existsSync(s.path), `${name} lists ${path.basename(s.path)}, which is gone`);
    return s;
  });
  const names = (name: string) => list(name).map((s) => path.basename(s.path)).sort();
  /** The number of the subtitle that an English viewer gets with this file. */
  const plays = (name: string) => {
    const s = pickSubtitle(list(name), { subtitleMode: 'auto', subtitleLanguage: 'en' });
    return s && Number(/Hello from (\d+)/.exec(fs.readFileSync(s.path, 'utf8'))![1]);
  };
  const all = () => Object.fromEntries(Object.keys(fits).map((name) => [name, plays(name)]));
  const run = () => missingSubtitles(folders, Object.fromEntries(Object.entries(fits).map(([name, n]) => [row(name).id, n])), 'sidecar');

  await scanLibrary('labels-lib');
  assert.equal(new Set(Object.keys(fits).map((name) => row(name).item_id)).size, 3, 'versions of three films');
  assert.deepEqual((await run()).downloads, Object.values(fits));
  assert.deepEqual(all(), fits, 'after the download');
  await scanLibrary('labels-lib');
  assert.deepEqual(all(), fits, 'after the next scan');
  assert.deepEqual(names('Cut (2020).mkv'), ['Cut (2020).en.srt']);
  assert.deepEqual(names('Dots (2022).mkv'), ['Dots (2022).en.srt']);
  assert.deepEqual(await run(), nothing);

  // What people put there is listed as ever, whatever stands after the film's name.
  const theirs = ['Cut (2020) - Extended.fr.srt', 'Cut (2020) - Old.en.srt', 'Cut (2020).Romanian.srt', 'Cut (2020).de.forced.srt'];
  for (const name of theirs) put(name, '1\n00:00:01,000 --> 00:00:02,000\nHello from 7\n');
  await scanLibrary('labels-lib');
  assert.deepEqual(names('Cut (2020).mkv'), [...theirs, 'Cut (2020).en.srt'].sort());
  assert.deepEqual(names('Cut (2020) - Extended.mkv'), ['Cut (2020) - Extended.en.srt', 'Cut (2020) - Extended.fr.srt']);
  theirs.forEach(remove);

  // An .mp4 takes the place of the 4K .mkv: the subtitle is the new file's, not the plain one's.
  remove('Size (2021) - 4K.mkv');
  put('Size (2021) - 4K.mp4');
  await scanLibrary('labels-lib');
  assert.equal(row('Size (2021) - 4K.mkv'), undefined);
  assert.deepEqual([plays('Size (2021) - 4K.mp4'), names('Size (2021).mkv')], [63, ['Size (2021).en.srt']]);
  // Gone for good: the plain film still plays its own.
  remove('Size (2021) - 4K.mp4');
  await scanLibrary('labels-lib');
  assert.deepEqual([plays('Size (2021).mkv'), names('Size (2021).mkv')], [64, ['Size (2021).en.srt']]);

  const copy = row('Cut (2020) - Extended.mkv');
  assert.equal((await call('DELETE', `/items/${copy.item_id}/subtitles/3000?mediaId=${copy.id}`)).statusCode, 200);
  assert.deepEqual([names('Cut (2020) - Extended.mkv'), names('Cut (2020).mkv')], [[], ['Cut (2020).en.srt']]);
});

test('"Generate with AI" listens to the file that plays', async () => {
  const queue = (body: object) => call('POST', '/ai/subtitles/queue', { itemId: 'film', language: 'ro', ...body });
  const queued = () => db.all<{ media_id: string }>('SELECT media_id FROM ai_subtitle_jobs ORDER BY rowid').map((r) => r.media_id);
  const other = await queue({ mediaId: OTHER });
  assert.equal(other.statusCode, 404, other.body);
  assert.deepEqual(queued(), []);
  assert.equal((await queue({ mediaId: HD })).json().mediaId, HD);
  assert.deepEqual(queued(), [HD]);
  assert.equal((await queue({})).json().mediaId, UHD);
  assert.deepEqual(queued(), [HD, UHD]);
  assert.equal((await queue({ language: '?' })).statusCode, 400, 'other mistakes as before');
});

test('"Convert to text" lists and reads the bitmap subtitles of the file that plays', async () => {
  const listed = async (query = '') => (await call('GET', `/items/film/subtitles/ocr${query}`)).json().tracks.map((t: { index: number; job: { mediaId: string } | null }) => [t.index, t.job?.mediaId ?? null]);
  const queue = (body: object) => call('POST', '/admin/subtitles/ocr/queue', { itemId: 'film', ...body });
  assert.deepEqual(await listed(`?mediaId=${HD}`), [[6, null]]);
  assert.deepEqual(await listed(), [[5, null]]);
  assert.equal((await call('GET', `/items/film/subtitles/ocr?mediaId=${OTHER}`)).statusCode, 404);

  const other = await queue({ index: 6, mediaId: OTHER });
  assert.equal(other.statusCode, 404, other.body);
  assert.equal((await queue({ index: 6 })).statusCode, 400, 'the 4K file has no such track');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM subtitle_ocr_jobs')!.n, 0);
  assert.deepEqual((await queue({ index: 6, mediaId: HD })).json().map((j: { mediaId: string }) => j.mediaId), [HD]);
  assert.deepEqual((await queue({})).json().map((j: { mediaId: string }) => j.mediaId), [UHD]);
  assert.deepEqual(db.all('SELECT media_id, stream_index FROM subtitle_ocr_jobs ORDER BY rowid').map((r) => [r.media_id, r.stream_index]), [[HD, 6], [UHD, 5]]);
  assert.deepEqual(await listed(`?mediaId=${HD}`), [[6, HD]]);
});

/* -------------------------- trick pictures and song search -------------------------- */

for (const id of [UHD, HD, OTHER]) {
  const dir = path.join(config.dataDir, 'trickplay', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ intervalMs: 10_000, width: 320, height: 180, columns: 10, rows: 10, count: 5, sheets: 1, mtime: 1 }));
}

test('trick pictures of the file that plays', async () => {
  assert.equal((await call('GET', `/items/film/trickplay?mediaId=${HD}`)).json().mediaId, HD);
  assert.equal((await call('GET', '/items/film/trickplay')).json().mediaId, UHD);
  assert.equal((await call('GET', `/items/film/trickplay?mediaId=${OTHER}`)).statusCode, 404);
});

test('a song is looked up in the file that plays, and remembered for that file', async () => {
  const at = (mediaId?: string) => songid.identifyAt(admin, admin, 'film', 600_000, 1, mediaId);
  assert.equal((await at(HD)).cached, false);
  assert.equal(lastClip().file, pathOf(HD));
  assert.equal((await at()).cached, false, 'another file: not the same answer');
  assert.equal(lastClip().file, pathOf(UHD));
  assert.deepEqual([(await at(HD)).cached, (await at()).cached, (await at(UHD)).cached], [true, true, true]);

  const own = (body: object) => call('POST', '/songid/items/film', { positionMs: 1_200_000, ...body });
  assert.equal((await own({ mediaId: HD })).statusCode, 200);
  assert.equal(lastClip().file, pathOf(HD));
  assert.equal((await own({})).statusCode, 200);
  assert.equal(lastClip().file, pathOf(UHD));
  assert.equal((await own({ mediaId: OTHER })).statusCode, 404);
  songid._resetSongId();
});

test('a paired TV: trick pictures and song search of the file it says it plays, never an error because of it', async () => {
  const tvId = authenticate(tvTok)!.deviceRowId;
  const ticket = (await app.inject({ method: 'POST', url: '/api/v1/auth/ws-ticket', headers: { authorization: `Bearer ${tvTok}` }, payload: {} })).json().ticket as string;
  const tv = new WebSocket(`ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/ws?ticket=${encodeURIComponent(ticket)}`);
  sockets.push(tv);
  await once(tv, 'open');
  let position = 1_800_000;
  /** What the phone is shown, and which file and sound track the song is looked for in. */
  const playing = async (state: object) => {
    position += 60_000;
    tv.send(JSON.stringify({ type: 'remote.state', state: { itemId: 'film', title: 'Film', positionMs: position, durationMs: 7_200_000, paused: false, volume: null, ...state } }));
    for (let i = 0; i < 200 && pairing.tvState(tvId)?.positionMs !== position; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(pairing.tvState(tvId)?.positionMs, position);
    const shown = await call('GET', `/pair/targets/${tvId}/now`);
    assert.equal(shown.statusCode, 200, shown.body);
    const { mediaId, sheets } = shown.json().trickplay;
    assert.ok(sheets[0].includes(`/trickplay/${mediaId}/0.jpg`));
    const song = await call('POST', `/pair/targets/${tvId}/identify-song`, {});
    assert.equal(song.statusCode, 200, song.body);
    assert.equal(song.json().available, true, song.body);
    return [pairing.tvState(tvId)!.mediaId, mediaId, lastClip().file, lastClip().audio];
  };
  assert.deepEqual(await playing({ mediaId: HD, audioIndex: 2 }), [HD, HD, pathOf(HD), '0:2']);
  assert.deepEqual(await playing({ audioIndex: 2 }), [undefined, UHD, pathOf(UHD), '0:2'], 'a TV that names no file');
  // The state already names the next film, the file is still the last one's, and so is the number of the sound track.
  assert.deepEqual(await playing({ mediaId: OTHER, audioIndex: 7 }), [OTHER, UHD, pathOf(UHD), '0:a:0']);
  assert.deepEqual(await playing({ mediaId: 'x'.repeat(65) }), [null, UHD, pathOf(UHD), '0:a:0']);
  assert.deepEqual(await playing({ mediaId: { id: HD } }), [null, UHD, pathOf(UHD), '0:a:0']);
});

/* ------------------------------------ Play To ----------------------------------- */

test('Play To opens the main file with the tracks heard and shown in the other one', async () => {
  const device = renderers._test.addKodi('127.0.0.1', kodiPort, 'Kodi');
  const play = async (body: object) => {
    opened = null;
    const r = await call('POST', `/renderers/${device}/play`, { itemId: 'film', startMs: 0, ...body });
    assert.equal(r.statusCode, 200, r.body);
    return opened as typeof opened;
  };
  const setPrefs = (preferences: object) => updateMe(admin.id, { preferences } as Parameters<typeof updateMe>[1]);
  setPrefs({ audioLanguage: null, subtitleMode: 'off' });

  assert.deepEqual(await play({ tracksFrom: HD, audioStreamIndex: 1, subtitleStreamIndex: 3 }), { m: UHD, a: 2, subtitle: 4 }, 'French is number 2 and 4 here');
  assert.deepEqual(await play({ tracksFrom: HD, audioStreamIndex: 2, subtitleStreamIndex: null }), { m: UHD, a: 1, subtitle: null });
  // A device is only given text: the picture subtitle of the copy has a text one like it here.
  assert.deepEqual(await play({ tracksFrom: HD, audioStreamIndex: 1, subtitleStreamIndex: 6 }), { m: UHD, a: 2, subtitle: 4 });

  // Numbers of the file that plays are used as they are, as from an app that doesn't say.
  for (const from of [{}, { tracksFrom: UHD }, { tracksFrom: 'none' }]) {
    assert.deepEqual(await play({ ...from, audioStreamIndex: 1, subtitleStreamIndex: 3 }), { m: UHD, a: 1, subtitle: 3 });
    assert.deepEqual(await play(from), { m: UHD, a: null, subtitle: null });
  }
  assert.deepEqual(await play({ mediaId: HD, tracksFrom: HD, audioStreamIndex: 7, subtitleStreamIndex: 8 }), { m: HD, a: 7, subtitle: 8 });
  assert.deepEqual(await play({ tracksFrom: HD }), { m: UHD, a: null, subtitle: null }, 'no numbers: as ever');
  // Two like tracks without a title: the second one stays the second.
  title('twins', { uhd: { width: 3840, audio: [sound(1, 'eng'), sound(2, 'eng')], subs: [text(3, 'eng'), text(4, 'eng')] } });
  assert.deepEqual(await play({ itemId: 'twins', tracksFrom: 'twins-uhd', audioStreamIndex: 2, subtitleStreamIndex: 4 }), { m: 'twins-uhd', a: 2, subtitle: 4 });

  // Japanese is missing here, a file that is gone or another title's says nothing: the viewer's settings.
  const japanese = { tracksFrom: HD, audioStreamIndex: 7, subtitleStreamIndex: 8 };
  assert.deepEqual(await play(japanese), { m: UHD, a: 1, subtitle: null }, 'none set: the sound the file starts with');
  setPrefs({ audioLanguage: 'fr', subtitleMode: 'always', subtitleLanguage: 'en' });
  assert.deepEqual(await play(japanese), { m: UHD, a: 2, subtitle: 3 });
  assert.deepEqual(await play({ ...japanese, subtitleStreamIndex: null }), { m: UHD, a: 2, subtitle: null }, 'off stays off');
  for (const from of ['gone', OTHER]) assert.deepEqual(await play({ tracksFrom: from, audioStreamIndex: 1, subtitleStreamIndex: 4 }), { m: UHD, a: 2, subtitle: 3 });
});
