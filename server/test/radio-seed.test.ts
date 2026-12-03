// "Start radio" from what's playing: the song (or its album / artist) always seeds the mix, even when the listener's
// play rules exclude it or the library is larger than the candidate cap. Regression: "No playable tracks for that seed".
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');

const now = new Date().toISOString();
const LIB = 'rs-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
function album(id: string, artist: string, genre: string, n: number) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: artist, sort_title: artist, added_at: now, updated_at: now });
  db.insert('items', { id, library_id: LIB, type: 'album', title: id, sort_title: id, parent_id: artist, genres: JSON.stringify([genre]), added_at: now, updated_at: now });
  for (let i = 0; i < n; i++) {
    const t = `${id}-t${i}`;
    db.insert('items', { id: t, library_id: LIB, type: 'track', title: t, sort_title: t, parent_id: id, grandparent_id: artist, genres: JSON.stringify([genre]), duration_ms: 180000, added_at: now, updated_at: now });
    db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  }
}
album('rs-rock', 'rs-rocker', 'Rock', 6);
album('rs-manele', 'rs-singer', 'Manele', 4);

test('the playing song seeds the radio even when the active play rules leave out its genre', async () => {
  const u = await createUser({ username: 'rs-rules', password: 'pass1234' });
  const prefs = { djRules: { activePresetId: 'p1', presets: [{ id: 'p1', name: 'Rock only', rules: { genres: ['Rock'] } }] } };
  db.run('UPDATE users SET preferences = ? WHERE id = ?', JSON.stringify(prefs), u.id);
  const user = { ...u, preferences: { ...u.preferences, ...prefs } } as typeof u;
  for (const seed of ['rs-manele-t0', 'rs-manele', 'rs-singer']) {
    const mix = buildMix(user, { seedItemId: seed, count: 10, presetId: 'p1' });
    assert.ok(mix.tracks.length > 0, `seed ${seed}: a radio`);
    if (seed === 'rs-manele-t0') assert.equal(mix.tracks[0].item.id, 'rs-manele-t0', 'starts with the song that is playing');
    // What follows keeps to the rules (Rock), apart from the seed's own tracks.
    assert.ok(mix.tracks.slice(1).some((t) => t.item.id.startsWith('rs-rock')), `seed ${seed}: rules still shape the rest`);
  }
});

test('the playing song seeds the radio in a library larger than the candidate cap', async () => {
  const u = await createUser({ username: 'rs-big', password: 'pass1234' });
  // 50,000+ filler tracks inserted before the seed, so a capped candidate list would not contain it.
  db.tx(() => {
    for (let i = 0; i < 50010; i++) {
      const t = `rs-fill-${i}`;
      db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, genres, duration_ms, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', t, LIB, 'track', t, t, 'rs-rock', 'rs-rocker', '["Rock"]', 180000, now, now);
      db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${t}-m`, t, `/f/${t}.mp3`, 'mp3', 180000, 1, 1);
    }
  });
  album('rs-late', 'rs-late-artist', 'Jazz', 3);
  const mix = buildMix(u, { seedItemId: 'rs-late-t1', count: 10 });
  assert.equal(mix.tracks[0].item.id, 'rs-late-t1');
});
