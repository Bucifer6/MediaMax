// Local metadata comes first: NFO fields and folder artwork win over online metadata (on every scan, and on a manual
// refresh for files added after the first scan), providers leave NFO fields alone, and theme songs / backdrop videos
// in a title's folder are found and served.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { refreshItem } = await import('../src/services/metadata/index.ts');
const { protectedFields } = await import('../src/services/metadata/protected.ts');
const { registerImage } = await import('../src/services/images.ts');
const { isLocalImage } = await import('../src/services/metadata/builtin.ts');
const { buildApp } = await import('../src/app.ts');

const user = await createUser({ username: 'lmviewer', password: 'pw-123456' });
const tok = issueToken(user.id, { deviceId: 'lm-v', deviceName: 'test', platform: 'web' }).token;
const app = await buildApp();
after(() => app.close());
const auth = { authorization: `Bearer ${tok}` };

function write(p: string, body: string | Buffer = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
const movieNfo = (plot: string, title = 'Local Title') => `<?xml version="1.0"?><movie><title>${title}</title><plot>${plot}</plot><genre>Drama</genre></movie>`;
const item = (id: string) => db.get('SELECT * FROM items WHERE id = ?', id)!;
/** What a TMDB match leaves behind. */
function enrich(id: string, fields: Record<string, unknown>) {
  db.update('items', id, { ...fields, metadata_fetched_at: '2026-01-01T00:00:00.000Z' });
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-localmeta-'));
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('lm-movies', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
const showRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-localmeta-tv-'));
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('lm-shows', 'Shows', 'shows', ?, 0, '2026-01-01')", JSON.stringify([showRoot]));
const movieId = (title: string) => db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'lm-movies' AND type = 'movie' AND path LIKE ?", `%${title}%`)!.id;

test('NFO fields win over online metadata on every scan, and are protected from the providers', async () => {
  const dir = path.join(root, 'Nfo Film (2010)');
  write(path.join(dir, 'Nfo Film (2010).mkv'));
  write(path.join(dir, 'movie.nfo'), movieNfo('The plot from the NFO.'));
  await scanLibrary('lm-movies');
  const id = movieId('Nfo Film');
  assert.equal(item(id).overview, 'The plot from the NFO.');
  assert.equal(item(id).title, 'Local Title');
  assert.deepEqual([...protectedFields(item(id))].sort(), ['genres', 'overview', 'title']);

  // An online match overwrote it (before this change, the scanner then kept the online text for good).
  enrich(id, { overview: 'Online plot', title: 'Online Title' });
  await scanLibrary('lm-movies');
  assert.equal(item(id).overview, 'The plot from the NFO.', 'the NFO comes first again');
  assert.equal(item(id).title, 'Local Title');

  // A field the user locked still beats the NFO.
  db.update('items', id, { overview: 'Mine', locked_fields: JSON.stringify(['overview']) });
  await scanLibrary('lm-movies');
  assert.equal(item(id).overview, 'Mine');
  assert.ok(protectedFields(item(id)).has('overview'));

  // The NFO removed: its fields are no longer protected (the providers may fill them again).
  fs.rmSync(path.join(dir, 'movie.nfo'));
  db.update('items', id, { locked_fields: '[]' });
  await scanLibrary('lm-movies');
  assert.deepEqual([...protectedFields(item(id))], []);
});

test('an NFO and artwork added after the first scan are picked up by a manual metadata refresh', async () => {
  const dir = path.join(root, 'Later Film (2011)');
  write(path.join(dir, 'Later Film (2011).mkv'));
  await scanLibrary('lm-movies');
  const id = movieId('Later Film');
  const remotePoster = registerImage('https://image.example/remote.jpg');
  enrich(id, { overview: 'Online plot', poster: remotePoster });
  assert.ok(!isLocalImage(item(id).poster));

  write(path.join(dir, 'movie.nfo'), movieNfo('Added later.', 'Later Film'));
  write(path.join(dir, 'poster.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
  await refreshItem(id);
  assert.equal(item(id).overview, 'Added later.');
  assert.ok(isLocalImage(item(id).poster), 'the folder poster replaced the online one');
  assert.ok(protectedFields(item(id)).has('overview'));
});

test('a show refresh re-reads tvshow.nfo, folder art and episode NFOs', async () => {
  const showDir = path.join(showRoot, 'Local Show');
  write(path.join(showDir, 'Season 1', 'Local Show S01E01.mkv'));
  await scanLibrary('lm-shows');
  const show = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'lm-shows' AND type = 'show'")!.id;
  const ep = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'lm-shows' AND type = 'episode'")!.id;
  enrich(show, { overview: 'Online show plot' });
  enrich(ep, { overview: 'Online episode plot' });

  write(path.join(showDir, 'tvshow.nfo'), '<tvshow><title>Local Show</title><plot>Show plot from disk.</plot></tvshow>');
  write(path.join(showDir, 'fanart.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
  write(path.join(showDir, 'theme.mp3'), 'ID3');
  write(path.join(showDir, 'Season 1', 'Local Show S01E01.nfo'), '<episodedetails><title>Pilot</title><plot>Episode plot from disk.</plot></episodedetails>');
  await refreshItem(ep); // an episode's refresh refreshes its show
  assert.equal(item(show).overview, 'Show plot from disk.');
  assert.ok(isLocalImage(item(show).backdrop));
  assert.equal(item(ep).overview, 'Episode plot from disk.');
  assert.equal(item(ep).title, 'Pilot');
  const r = await app.inject({ method: 'GET', url: `/api/v1/items/${show}`, headers: auth });
  assert.deepEqual(r.json().themes, { songs: 1, videos: 0 });
});

test('theme songs and backdrop videos are found and served', async () => {
  const dir = path.join(root, 'Theme Film (2012)');
  write(path.join(dir, 'Theme Film (2012).mkv'));
  write(path.join(dir, 'theme.mp3'), 'ID3-main-theme');
  write(path.join(dir, 'theme-music', 'b.flac'), 'fLaC');
  write(path.join(dir, 'theme-music', 'notes.txt'), 'not audio');
  write(path.join(dir, 'backdrops', 'loop.mp4'), 'mp4-bytes');
  await scanLibrary('lm-movies');
  const id = movieId('Theme Film');
  // The theme files are not titles of their own.
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM items WHERE library_id = 'lm-movies' AND type = 'movie' AND path LIKE '%Theme Film%'")!.n, 1);

  const r = await app.inject({ method: 'GET', url: `/api/v1/items/${id}`, headers: auth });
  assert.deepEqual(r.json().themes, { songs: 2, videos: 1 });
  const song = await app.inject({ method: 'GET', url: `/api/v1/items/${id}/theme/song/0`, headers: auth });
  assert.equal(song.statusCode, 200);
  assert.equal(song.headers['content-type'], 'audio/mpeg');
  assert.equal(song.body, 'ID3-main-theme');
  const video = await app.inject({ method: 'GET', url: `/api/v1/items/${id}/theme/video/0`, headers: { ...auth, range: 'bytes=0-2' } });
  assert.equal(video.statusCode, 206);
  assert.equal(video.headers['content-type'], 'video/mp4');
  for (const bad of ['song/2', 'video/1', 'poster/0', 'song/-1', 'song/abc']) {
    const x = await app.inject({ method: 'GET', url: `/api/v1/items/${id}/theme/${bad}`, headers: auth });
    assert.equal(x.statusCode, 404, bad);
  }
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/items/${id}/theme/song/0` })).statusCode, 401);

  // Removed from disk: gone from the item after the next scan.
  fs.rmSync(path.join(dir, 'theme.mp3'));
  fs.rmSync(path.join(dir, 'theme-music'), { recursive: true });
  fs.rmSync(path.join(dir, 'backdrops'), { recursive: true });
  await scanLibrary('lm-movies');
  const r2 = await app.inject({ method: 'GET', url: `/api/v1/items/${id}`, headers: auth });
  assert.equal(r2.json().themes, undefined);
});
