// A dot in a movie's folder name ("Guardians of the Galaxy Vol. 2 (2017)") is not a file extension: the folder is the
// movie's own, so its poster.jpg, fanart.jpg and movie.nfo are used. Movies the fix gives another id (their key changes)
// take their watch history, favourites and lists with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { parseMovieName } = await import('../src/services/parser.ts');
const { stableId } = await import('../src/util/ids.ts');
const { createUser } = await import('../src/services/auth.ts');

function write(p: string, body: string | Buffer = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
const nfo = (title: string) => `<?xml version="1.0"?><movie><title>${title}</title><plot>From the NFO.</plot></movie>`;
const movies = (lib: string) => db.all<{ id: string; path: string; title: string; poster: string | null; overview: string | null }>(
  "SELECT id, path, title, poster, overview FROM items WHERE library_id = ? AND type = 'movie' ORDER BY path", lib);
const source = (img: string | null) => db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', img)?.source ?? '';
const user = await createUser({ username: 'dots', password: 'pw-123456' });

test('folder names with dots keep their title and year', () => {
  const cases: [string, string, number | null][] = [
    ['Guardians of the Galaxy Vol. 2 (2017)', 'Guardians of the Galaxy Vol. 2', 2017],
    ['Mr. Peabody & Sherman (2014)', 'Mr. Peabody & Sherman', 2014],
    ['U.S. Marshals (1998)', 'U.S. Marshals', 1998],
    ['Food, Inc. 2 (2024)', 'Food, Inc. 2', 2024],
    ['Kill Bill Vol. 1 (2003)', 'Kill Bill Vol. 1', 2003],
    ['J. Edgar (2011)', 'J. Edgar', 2011],
  ];
  for (const [folder, title, year] of cases) {
    const p = parseMovieName(folder, { folder: true });
    assert.equal(p.year, year, folder);
    const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // cleanTitle drops the dots
    assert.equal(words(p.title), words(title), folder);
  }
  // Folder shapes that parsed fine before read the same now.
  for (const folder of ['Movie.Name.2010.1080p.BluRay', 'Title (2010) {edition-Extended}', 'Title (2010) [tmdbid-123]', 'Movie Name (2010)']) {
    const before = parseMovieName(folder);
    const now = parseMovieName(folder, { folder: true });
    assert.deepEqual([now.title, now.year, now.tmdbId, now.edition], [before.title, before.year, before.tmdbId, before.edition], folder);
  }
  // A file name still loses its extension.
  assert.equal(parseMovieName('Guardians.of.the.Galaxy.Vol.2.2017.1080p.mkv').year, 2017);
});

test("a dotted folder is the movie's own: its poster and NFO are used", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dots-'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('dots1', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
  const dir = path.join(root, 'Guardians of the Galaxy Vol. 2 (2017)');
  write(path.join(dir, 'Guardians.of.the.Galaxy.Vol.2.2017.1080p.UHD.BluRay.DD+7.1.x264-LoRD.mkv'));
  write(path.join(dir, 'poster.jpg'));
  write(path.join(dir, 'movie.nfo'), nfo('Guardians of the Galaxy Vol. 2'));
  await scanLibrary('dots1');
  const [m] = movies('dots1');
  assert.equal(m.path, dir, 'keyed by its folder');
  assert.equal(source(m.poster), path.join(dir, 'poster.jpg'));
  assert.equal(m.overview, 'From the NFO.');
});

