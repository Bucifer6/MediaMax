// Library scans: renamed or moved titles keep their viewers' state; names the scanner used to get wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { createUser } = await import('../src/services/auth.ts');
const { parseEpisodeName, isExtra } = await import('../src/services/parser.ts');

const sample = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-s-')), 'sample.mp4');
assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:d=1', '-pix_fmt', 'yuv420p', sample]).status, 0);
const media = fs.readFileSync(sample);
let n = 0;
/** A playable file with its own size (files of equal size and time would look like one file moved). */
const put = (file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([media, Buffer.alloc(++n * 17)]));
};
const user = await createUser({ username: 'renamer', password: 'pw-123456' });
const items = (lib: string, type: string) => db.all<{ id: string; title: string }>('SELECT id, title FROM items WHERE library_id = ? AND type = ? ORDER BY title', lib, type);

test('renaming a film folder, moving a loose film into a folder and renaming a show folder keep watched state, favourites, My List and collections', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-m-'));
  put(path.join(root, 'Alpha (2001)', 'Alpha (2001).mkv'));
  put(path.join(root, 'Delta (2004).mkv'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ren-m', 'Films', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
  await scanLibrary('ren-m');
  const [alpha, delta] = items('ren-m', 'movie');
  db.run("INSERT INTO user_data (user_id, item_id, played, position_ms, favorite) VALUES (?, ?, 1, 0, 0), (?, ?, 0, 4000, 1)", user.id, alpha.id, user.id, delta.id);
  db.run("INSERT INTO watchlist (user_id, item_id, added_at) VALUES (?, ?, '2026')", user.id, delta.id);
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES ('ren-coll', 'collection', 'Mine', 'mine', '2026', '2026')");
  db.run("INSERT INTO collection_items (collection_id, item_id, sort) VALUES ('ren-coll', ?, 0), ('ren-coll', ?, 1)", alpha.id, delta.id);

  fs.renameSync(path.join(root, 'Alpha (2001)'), path.join(root, 'Alpha (2001) [tmdbid-1234]'));
  fs.mkdirSync(path.join(root, 'Delta (2004)'));
  fs.renameSync(path.join(root, 'Delta (2004).mkv'), path.join(root, 'Delta (2004)', 'Delta (2004).mkv'));
  await scanLibrary('ren-m');
  const [alpha2, delta2] = items('ren-m', 'movie');
  assert.notEqual(alpha2.id, alpha.id, 'new paths, new items');
  const ud = (id: string) => db.get<{ played: number; position_ms: number; favorite: number }>('SELECT played, position_ms, favorite FROM user_data WHERE user_id = ? AND item_id = ?', user.id, id);
  assert.equal(ud(alpha2.id)?.played, 1, 'still watched');
  assert.equal(ud(delta2.id)?.position_ms, 4000, 'resume point kept');
  assert.equal(ud(delta2.id)?.favorite, 1, 'favourite kept');
  assert.ok(db.get('SELECT 1 FROM watchlist WHERE user_id = ? AND item_id = ?', user.id, delta2.id), 'still on My List');
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM collection_items WHERE collection_id = 'ren-coll'")!.n, 2, 'collection keeps both');
});

test('episodes keep their state when the show folder is renamed; a show in two library folders is one show', async () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-t-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-t2-'));
  put(path.join(a, 'Scene Show', 'Season 1', 'Scene.Show.S01E05.720p.WEB-DL.mkv'));
  put(path.join(a, 'Split Show', 'Season 1', 'Split Show - S01E01.mkv'));
  put(path.join(b, 'Split Show', 'Season 2', 'Split Show - S02E01.mkv'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ren-t', 'Shows', 'shows', ?, 0, '2026-01-01')", JSON.stringify([a, b]));
  await scanLibrary('ren-t');
  assert.deepEqual(items('ren-t', 'show').map((s) => s.title), ['Scene Show', 'Split Show'], 'the split show is listed once');
  const ep = db.get<{ id: string; title: string; grandparent_id: string }>("SELECT id, title, grandparent_id FROM items WHERE library_id = 'ren-t' AND type = 'episode' AND path LIKE '%720p%'")!;
  assert.notEqual(ep.title, 'p', 'a resolution is not an episode title');
  db.run('INSERT INTO user_data (user_id, item_id, played) VALUES (?, ?, 1)', user.id, ep.id);
  db.run("INSERT INTO watchlist (user_id, item_id, added_at) VALUES (?, ?, '2026')", user.id, ep.grandparent_id);

  fs.renameSync(path.join(a, 'Scene Show'), path.join(a, 'Scene Show (2020)'));
  await scanLibrary('ren-t');
  const ep2 = db.get<{ id: string; grandparent_id: string }>("SELECT id, grandparent_id FROM items WHERE library_id = 'ren-t' AND type = 'episode' AND path LIKE '%720p%'")!;
  assert.notEqual(ep2.grandparent_id, ep.grandparent_id);
  assert.equal(db.get<{ played: number }>('SELECT played FROM user_data WHERE user_id = ? AND item_id = ?', user.id, ep2.id)?.played, 1, 'episode still watched');
  assert.ok(db.get('SELECT 1 FROM watchlist WHERE user_id = ? AND item_id = ?', user.id, ep2.grandparent_id), 'the show is still on My List');
});

test('year-less films in a shared folder are separate films; extras rules', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-p-'));
  for (const t of ['Cars', 'Up', 'Coco']) put(path.join(root, 'Pixar', `${t}.mkv`));
  put(path.join(root, 'Inception', 'Inception.mkv'));
  put(path.join(root, 'Shorts', 'Piper (2016).mkv'));
  put(path.join(root, 'Alpha (2001)', 'Alpha (2001).mkv'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ren-p', 'Films 2', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
  await scanLibrary('ren-p');
  assert.deepEqual(items('ren-p', 'movie').map((m) => m.title), ['Alpha', 'Cars', 'Coco', 'Inception', 'Piper', 'Up']);
  assert.equal(items('ren-p', 'video').length, 0, 'no film was taken for another film\'s extra');

  assert.equal(parseEpisodeName('Show S01E09 10 Things.mkv').episodeEnd, null);
  assert.equal(parseEpisodeName('Show - S01E01-E03.mkv').episodeEnd, 3);
  assert.equal(isExtra('Extras/Season 1/Extras - S01E01.mkv'), false, 'a show named Extras');
  assert.equal(isExtra('Trailer Park Boys/Season 1/Trailer Park Boys - S01E02 - The Trailer.mkv'), false);
  assert.equal(isExtra('Movie (2010)/Extras/Making of.mkv'), true);
  assert.equal(isExtra('Movie (2010)/Movie (2010)-trailer.mkv'), true);
});
