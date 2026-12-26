// Sidecar files next to media: what a link in a library may lead to, on every way one is read.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const auth = await import('../src/services/auth.ts');
const { extractSubtitle, utf8Sidecar } = await import('../src/services/subtitles.ts');
const { refreshMediaSubs, saveSubtitle } = await import('../src/services/subtitleProviders/storage.ts');
const { getMetadataSettings, updateMetadataSettings } = await import('../src/services/metadata/config.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr58-')));
after(async () => {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});
// Lyrics must come from the files here, never from the internet.
updateMetadataSettings({ providers: { ...getMetadataSettings().providers, lrclib: { enabled: false, apiKey: null } } });

const noLinks = process.platform === 'win32'; // creating a file link needs a privilege there
const now = '2026-01-01T00:00:00.000Z';
const srt = (text: string) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n\n`;
const folder = (...parts: string[]) => {
  const dir = path.join(root, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const addLibrary = (id: string, type: string, dir: string) =>
  db.insert('libraries', { id, name: id, type, paths: JSON.stringify([dir]), fetch_metadata: 0, created_at: now });
function addMedia(id: string, library: string, type: string, file: string) {
  fs.writeFileSync(file, 'x');
  db.insert('items', { id, library_id: library, type, title: id, sort_title: id, added_at: now, updated_at: now });
  db.insert('media', { id: `${id}-m`, item_id: id, path: file, mtime: 1, subs: '[]' });
}
const admin = await auth.createUser({ username: 'sr58-admin', password: 'pw-123456', isAdmin: true });
const viewer = await auth.createUser({ username: 'sr58-viewer', password: 'pw-123456' });
const token = auth.issueToken(viewer.id, { deviceId: 'sr58' }).token;
const get = (url: string) => app.inject({ url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` } });

const films = folder('films');
const other = folder('other-drive');
addLibrary('sr58-films', 'movies', films);
/** A file in the server's own data folder, and one of the system's: neither is a sidecar, whatever links to it. */
const inData = path.join(config.dataDir, 'sr58-private.txt');
fs.writeFileSync(inData, srt('server data'));
const SYSTEM_FILE = '/etc/passwd';

test('subtitles: a link to the server data or a system file is not served; ordinary ones and links to another drive are', { skip: noLinks }, async () => {
  addMedia('sr58-film', 'sr58-films', 'movie', path.join(films, 'Film (2020).mkv'));
  fs.writeFileSync(path.join(other, 'spanish.srt'), srt('from another drive'));
  fs.writeFileSync(path.join(films, 'Film (2020).en.srt'), srt('ordinary'));
  fs.symlinkSync(path.join(other, 'spanish.srt'), path.join(films, 'Film (2020).es.srt'));
  fs.symlinkSync(inData, path.join(films, 'Film (2020).fr.srt'));
  fs.symlinkSync(SYSTEM_FILE, path.join(films, 'Film (2020).de.srt'));
  refreshMediaSubs('sr58-film-m');
  // What Vibe downloads itself: into the data folder, and next to the video.
  const own = { mediaId: 'sr58-film-m', videoPath: path.join(films, 'Film (2020).mkv'), ext: 'srt', flag: 'std', provider: 'opensubtitles', release: null, score: null, synced: false } as const;
  saveSubtitle({ ...own, data: Buffer.from(srt('downloaded, data folder')), language: 'it', fileId: '1', mode: 'data' });
  saveSubtitle({ ...own, data: Buffer.from(srt('downloaded, next to the video')), language: 'ro', fileId: '2', mode: 'sidecar' });
  refreshMediaSubs('sr58-film-m');
  const subs = JSON.parse(db.get<{ subs: string }>("SELECT subs FROM media WHERE id = 'sr58-film-m'")!.subs) as { index: number; language: string; path: string }[];
  const index = (file: string) => subs.find((s) => path.basename(s.path) === file)!.index;

  for (const [file, text] of [['Film (2020).en.srt', 'ordinary'], ['Film (2020).es.srt', 'from another drive'], ['it.std.1.srt', 'downloaded, data folder'], ['Film (2020).ro.srt', 'downloaded, next to the video']]) {
    for (const ext of ['srt', 'vtt']) {
      const r = await get(`/stream/subtitles/sr58-film-m/${index(file)}.${ext}`);
      assert.equal(r.statusCode, 200, `${file} as ${ext}: ${r.body}`);
      assert.ok(r.body.includes(text), `${file} as ${ext}: ${r.body}`);
    }
  }
  for (const file of ['Film (2020).fr.srt', 'Film (2020).de.srt']) {
    for (const ext of ['srt', 'vtt']) {
      const r = await get(`/stream/subtitles/sr58-film-m/${index(file)}.${ext}`);
      assert.equal(r.statusCode, 404, `${file} as ${ext}: ${r.statusCode} ${r.body.slice(0, 60)}`);
    }
    // Burn-in hands the file to FFmpeg by the same helper.
    assert.throws(() => utf8Sidecar(path.join(films, file)), /Subtitle not found/);
  }
});

