// Made for you, stored: generated playlists published in place (same id, atomic swap) and the hourly task that
// refreshes them on schedule for active listeners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const { db, dbTrace } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { getItem, getChildren, listContainers } = await import('../src/services/items.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');
const { refreshFeatureMap, getFeatureMap } = await import('../src/services/music/featureMap.ts');
const { allowedTracks } = await import('../src/services/music/allowed.ts');
const { listeningProfile } = await import('../src/services/music/profile.ts');
const { newOnServer } = await import('../src/services/music/madeForYou.ts');
const { publishGenerated, coverFor, setLikedCover, dueSteps, refreshMadeForYou, stepKvKey, CHARTS_FETCHED_KEY } = await import('../src/services/music/publish.ts');
// The weekly charts count as fetched: these passes make chart playlists from what is stored, without the network.
setKv(CHARTS_FETCHED_KEY, '9999-12-31');
const { coverArt, coverFilter, likedCover } = await import('../src/services/music/covers.ts');
const { registerImage, imageUrl } = await import('../src/services/images.ts');
const { buildApp } = await import('../src/app.ts');

const DAY = 86400000;
const NOW = new Date(2026, 11, 3, 12).getTime(); // Thursday 3 Dec 2026, local noon
const iso = (ms: number) => new Date(ms).toISOString();
const OLD = iso(NOW - 200 * DAY);
const LIB = 'mft-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'mft-mov', 'Movies', 'movies', '[]', OLD);

function track(id: string, artist: string, addedAt = OLD, releaseDate: string | null = null) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) {
    db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: `Artist ${artist}`, sort_title: artist, poster: `art-${artist}`, added_at: OLD, updated_at: OLD });
    db.insert('items', { id: `${artist}-al`, library_id: LIB, type: 'album', title: `${artist} album`, sort_title: artist, parent_id: artist, poster: `cover-${artist}`, genres: '["Rock"]', added_at: OLD, updated_at: OLD });
  }
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: `${artist}-al`, grandparent_id: artist, genres: '["Rock"]', duration_ms: 180000, added_at: addedAt, updated_at: addedAt, release_date: releaseDate });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
}
for (let a = 0; a < 5; a++) for (let t = 0; t < 6; t++) track(`mft-a${a}-t${t}`, `mft-a${a}`);
for (let t = 0; t < 5; t++) track(`mft-new${t}`, 'mft-newart', iso(NOW - 2 * DAY - t * 1000));
// Released last month (New releases), in the library for a long time.
for (let t = 0; t < 5; t++) track(`mft-rel${t}`, 'mft-relart', OLD, `2026-11-0${t + 1}`);
db.insert('items', { id: 'mft-movie', library_id: 'mft-mov', type: 'movie', title: 'A movie', sort_title: 'a movie', added_at: OLD, updated_at: OLD });
refreshFeatureMap();