/** Make a movie look like the old scanner's: its files on one item keyed `key`, watched 3 times. */
function legacy(lib: string, key: string, files: string[]): string {
  const id = stableId(lib, 'movie', key);
  db.run("INSERT OR IGNORE INTO items (id, library_id, type, title, sort_title, path, added_at, updated_at) VALUES (?, ?, 'movie', 'Old', 'old', ?, '2026-01-01', '2026-01-01')", id, lib, key);
  for (const f of files) db.run('UPDATE media SET item_id = ? WHERE path = ?', id, f);
  db.run(`DELETE FROM items WHERE library_id = ? AND type = 'movie' AND id != ? AND NOT EXISTS (SELECT 1 FROM media m WHERE m.item_id = items.id)`, lib, id);
  db.run('INSERT OR REPLACE INTO user_data (user_id, item_id, played, play_count, position_ms) VALUES (?, ?, 1, 3, 0)', user.id, id);
  return id;
}
const plays = (lib: string) => db.all<{ item_id: string; play_count: number }>(
  "SELECT u.item_id, u.play_count FROM user_data u JOIN items i ON i.id = u.item_id WHERE i.library_id = ? AND u.user_id = ?", lib, user.id);

test('a movie re-keyed by the fix keeps its watch history; copies in two folders split once, for good', async () => {
  const rootA = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dots-a-'));
  const rootB = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dots-b-'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('dots2', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([rootA, rootB]));
  const files = [rootA, rootB].map((r) => path.join(r, 'Kill Bill Vol. 1 (2003)', 'Kill.Bill.Vol.1.2003.1080p.BluRay.x264.mkv'));
  for (const f of files) { write(f); write(path.join(path.dirname(f), 'poster.jpg')); }
  await scanLibrary('dots2');
  const old = legacy('dots2', 'kill bill vol|', files); // the old scanner lost the year and merged both copies
  await scanLibrary('dots2');
  const after = movies('dots2');
  assert.deepEqual(after.map((m) => m.path).sort(), files.map((f) => path.dirname(f)).sort(), 'one movie per folder, as for any own-folder movie');
  assert.ok(!db.get('SELECT 1 FROM items WHERE id = ?', old), 'the old item is gone');
  for (const m of after) assert.equal(source(m.poster), path.join(m.path, 'poster.jpg'));
  const p = plays('dots2');
  assert.equal(p.length, 1);
  assert.equal(p[0].play_count, 3, 'watch history moved to one of them');
  await scanLibrary('dots2');
  assert.deepEqual(movies('dots2').map((m) => [m.id, m.path]), after.map((m) => [m.id, m.path]), 'stable from then on');
  assert.deepEqual(plays('dots2'), p);
});

test('the other direction: a dotted collection folder that was taken for the movie\'s own keeps its history too', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dots-c-'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('dots3', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
  const dir = path.join(root, 'Batman.Trilogy');
  const file = path.join(dir, 'Batman (1989).mkv');
  write(file);
  await scanLibrary('dots3');
  legacy('dots3', dir, [file]); // before, the folder read as "Batman" and was taken for the film's own
  await scanLibrary('dots3');
  const [m] = movies('dots3');
  assert.equal(m.path, 'batman|1989');
  assert.deepEqual(plays('dots3').map((x) => [x.item_id, x.play_count]), [[m.id, 3]]);
});

test('an old item that still has another file keeps its history and nothing flips between scans', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dots-d-'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('dots4', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
  const loose = path.join(root, 'Kill Bill Vol 1 (2003).mkv');
  const inFolder = path.join(root, 'Kill Bill Vol. 1 (2003)', 'Kill.Bill.Vol.1.2003.mkv');
  write(loose); write(inFolder);
  await scanLibrary('dots4');
  const old = legacy('dots4', 'kill bill vol 1|2003', [loose, inFolder]);
  await scanLibrary('dots4');
  const first = movies('dots4');
  assert.equal(first.length, 2);
  assert.ok(first.some((m) => m.id === old && m.path === 'kill bill vol 1|2003'), 'the loose copy keeps the old item');
  assert.deepEqual(plays('dots4').map((x) => [x.item_id, x.play_count]), [[old, 3]]);
  await scanLibrary('dots4');
  assert.deepEqual(movies('dots4').map((m) => [m.id, m.path]), first.map((m) => [m.id, m.path]));
});
