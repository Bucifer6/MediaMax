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
const { createContainer } = await import('../src/services/items.ts');
const { bus } = await import('../src/services/events.ts');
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

test('a show split across library folders stays one show through a partial or one-disk scan; a show re-keyed by a full scan keeps its state', async () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-s1-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-s2-'));
  put(path.join(a, 'Split Show', 'Season 1', 'Split Show - S01E01.mkv'));
  put(path.join(a, 'Other Show', 'Season 1', 'Other Show - S01E01.mkv'));
  put(path.join(b, 'Split Show', 'Season 2', 'Split Show - S02E01.mkv'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ren-s', 'Shows 2', 'shows', ?, 0, '2026-01-01')", JSON.stringify([a, b]));
  await scanLibrary('ren-s');
  const shows = () => items('ren-s', 'show').filter((s) => s.title === 'Split Show');
  const [show] = shows();
  const ep = () => db.get<{ id: string; grandparent_id: string }>("SELECT id, grandparent_id FROM items WHERE library_id = 'ren-s' AND type = 'episode' AND path LIKE '%S02E01%'")!;
  const ep1 = ep();
  db.run('INSERT INTO user_data (user_id, item_id, played) VALUES (?, ?, 1)', user.id, ep1.id);
  db.run("INSERT INTO watchlist (user_id, item_id, added_at) VALUES (?, ?, '2026')", user.id, show.id);
  const played = (id: string) => db.get<{ played: number }>('SELECT played FROM user_data WHERE user_id = ? AND item_id = ?', user.id, id)?.played;

  // A new episode lands in the second folder: the watcher scans only that show folder there.
  const e2 = path.join(b, 'Split Show', 'Season 2', 'Split Show - S02E02.mkv');
  put(e2);
  const news: string[][] = [];
  const onNew = (e: { itemIds: string[] }) => news.push(e.itemIds);
  bus.on('library.new', onNew);
  try {
    await scanLibrary('ren-s', { paths: [e2] });
    assert.deepEqual(shows().map((s) => s.id), [show.id], 'still one show');
    assert.equal(ep().id, ep1.id, 'the episode keeps its id');
    assert.equal(played(ep1.id), 1, 'and its watched state');
    assert.equal(news.flat().length, 1, 'only the new episode is new');

    // Disk-friendly mode: only the second folder's disk is awake.
    await scanLibrary('ren-s', { rootFilter: (r) => r === b });
    assert.deepEqual(shows().map((s) => s.id), [show.id]);
    assert.equal(ep().id, ep1.id);
  } finally {
    bus.off('library.new', onNew);
  }

  // The show's folder in the first library folder is gone: a full scan keys the show by the second one.
  fs.rmSync(path.join(a, 'Split Show'), { recursive: true });
  await scanLibrary('ren-s');
  const [show2] = shows();
  assert.notEqual(show2.id, show.id);
  assert.equal(shows().length, 1);
  assert.equal(played(ep().id), 1, 'the re-keyed episode is still watched');
  assert.ok(db.get('SELECT 1 FROM watchlist WHERE user_id = ? AND item_id = ?', user.id, show2.id), 'the show is still on My List');
});

test('music and audiobooks moved or renamed keep plays, likes, playlists, lyrics edits and progress; so does a track whose album tag changed', async () => {
  const tone = (file: string, meta: Record<string, string>, seconds = 1) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const args = ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=d=${seconds}`];
    for (const [k, v] of Object.entries(meta)) args.push('-metadata', `${k}=${v}`);
    assert.equal(spawnSync(config.ffmpeg, [...args, file]).status, 0);
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-mu-'));
  const song = path.join(root, 'Artist', 'Album', '01 - Song.mp3');
  const other = path.join(root, 'Artist', 'Album', '02 - Other.mp3');
  tone(song, { title: 'Song', artist: 'Artist', album: 'Album', track: '1' });
  tone(other, { title: 'Other', artist: 'Artist', album: 'Album', track: '2' }, 2);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ren-mu', 'Music', 'music', ?, 0, '2026-01-01')", JSON.stringify([root]));
  await scanLibrary('ren-mu');
  const track = (title: string) => db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'ren-mu' AND type = 'track' AND title = ?", title)!.id;
  const t1 = track('Song');
  db.run('INSERT INTO user_data (user_id, item_id, played, play_count, favorite) VALUES (?, ?, 1, 12, 1)', user.id, t1);
  const pl = createContainer('playlist', 'Mix', user.id, [t1]);
  db.run("INSERT INTO lyrics_edits (item_id, lrc, edited_by, edited_at) VALUES (?, '[00:01.00]hi', 'admin', '2026')", t1);
  db.run("INSERT INTO play_history (user_id, item_id, started_at) VALUES (?, ?, '2026-01-02')", user.id, t1);
  const kept = (id: string) => ({
    plays: db.get<{ play_count: number }>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', user.id, id)?.play_count,
    inPlaylist: !!db.get('SELECT 1 FROM collection_items WHERE collection_id = ? AND item_id = ?', pl, id),
    lyrics: !!db.get('SELECT 1 FROM lyrics_edits WHERE item_id = ?', id),
    history: db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history WHERE item_id = ?', id)!.n,
  });

  // Tidied: renamed and moved into another folder (a rename keeps the file's size and time).
  const moved = path.join(root, 'Artist', 'Album (2001)', '01 Song.mp3');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(song, moved);
  await scanLibrary('ren-mu');
  const t2 = track('Song');
  assert.notEqual(t2, t1, 'a new path is a new track');
  assert.deepEqual(kept(t2), { plays: 12, inPlaylist: true, lyrics: true, history: 1 });

  // The album tag corrected: same file, another album.
  tone(moved, { title: 'Song', artist: 'Artist', album: 'Album Fixed', track: '1' });
  await scanLibrary('ren-mu');
  const t3 = track('Song');
  assert.notEqual(t3, t2);
  assert.deepEqual(kept(t3), { plays: 12, inPlaylist: true, lyrics: true, history: 1 });

  // An audiobook folder renamed: the parts keep their progress, the book its favourite.
  const books = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ren-ab-'));
  tone(path.join(books, 'Author', 'Book', '01.mp3'), { title: 'One' });
  tone(path.join(books, 'Author', 'Book', '02.mp3'), { title: 'Two' }, 2);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ren-ab', 'Books', 'audiobooks', ?, 0, '2026-01-01')", JSON.stringify([books]));
  await scanLibrary('ren-ab');
  const book = () => db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'ren-ab' AND type = 'audiobook'")!.id;
  const part2 = () => db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'ren-ab' AND type = 'bookpart' AND idx = 2")!.id;
  const [b1, p1] = [book(), part2()];
  db.run('INSERT INTO user_data (user_id, item_id, position_ms) VALUES (?, ?, 900)', user.id, p1);
  db.run('INSERT INTO user_data (user_id, item_id, favorite) VALUES (?, ?, 1)', user.id, b1);
  fs.renameSync(path.join(books, 'Author', 'Book'), path.join(books, 'Author', 'Book (Unabridged)'));
  await scanLibrary('ren-ab');
  assert.notEqual(book(), b1);
  assert.equal(db.get<{ position_ms: number }>('SELECT position_ms FROM user_data WHERE user_id = ? AND item_id = ?', user.id, part2())?.position_ms, 900, 'resume point kept');
  assert.equal(db.get<{ favorite: number }>('SELECT favorite FROM user_data WHERE user_id = ? AND item_id = ?', user.id, book())?.favorite, 1, 'favourite kept');
});

test('every table that refers to an item either follows it to a new id or is rebuilt', async () => {
  const { ITEM_ROWS } = await import('../src/services/scanner.ts');
  await import('../src/services/tracking.ts');
  // Rebuilt from the item or its file (or not per item): nothing to carry.
  const rebuilt = new Set(['media.item_id', 'item_people.item_id', 'track_artists.track_id', 'show_schedule.show_id', 'podcast_feeds.item_id',
    'item_embeddings.item_id', 'artist_similarity.artist_id', 'artist_similarity.similar_id', 'collection_items.collection_id']);
  const carried = new Set(ITEM_ROWS.map(([t, c]) => `${t}.${c}`));
  const missing: string[] = [];
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    for (const fk of db.all<{ table: string; from: string }>(`PRAGMA foreign_key_list(${name})`)) {
      const k = `${name}.${fk.from}`;
      if (fk.table === 'items' && !carried.has(k) && !rebuilt.has(k)) missing.push(k);
    }
  }
  assert.deepEqual(missing, [], 'add it to ITEM_ROWS (scanner.ts) or, when it is rebuilt, to the list here');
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