const app = await buildApp();
const tokenFor = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `mft-${id}`, deviceName: 'test', platform: 'web' }).token}` });
let n = 0;
const newUser = (extra: Record<string, unknown> = {}) => createUser({ username: `mft-u${n++}`, password: 'pass1234', ...extra });
function play(u: string, item: string, ageDays: number, times = 1) {
  for (let i = 0; i < times; i++) db.insert('play_history', { user_id: u, item_id: item, started_at: iso(NOW - ageDays * DAY - i * 60000), duration_ms: 180000, source: null });
}
const tracks = (a: number) => Array.from({ length: 6 }, (_, t) => `mft-a${a}-t${t}`);
const playlistOf = (u: string, kind: string) => db.get<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = ?", u, kind)?.id ?? null;
const membersOf = (id: string) => db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', id).map((r) => r.item_id);
/** Local time on a December 2026 day. */
const at = (day: number, hour: number, min = 0) => new Date(2026, 11, day, hour, min).getTime();

test('regenerating keeps the playlist id and swaps members atomically', async () => {
  const u = await newUser();
  const first = publishGenerated(u.id, 'on-repeat', tracks(0), {});
  assert.ok(first);
  assert.deepEqual(membersOf(first), tracks(0));
  const before = db.get<{ generated_at: string }>('SELECT generated_at FROM items WHERE id = ?', first)!.generated_at;
  // A smart-download rule on a phone points at the playlist (Review Focus 4).
  db.insert('download_rules', { id: 'mft-rule', user_id: u.id, device_id: 'phone', device_name: 'Phone', platform: 'android', show_id: first, keep_count: 3, created_at: OLD, updated_at: OLD });

  // A second connection reads the playlist at every statement of the swap: it sees the old or the new list, never empty.
  const reader = new DatabaseSync(config.dbPath, { readOnly: true });
  const count = reader.prepare('SELECT COUNT(*) n FROM collection_items WHERE collection_id = ?');
  const seen: number[] = [];
  dbTrace.start = () => {
    seen.push(Number((count.get(first) as { n: number }).n));
  };
  await new Promise((r) => setTimeout(r, 5));
  let second: string;
  try {
    second = publishGenerated(u.id, 'on-repeat', [...tracks(1), ...tracks(2).slice(0, 2)], {});
  } finally {
    delete dbTrace.start;
  }
  assert.ok(seen.length >= 3, 'the reader looked during the swap');
  assert.ok(seen.every((c) => c === 6 || c === 8), `reader saw ${seen.join(',')}`);
  assert.equal(Number((count.get(first) as { n: number }).n), 8, 'and the new list once committed');
  reader.close();

  assert.equal(second, first, 'same item id');
  assert.deepEqual(membersOf(first), [...tracks(1), ...tracks(2).slice(0, 2)]);
  assert.ok(db.get<{ generated_at: string }>('SELECT generated_at FROM items WHERE id = ?', first)!.generated_at >= before);
  assert.ok(db.get('SELECT 1 FROM download_rules WHERE id = ? AND show_id = ?', 'mft-rule', first), 'the download rule still points at it');
  assert.equal(db.all("SELECT id FROM items WHERE owner_id = ? AND generated = 'on-repeat'", u.id).length, 1);

  // Songs deleted between generation and publishing are skipped, not an error.
  assert.equal(publishGenerated(u.id, 'on-repeat', ['mft-gone', ...tracks(3)], {}), first);
  assert.deepEqual(membersOf(first), tracks(3));
});

test('titles, overview and artwork', async () => {
  const u = await newUser();
  const id = publishGenerated(u.id, 'daily-mix-2', [...tracks(1), ...tracks(0)], { artistIds: ['mft-a1', 'mft-a0', 'mft-a2', 'mft-a3'] });
  const it = getItem(u, id, false);
  assert.equal(it.title, 'Daily Mix 2');
  assert.equal(it.titleKey, 'music.made.dailyMix');
  assert.deepEqual(it.titleVars, { n: '2' });
  assert.equal(it.overview, 'Artist mft-a1, Artist mft-a0, Artist mft-a2 and more');
  assert.equal(it.posterUrl, imageUrl('art-mft-a1'), 'no collage given: the first artist');
  assert.equal(it.generated, 'daily-mix-2');
  assert.equal(it.shared, false);

  const nos = getItem(u, publishGenerated(u.id, 'new-on-server', ['mft-new0', 'mft-new1', 'mft-a4-t0'], {}), false);
  assert.equal(nos.title, 'Newly added');
  assert.equal(nos.titleKey, 'music.made.newOnServer');
  assert.ok(nos.titleVars?.server, 'server name still sent for older apps ("New on {server}")');
  assert.equal(nos.posterUrl, imageUrl('cover-mft-newart'), 'first track’s album art');
  assert.equal(nos.overview, 'Artist mft-newart, Artist mft-a4 and more');

  const rel = getItem(u, publishGenerated(u.id, 'new-releases-songs', tracks(3), {}), false);
  assert.equal(rel.title, 'New releases');
  assert.equal(rel.titleKey, 'music.made.newReleasesSongs');
  assert.equal(rel.titleVars, undefined);

  const dw = getItem(u, publishGenerated(u.id, 'discover-weekly', tracks(4), {}), false);
  assert.equal(dw.titleKey, 'music.made.discoverWeekly');
  assert.equal(dw.titleVars, undefined);

  // The owner's language: overview written in Romanian for a Romanian listener.
  const ro = await newUser({ preferences: { uiLanguage: 'ro' } });
  db.run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify({ uiLanguage: 'ro' }), ro.id);
  assert.equal(getItem(ro, publishGenerated(ro.id, 'on-repeat', tracks(2), {}), false).overview, 'Artist mft-a2 și alții');
});

const noFfmpeg = spawnSync(config.ffmpeg, ['-version']).status !== 0 && 'no ffmpeg';
/** Width × height of a JPEG/PNG through ffprobe. */
const sizeOf = (f: string) => String(spawnSync(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).stdout).trim();

test('generated covers: artist pictures for a Daily Mix, album covers for the others, one picture under four', () => {
  assert.deepEqual(coverArt('daily-mix-1', tracks(0), ['mft-a1', 'mft-a0', 'mft-a2', 'mft-a3', 'mft-a4']), ['art-mft-a1', 'art-mft-a0', 'art-mft-a2', 'art-mft-a3']);
  assert.deepEqual(coverArt('on-repeat', [...tracks(0), ...tracks(1), ...tracks(2), ...tracks(3)]), ['cover-mft-a0', 'cover-mft-a1', 'cover-mft-a2', 'cover-mft-a3']);
  assert.deepEqual(coverArt('on-repeat', [...tracks(0), ...tracks(1)]), ['cover-mft-a0'], 'two pictures: the first alone');
  // The graph: a 2×2, one picture or a gradient; the title only when the font is there.
  assert.match(coverFilter(4, 'E8457A', 'Daily Mix 1', true), /xstack=inputs=4/);
  assert.match(coverFilter(4, 'E8457A', 'Daily Mix 1', true), /drawtext=fontfile=Outfit-Bold\.ttf:expansion=none:textfile=title\.txt/);
  assert.doesNotMatch(coverFilter(1, 'E8457A', 'Daily Mix 1', false), /drawtext|xstack/);
  assert.match(coverFilter(0, 'E8457A', null, true), /geq=/);
});

test('generated covers are drawn in the owner\'s language and reused for the same inputs', { skip: noFfmpeg }, async () => {
  const dir = path.join(config.dataDir, 'mft-art');
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, colour] of ['red', 'green', 'blue', 'yellow'].entries()) {
    const f = path.join(dir, `${colour}.jpg`);
    assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=${colour}:s=${64 + i * 16}x64`, '-frames:v', '1', f]).status, 0);
    db.run('UPDATE items SET poster = ? WHERE id = ?', registerImage(f)!, `mft-a${i}`);
  }
  try {
    const u = await newUser();
    const artists = ['mft-a0', 'mft-a1', 'mft-a2', 'mft-a3', 'mft-a4'];
    const cover = await coverFor(u.id, 'daily-mix-1', tracks(0), artists);
    assert.ok(cover);
    const src = db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', cover)!.source;
    assert.ok(src.startsWith(path.join(config.imageCacheDir, 'mixes')), src);
    assert.equal(sizeOf(src), '600,600');
    assert.equal(await coverFor(u.id, 'daily-mix-1', tracks(0), artists), cover, 'same inputs, same cover');
    // A Romanian listener's title differs, so their cover is another file.
    const ro = await newUser();
    db.run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify({ uiLanguage: 'ro' }), ro.id);
    assert.notEqual(await coverFor(ro.id, 'daily-mix-1', tracks(0), artists), cover);
    // A playlist without any art still gets a cover (a gradient); an empty one none.
    assert.ok(await coverFor(u.id, 'discover-weekly', ['mft-none']));
    assert.equal(await coverFor(u.id, 'discover-weekly', []), null);

    const id = publishGenerated(u.id, 'daily-mix-1', tracks(0), { artistIds: ['mft-a0'], cover });
    assert.equal(getItem(u, id, false).posterUrl, imageUrl(cover));
    // The cover nobody uses any more is removed with its image row.
    const other = await coverFor(u.id, 'daily-mix-1', tracks(0), ['mft-a3', 'mft-a2', 'mft-a1', 'mft-a0']);
    assert.ok(other && other !== cover);
    publishGenerated(u.id, 'daily-mix-1', tracks(0), { artistIds: ['mft-a3'], cover: other });
    assert.equal(fs.existsSync(src), false);
    assert.equal(db.get('SELECT 1 FROM images WHERE id = ?', cover), undefined);
  } finally {
    for (let i = 0; i < 4; i++) db.run('UPDATE items SET poster = ? WHERE id = ?', `art-mft-a${i}`, `mft-a${i}`);
  }
});