test('subtitles: a link made after the scan, and one converted before, are refused too', { skip: noLinks }, async () => {
  addMedia('sr58-later', 'sr58-films', 'movie', path.join(films, 'Later (2021).mkv'));
  const side = path.join(films, 'Later (2021).en.srt');
  fs.writeFileSync(side, srt('ordinary'));
  refreshMediaSubs('sr58-later-m');
  assert.equal((await get('/stream/subtitles/sr58-later-m/1000.srt')).statusCode, 200);
  fs.rmSync(side);
  fs.symlinkSync(inData, side);
  assert.equal((await get('/stream/subtitles/sr58-later-m/1000.srt')).statusCode, 404);
  // A converted copy in the cache from an earlier version is not a way around it.
  const { subtitleCacheName, sidecarStamp } = await import('../src/services/subtitles.ts');
  fs.mkdirSync(path.join(config.cacheDir, 'subs'), { recursive: true });
  fs.writeFileSync(path.join(config.cacheDir, 'subs', subtitleCacheName('sr58-later-m', 1000, 1, sidecarStamp({ external: true, path: side }), 'vtt')), 'WEBVTT\n\nserver data');
  assert.throws(() => extractSubtitle('sr58-later-m', 1000, 'vtt'), /Subtitle not found/);
});

test('subtitles: a library folder that is itself a link keeps its sidecars', { skip: noLinks }, async () => {
  const real = folder('real-library');
  fs.symlinkSync(real, path.join(root, 'alias'));
  addLibrary('sr58-alias', 'movies', path.join(root, 'alias'));
  addMedia('sr58-aliased', 'sr58-alias', 'movie', path.join(root, 'alias', 'Film.mkv'));
  fs.writeFileSync(path.join(real, 'Film.en.srt'), srt('through the alias'));
  refreshMediaSubs('sr58-aliased-m');
  const r = await get('/stream/subtitles/sr58-aliased-m/1000.srt');
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(r.body.includes('through the alias'));
});

test('subtitle OCR does not read a linked image subtitle outside the library', { skip: noLinks }, async () => {
  const { processOcrJob } = await import('../src/services/subocr/queue.ts');
  const run = async (id: string, target: string) => {
    addMedia(id, 'sr58-films', 'movie', path.join(films, `${id}.mkv`));
    const file = path.join(films, `${id}.en.sup`);
    fs.symlinkSync(target, file);
    db.update('media', `${id}-m`, { subs: JSON.stringify([{ index: 1000, codec: 'hdmv_pgs_subtitle', language: 'eng', external: true, path: file }]) });
    db.insert('subtitle_ocr_jobs', { id: `${id}-j`, item_id: id, media_id: `${id}-m`, stream_index: 1000, format: 'pgs', status: 'queued', created_at: now });
    const read: string[] = [];
    await processOcrJob(`${id}-j`, { read: async (input: string) => void read.push(input), recognise: async () => [], languages: async () => ['eng'] } as never);
    return read;
  };
  assert.deepEqual(await run('sr58-ocr-data', inData), []);
  fs.writeFileSync(path.join(other, 'image.sup'), 'PG');
  assert.deepEqual(await run('sr58-ocr-drive', path.join(other, 'image.sup')), [path.join(films, 'sr58-ocr-drive.en.sup')]);
});

