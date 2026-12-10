// Automatic covers for people's own playlists with no artwork (imported ones included): drawn from the first four
// album covers, kept with the playlist, never over a chosen cover, never for made-for-you playlists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { createContainer, addToContainer, removeFromContainer } = await import('../src/services/items.ts');
const { registerImage } = await import('../src/services/images.ts');
const { refreshAutoCover, hasOwnCover, accentFor, coverTitle } = await import('../src/services/music/autoCovers.ts');
const { MIX_COVER_DIR, PLAYLIST_ACCENTS } = await import('../src/services/music/covers.ts');

const hasFfmpeg = spawnSync(config.ffmpeg, ['-version']).status === 0;
const OLD = '2026-01-01T00:00:00.000Z';
const LIB = 'apc-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
const artDir = path.join(config.dataDir, 'apc-art');
fs.mkdirSync(artDir, { recursive: true });

/** An album with its own cover (a solid colour square), and n tracks without one. */
function album(name: string, colour: string, n = 3): string[] {
  const file = path.join(artDir, `${name}.jpg`);
  if (hasFfmpeg) spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour}:s=64x64`, '-frames:v', '1', file]);
  const poster = hasFfmpeg ? registerImage(file) : null;
  db.insert('items', { id: `${name}-ar`, library_id: LIB, type: 'artist', title: name, sort_title: name, added_at: OLD, updated_at: OLD });
  db.insert('items', { id: name, library_id: LIB, type: 'album', title: name, sort_title: name, parent_id: `${name}-ar`, poster, added_at: OLD, updated_at: OLD });
  return Array.from({ length: n }, (_, i) => {
    const id = `${name}-t${i}`;
    db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: name, grandparent_id: `${name}-ar`, duration_ms: 180000, added_at: OLD, updated_at: OLD });
    return id;
  });
}
const tracks = [...album('red', 'red'), ...album('green', 'green'), ...album('blue', 'blue'), ...album('gold', 'yellow'), ...album('grey', 'gray')];
const user = await createUser({ username: 'apcuser', password: 'pass1234' });
const posterOf = (id: string) => db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', id)?.poster ?? null;
const sourceOf = (img: string | null) => (img ? db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', img)?.source ?? null : null);

test('an accent of its own, the same each time; a long name is cut to one line', () => {
  assert.equal(accentFor('abc'), accentFor('abc'));
  assert.ok(PLAYLIST_ACCENTS.includes(accentFor('abc')));
  assert.ok(new Set(Array.from({ length: 50 }, (_, i) => accentFor(`p${i}`))).size > 3, 'playlists get different colours');
  assert.equal(coverTitle('  Liked   Songs '), 'Liked Songs');
  assert.equal(coverTitle(''), 'Playlist');
  const long = coverTitle('A very long playlist name that would never fit on one line');
  assert.ok([...long].length <= 28 && long.endsWith('…'));
});

test('a playlist without art (an import) gets a drawn cover; redrawn when it changes; cleared when emptied', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const id = createContainer('playlist', 'Imported from Plex', user.id, tracks.slice(0, 12));
  // addToContainer copies the first member's own picture (tracks have none, so nothing here).
  assert.equal(posterOf(id), null);
  const img = await refreshAutoCover(id);
  assert.ok(img, 'a cover was drawn');
  assert.equal(posterOf(id), img);
  const src = sourceOf(img)!;
  assert.ok(src.startsWith(MIX_COVER_DIR() + path.sep) && fs.existsSync(src), 'kept with the generated covers');
  assert.equal(hasOwnCover({ id, poster: img }), false, 'a drawn cover may be redrawn');
  assert.equal(await refreshAutoCover(id), null, 'nothing changed: the same cover');

  // New first album: a new cover, and the old file goes (nothing else uses it).
  db.run('UPDATE collection_items SET sort = sort + 100 WHERE collection_id = ? AND item_id LIKE ?', id, 'red-%');
  const img2 = await refreshAutoCover(id);
  assert.ok(img2 && img2 !== img);
  assert.ok(!fs.existsSync(src), 'the replaced cover file is removed');
  assert.equal(db.get('SELECT 1 FROM images WHERE id = ?', img), undefined);

  for (const t of tracks.slice(0, 12)) removeFromContainer(id, t);
  await refreshAutoCover(id);
  assert.equal(posterOf(id), null, 'an empty playlist shows the plain placeholder');
});

test('a playlist copies no art from its members (people it is shared with may not see them); a collection still does', () => {
  db.run("UPDATE items SET poster = 'apc-p', backdrop = 'apc-b' WHERE id = 'grey-t2'");
  const art = (id: string) => ({ ...db.get('SELECT poster, backdrop FROM items WHERE id = ?', id) });
  assert.deepEqual(art(createContainer('playlist', 'No copy', user.id, ['grey-t2'])), { poster: null, backdrop: null });
  assert.deepEqual(art(createContainer('collection', 'Copies', null, ['grey-t2'])), { poster: 'apc-p', backdrop: 'apc-b' });
  db.run("UPDATE items SET poster = NULL, backdrop = NULL WHERE id = 'grey-t2'");
});

test('a copied member picture is replaced; a chosen cover and made-for-you playlists are left alone', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  // The old behaviour: the first member's album art copied as the cover.
  const copied = createContainer('playlist', 'Copied art', user.id, tracks.slice(0, 12));
  db.run('UPDATE items SET poster = ? WHERE id = ?', posterOf('red'), copied);
  assert.equal(hasOwnCover({ id: copied, poster: posterOf('red') }), false);
  const drawn = await refreshAutoCover(copied);
  assert.ok(drawn && drawn !== posterOf('red'));
  assert.ok(fs.existsSync(sourceOf(posterOf('red'))!), 'the album’s own picture is untouched');

  // Someone's own picture (not a member's, not drawn here) stays.
  const file = path.join(artDir, 'chosen.jpg');
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=purple:s=64x64', '-frames:v', '1', file]);
  const chosen = registerImage(file)!;
  const mine = createContainer('playlist', 'Chosen art', user.id, tracks.slice(0, 6));
  db.run('UPDATE items SET poster = ? WHERE id = ?', chosen, mine);
  assert.equal(await refreshAutoCover(mine), null);
  assert.equal(posterOf(mine), chosen);

  const made = createContainer('playlist', 'Daily Mix 1', user.id, tracks.slice(0, 6));
  db.run("UPDATE items SET generated = 'daily-mix-1', poster = NULL WHERE id = ?", made);
  assert.equal(await refreshAutoCover(made), null);
  assert.equal(posterOf(made), null);

  // A collection is not a playlist.
  const coll = createContainer('collection', 'A collection', null, tracks.slice(0, 6));
  db.run('UPDATE items SET poster = NULL WHERE id = ?', coll);
  assert.equal(await refreshAutoCover(coll), null);
});

test('an upload during drawing wins', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const id = createContainer('playlist', 'Race', user.id, tracks.slice(3, 15));
  const file = path.join(artDir, 'upload.jpg');
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=orange:s=64x64', '-frames:v', '1', file]);
  const upload = registerImage(file)!;
  const p = refreshAutoCover(id);
  db.run('UPDATE items SET poster = ? WHERE id = ?', upload, id);
  assert.equal(await p, null);
  assert.equal(posterOf(id), upload);
  addToContainer(id, tracks.slice(0, 1));
  assert.equal(posterOf(id), upload);
});

test('a deleted playlist takes its drawn cover with it', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const { deletePlaylistRow, playlistHooks } = await import('../src/services/items.ts');
  const { dropUnusedCover } = await import('../src/services/music/publish.ts');
  playlistHooks.removedCover = dropUnusedCover;
  const id = createContainer('playlist', 'Short-lived', user.id, tracks.slice(6, 15));
  const img = (await refreshAutoCover(id))!;
  const src = sourceOf(img)!;
  assert.ok(fs.existsSync(src));
  assert.ok(deletePlaylistRow(id, user.id));
  assert.ok(!fs.existsSync(src), 'the file is removed');
  assert.equal(db.get('SELECT 1 FROM images WHERE id = ?', img), undefined);
});

test('cover art: audio only, and a shared playlist only shows art from libraries everyone can see', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const { coverArt } = await import('../src/services/music/covers.ts');
  // A film playlist: no film posters on the cover (a gradient with the name).
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'apc-films', 'Films', 'movies', '[]', OLD);
  const file = path.join(artDir, 'film.jpg');
  spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64', '-frames:v', '1', file]);
  db.insert('items', { id: 'apc-film', library_id: 'apc-films', type: 'movie', title: 'R film', sort_title: 'r film', poster: registerImage(file), content_rating: 'R', added_at: OLD, updated_at: OLD });
  const films = createContainer('playlist', 'Films', user.id, ['apc-film']);
  db.run('UPDATE items SET poster = NULL WHERE id = ?', films);
  const fimg = (await refreshAutoCover(films))!;
  assert.ok(fimg && fimg !== posterOf('apc-film'));
  assert.equal(coverArt('playlist', []).length, 0);
  // Music in a second library only some people may see.
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'apc-private', 'Private', 'music', '[]', OLD);
  const secret = album('secret', 'white');
  db.run("UPDATE items SET library_id = 'apc-private' WHERE id IN ('secret', 'secret-ar') OR parent_id = 'secret'");
  await createUser({ username: 'apcrestricted', password: 'pass1234', libraryIds: [LIB] });
  const mixed = createContainer('playlist', 'Shared mix', user.id, [...secret, ...tracks.slice(0, 12)]);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', mixed);
  const shared = (await refreshAutoCover(mixed))!;
  db.run('UPDATE items SET shared = 0 WHERE id = ?', mixed);
  const priv = (await refreshAutoCover(mixed))!;
  assert.ok(shared && priv && shared !== priv, 'the owner’s private copy may use the private album; the shared one may not');
});