test('Liked Songs has a cover of its own', { skip: noFfmpeg }, async () => {
  const img = await likedCover();
  assert.ok(img);
  assert.equal(sizeOf(db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', img)!.source), '600,600');
  const u = await newUser();
  db.insert('items', { id: 'mft-liked', library_id: null, type: 'playlist', title: 'Liked Songs', sort_title: 'Liked Songs', added_at: OLD, updated_at: OLD, owner_id: u.id, generated: 'liked', generated_at: OLD });
  await setLikedCover(u.id);
  assert.equal(getItem(u, 'mft-liked', false).posterUrl, imageUrl(img));
  db.run("DELETE FROM items WHERE id = 'mft-liked'");
});

test('empty result removes the playlist', async () => {
  const u = await newUser();
  const id = publishGenerated(u.id, 'daily-mix-3', tracks(0), {});
  assert.ok(db.get('SELECT 1 FROM items WHERE id = ?', id));
  assert.equal(publishGenerated(u.id, 'daily-mix-3', [], {}), '');
  assert.equal(db.get('SELECT 1 FROM items WHERE id = ?', id), undefined);
  assert.equal(db.get('SELECT 1 FROM collection_items WHERE collection_id = ?', id), undefined);
  // Nothing to remove: still fine; nothing created.
  assert.equal(publishGenerated(u.id, 'daily-mix-3', [], {}), '');
  // Only deleted songs: nothing left to hold, so no playlist either.
  assert.equal(publishGenerated(u.id, 'daily-mix-3', ['mft-gone'], {}), '');
  assert.equal(playlistOf(u.id, 'daily-mix-3'), null);
  assert.throws(() => publishGenerated(u.id, 'liked', tracks(0), {}), /Liked Songs/);
});

test('generated playlists are read-only and private', async () => {
  const owner = await newUser();
  const other = await newUser();
  const admin = await newUser({ isAdmin: true });
  const id = publishGenerated(owner.id, 'discover-weekly', tracks(0), {});
  const call = (u: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/v1${url}`, headers: tokenFor(u), ...(payload ? { payload } : {}) });

  assert.equal((await call(owner.id, 'GET', `/items/${id}`)).statusCode, 200);
  assert.equal((await call(other.id, 'GET', `/items/${id}`)).statusCode, 404);
  assert.equal((await call(admin.id, 'GET', `/items/${id}`)).statusCode, 404, 'no admin exception');
  assert.equal((await call(owner.id, 'POST', `/playlists/${id}/items`, { itemIds: ['mft-a1-t0'] })).statusCode, 403);
  assert.equal((await call(owner.id, 'DELETE', `/playlists/${id}/items/mft-a0-t0`)).statusCode, 403);
  assert.equal((await call(owner.id, 'PATCH', `/playlists/${id}`, { title: 'Mine now' })).statusCode, 403);
  assert.equal((await call(owner.id, 'PATCH', `/playlists/${id}`, { shared: true })).statusCode, 403);
  assert.equal((await call(owner.id, 'PUT', `/playlists/${id}/order`, { itemIds: tracks(0).reverse() })).statusCode, 403);
  assert.equal((await call(owner.id, 'DELETE', `/playlists/${id}`)).statusCode, 403);
  assert.deepEqual(membersOf(id), tracks(0));

  // Even a stray shared flag never exposes it, and the next refresh clears it.
  db.run('UPDATE items SET shared = 1 WHERE id = ?', id);
  assert.deepEqual(listContainers(other, 'playlist', 'shared').map((p) => p.id).filter((x) => x === id), []);
  assert.equal((await call(other.id, 'GET', `/items/${id}`)).statusCode, 404);
  publishGenerated(owner.id, 'discover-weekly', tracks(1), {});
  assert.equal(db.get<{ shared: number }>('SELECT shared FROM items WHERE id = ?', id)!.shared, 0);

  assert.deepEqual(listContainers(owner, 'playlist', 'made').map((p) => p.id), [id]);
  assert.deepEqual(listContainers(owner, 'playlist', 'mine').map((p) => p.id), []);
  assert.deepEqual(getChildren(owner, id, {}).items.map((i) => i.id), tracks(1));
});

test('due rules by weekday', async () => {
  const u = await newUser();
  const all = ['daily-mix', 'christmas-mix', 'on-repeat', 'liked', 'discover-weekly', 'genre-mixes', 'new-on-server', 'new-releases-songs', 'new-releases', 'charts'];
  const mark = (now: number) => {
    for (const s of dueSteps(u.id, now)) setKv(stepKvKey(u.id, s), dueDay(now));
  };
  const dueDay = (now: number) => {
    const d = new Date(now - (new Date(now).getHours() < 4 ? DAY : 0));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  // Never made: everything is due at once (a new listener doesn't wait for Monday or Friday).
  assert.deepEqual(dueSteps(u.id, at(3, 12)).sort(), [...all].sort());
  mark(at(3, 12)); // Thursday
  assert.deepEqual(dueSteps(u.id, at(3, 23)), [], 'same day: nothing');
  assert.deepEqual(dueSteps(u.id, at(4, 3, 59)), [], 'Friday before 04:00 still counts as Thursday');
  assert.deepEqual(dueSteps(u.id, at(4, 4, 1)).sort(), ['charts', 'christmas-mix', 'daily-mix', 'liked', 'new-on-server', 'new-releases', 'new-releases-songs', 'on-repeat'], 'Friday after 04:00');
  mark(at(4, 4, 1));
  assert.deepEqual(dueSteps(u.id, at(4, 18)), []);
  assert.deepEqual(dueSteps(u.id, at(5, 5)).sort(), ['christmas-mix', 'daily-mix', 'liked', 'on-repeat'], 'Saturday: daily only');
  mark(at(5, 5));
  assert.deepEqual(dueSteps(u.id, at(7, 2)).sort(), ['christmas-mix', 'daily-mix', 'liked', 'on-repeat'], 'Monday 02:00 is still Sunday');
  assert.deepEqual(dueSteps(u.id, at(7, 4, 30)).sort(), ['christmas-mix', 'daily-mix', 'discover-weekly', 'genre-mixes', 'liked', 'on-repeat'], 'Monday after 04:00');
  mark(at(7, 4, 30));
  assert.deepEqual(dueSteps(u.id, at(8, 9)).sort(), ['christmas-mix', 'daily-mix', 'liked', 'on-repeat'], 'Tuesday: daily only');
  // A missed Friday (server off) is caught up on the next run.
  assert.deepEqual(dueSteps(u.id, at(12, 9)).sort(), ['charts', 'christmas-mix', 'daily-mix', 'liked', 'new-on-server', 'new-releases', 'new-releases-songs', 'on-repeat'], 'Saturday after a missed Friday');
  assert.equal(getKv(`mfy:${u.id}:discover-weekly`, null), '2026-12-07');
});

test('the task refreshes active users only, with enforced rules and the shared played set', async () => {
  const active = await newUser();
  for (const a of [0, 1, 2]) for (const t of tracks(a)) play(active.id, t, 3, 2);
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', active.id, 'mft-a3-t0', OLD);
  // Their own play-rules preset (no a1) is for radio and mixes they start, never Made for you.
  db.run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify({ djRules: { activePresetId: 'x', presets: [{ id: 'x', name: 'No a1', rules: { excludeArtists: ['Artist mft-a1'] } }] } }), active.id);
  const stale = await newUser();
  for (const t of tracks(0)) play(stale.id, t, 70, 3);
  const videoOnly = await newUser();
  play(videoOnly.id, 'mft-movie', 1, 5);
  const disabled = await newUser();
  for (const t of tracks(0)) play(disabled.id, t, 1, 3);
  db.run('UPDATE users SET disabled = 1 WHERE id = ?', disabled.id);

  const progress: number[] = [];
  await refreshMadeForYou((p) => progress.push(p), at(3, 12));
  assert.ok(progress.length && progress[progress.length - 1] === 100);

  const or = playlistOf(active.id, 'on-repeat');
  assert.ok(or, 'On Repeat for the active listener');
  assert.equal(membersOf(or!).length, 18);
  assert.ok(membersOf(or!).some((id) => id.startsWith('mft-a1-')), 'the personal preset is ignored');
  assert.ok(playlistOf(active.id, 'new-on-server'), 'Newly added');
  const nr = playlistOf(active.id, 'new-releases-songs');
  assert.ok(nr, 'New releases');
  assert.deepEqual(membersOf(nr!), ['mft-rel4', 'mft-rel3', 'mft-rel2', 'mft-rel1', 'mft-rel0'], 'newest release first');
  assert.ok(db.get("SELECT 1 FROM items WHERE owner_id = ? AND generated = 'liked'", active.id), 'Liked Songs rebuilt');
  assert.equal(getKv(`mfy:${active.id}:on-repeat`, null), '2026-12-03');
  for (const u of [stale, videoOnly, disabled]) {
    assert.equal(db.get('SELECT 1 FROM items WHERE owner_id = ? AND generated IS NOT NULL', u.id), undefined, u.username);
    assert.equal(db.get("SELECT 1 FROM settings WHERE key LIKE ?", `mfy:${u.id}:%`), undefined, u.username);
  }

  // Admin-enforced restrictions shape the lists: block artist a0 and the next day's On Repeat drops it.
  const { setEnforced } = await import('../src/services/dj/rules.ts');
  setEnforced(active.id, { excludeArtists: ['Artist mft-a0'] });
  await refreshMadeForYou(() => {}, at(4, 5));
  assert.equal(getKv(`mfy:${active.id}:new-releases-songs`, null), '2026-12-04', 'New releases refreshed on Friday');
  assert.equal(playlistOf(active.id, 'new-releases-songs'), nr, 'same id');
  assert.equal(playlistOf(active.id, 'on-repeat'), or, 'same id');
  assert.ok(membersOf(or!).every((id) => !id.startsWith('mft-a0-')), membersOf(or!).join(','));
  assert.equal(membersOf(or!).length, 12);

  // Running again the same day changes nothing.
  const at1 = db.get<{ generated_at: string }>('SELECT generated_at FROM items WHERE id = ?', or)!.generated_at;
  await new Promise((r) => setTimeout(r, 5));
  await refreshMadeForYou(() => {}, at(4, 9));
  assert.equal(db.get<{ generated_at: string }>('SELECT generated_at FROM items WHERE id = ?', or)!.generated_at, at1);

  // Generators take the person's played set from the context when the task passes it.
  const user = active;
  const allowed = allowedTracks(user);
  const ctx = { user, allowed, map: getFeatureMap(), now: NOW };
  const p = listeningProfile(user.id, NOW);
  assert.ok(newOnServer(p, ctx).includes('mft-new0'));
  assert.ok(!newOnServer(p, { ...ctx, played: new Set(['mft-new0']) }).includes('mft-new0'));
});

test('after the upgrade, a New on <server> list made this week is rebuilt as Newly added at the next pass', async () => {
  const u = await newUser();
  for (const a of [0, 1, 2]) for (const t of tracks(a)) play(u.id, t, 3, 2);
  // This week's run already happened under the old rules: a widened list of older songs, recorded under the old key.
  const old = publishGenerated(u.id, 'new-on-server', tracks(4), {});
  for (const s of dueSteps(u.id, at(3, 12))) setKv(s === 'new-on-server' ? `mfy:${u.id}:new-on-server` : stepKvKey(u.id, s), '2026-12-03');
  assert.deepEqual(dueSteps(u.id, at(3, 13)), ['new-on-server'], 'only Newly added runs again');
  const before = db.get<{ generated_at: string }>("SELECT generated_at FROM items WHERE owner_id = ? AND generated = 'on-repeat'", u.id);
  await refreshMadeForYou(() => {}, at(3, 13));
  assert.equal(playlistOf(u.id, 'new-on-server'), old, 'same playlist id');
  assert.deepEqual(membersOf(old).sort(), ['mft-new0', 'mft-new1', 'mft-new2', 'mft-new3', 'mft-new4']);
  assert.equal(getKv(stepKvKey(u.id, 'new-on-server'), null), '2026-12-03');
  assert.equal(db.get<{ generated_at: string }>("SELECT generated_at FROM items WHERE owner_id = ? AND generated = 'on-repeat'", u.id), before, 'nothing else ran');
  assert.deepEqual(dueSteps(u.id, at(3, 14)), [], 'and only once');
});

test('a new listener who uses the server gets a starter Daily Mix of new music; one never seen gets nothing', async () => {
  const seen = await newUser();
  db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', iso(at(3, 10)), seen.id);
  const unseen = await newUser();
  const noMusic = await newUser({ libraryIds: ['mft-mov'] });
  db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', iso(at(3, 10)), noMusic.id);
  await refreshMadeForYou(() => {}, at(3, 12));
  const mix = playlistOf(seen.id, 'daily-mix-1');
  assert.ok(mix, 'starter Daily Mix');
  const ids = membersOf(mix!);
  assert.ok(ids.length >= 15, `${ids.length} songs`);
  // The newly added songs make it in, alongside the rest of the (small) library.
  for (const t of ['mft-new0', 'mft-new1', 'mft-new2', 'mft-new3']) assert.ok(ids.includes(t), t);
  assert.ok(playlistOf(seen.id, 'new-on-server'), 'New on server');
  for (const u of [unseen, noMusic]) assert.equal(db.get('SELECT 1 FROM items WHERE owner_id = ? AND generated IS NOT NULL', u.id), undefined, u.username);

  // Once they listen enough, the next day's refresh brings the taste-based mix instead (same playlist id).
  for (const a of [0, 1, 2]) for (const t of tracks(a)) play(seen.id, t, 0.1, 1);
  await refreshMadeForYou(() => {}, at(4, 12));
  assert.equal(playlistOf(seen.id, 'daily-mix-1'), mix);
  const after = membersOf(mix!);
  assert.ok(after.some((id) => /^mft-a[012]-/.test(id)), 'built from what they play now');
});

test('the weekly artist country fill runs after the lists; a MusicBrainz failure does not hold them up or use up the week', async () => {
  db.insert('items', { id: 'mft-mbart', library_id: LIB, type: 'artist', title: 'MB artist', sort_title: 'mb', external_ids: JSON.stringify({ musicbrainzArtist: 'abababab-abab-4bab-8bab-abababababab' }), added_at: OLD, updated_at: OLD });
  const u = await newUser();
  for (const a of [0, 1, 2]) for (const t of tracks(a)) play(u.id, t, 3, 2);
  const realFetch = globalThis.fetch;
  const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
  setProviderHttpOptions('musicbrainz', { base: 'http://mb.test/ws/2', minIntervalMs: 0 });
  let publishedWhenAsked: boolean | null = null;
  globalThis.fetch = (async () => {
    publishedWhenAsked ??= !!playlistOf(u.id, 'on-repeat');
    return new Response('down', { status: 500 });
  }) as typeof fetch;
  try {
    await refreshMadeForYou(() => {}, at(7, 12)); // Monday
  } finally {
    globalThis.fetch = realFetch;
    setProviderHttpOptions('musicbrainz', null);
  }
  assert.equal(publishedWhenAsked, true, 'MusicBrainz was asked after the lists were published');
  assert.ok(playlistOf(u.id, 'on-repeat'));
  assert.equal(getKv('mfy:artist-countries', null), null, 'nothing stored: the week is not used up');
  assert.equal(getKv('mfy:artist-countries:tried', null), '2026-12-07', 'but not tried again the same day');
});