test('lyrics: a linked file outside the library is neither read nor written; ordinary ones are', { skip: noLinks }, async () => {
  const music = folder('music');
  addLibrary('sr58-music', 'music', music);
  for (const id of ['plain', 'drive', 'data', 'system', 'text']) addMedia(`sr58-${id}`, 'sr58-music', 'track', path.join(music, `${id}.mp3`));
  fs.writeFileSync(path.join(music, 'plain.lrc'), '[00:01.00]ordinary line');
  fs.writeFileSync(path.join(other, 'drive.lrc'), '[00:01.00]line from another drive');
  fs.writeFileSync(path.join(config.dataDir, 'sr58-private.lrc'), '[00:01.00]server data');
  fs.symlinkSync(path.join(other, 'drive.lrc'), path.join(music, 'drive.lrc'));
  fs.symlinkSync(path.join(config.dataDir, 'sr58-private.lrc'), path.join(music, 'data.lrc'));
  fs.symlinkSync(SYSTEM_FILE, path.join(music, 'system.lrc'));
  fs.symlinkSync(SYSTEM_FILE, path.join(music, 'text.txt'));
  for (const [id, line] of [['plain', 'ordinary line'], ['drive', 'line from another drive']]) {
    const r = await get(`/items/sr58-${id}/lyrics`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().lines[0].text, line);
  }
  for (const id of ['data', 'system', 'text']) {
    const r = await get(`/items/sr58-${id}/lyrics`);
    assert.equal(r.statusCode, 404, `${id}: ${r.body.slice(0, 80)}`);
  }
  // Saving edited lyrics next to the song never writes through such a link.
  updateSettings({ karaoke: { ...getSettings().karaoke, writeLrcSidecars: true } } as never);
  const adminToken = auth.issueToken(admin.id, { deviceId: 'sr58-a' }).token;
  const save = async (id: string) => (await app.inject({ method: 'PUT', url: `/api/v1/items/sr58-${id}/lyrics`, headers: { authorization: `Bearer ${adminToken}` }, payload: { lrc: '[00:01.00]edited', writeSidecar: true } })).json();
  assert.match((await save('data')).sidecarError, /Could not write data\.lrc/);
  assert.equal(fs.readFileSync(path.join(config.dataDir, 'sr58-private.lrc'), 'utf8'), '[00:01.00]server data');
  assert.equal((await save('plain')).sidecarError, null);
  assert.match(fs.readFileSync(path.join(music, 'plain.lrc'), 'utf8'), /edited/);
});

test('audiobook description: a linked file outside the library is not read into the overview', { skip: noLinks }, async () => {
  const { scanLibrary } = await import('../src/services/scanner.ts');
  const books = folder('books');
  for (const name of ['Plain', 'Drive', 'Data', 'System']) fs.writeFileSync(path.join(folder('books', 'Author', name), '01.mp3'), 'x');
  fs.writeFileSync(path.join(books, 'Author', 'Plain', 'desc.txt'), 'An ordinary description.');
  fs.writeFileSync(path.join(other, 'desc.txt'), 'A description on another drive.');
  fs.symlinkSync(path.join(other, 'desc.txt'), path.join(books, 'Author', 'Drive', 'desc.txt'));
  fs.symlinkSync(inData, path.join(books, 'Author', 'Data', 'desc.txt'));
  fs.symlinkSync(SYSTEM_FILE, path.join(books, 'Author', 'System', 'description.txt'));
  addLibrary('sr58-books', 'audiobooks', books);
  await scanLibrary('sr58-books');
  const overview = Object.fromEntries(db.all<{ title: string; overview: string | null }>("SELECT title, overview FROM items WHERE library_id = 'sr58-books' AND type = 'audiobook'").map((r) => [r.title, r.overview]));
  assert.deepEqual(overview, { Plain: 'An ordinary description.', Drive: 'A description on another drive.', Data: null, System: null });
});
