// "Sounds like": radio and mixes compare songs by their sound vector (stage 2), falling back to timbre, then neutral.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
const { SOUND_DIM, SOUND_VERSION } = await import('../src/services/dj/sound.ts');
const { buildMix, similarityScore } = await import('../src/services/dj/mix.ts');
const { EMPTY_PROFILE, profileOf, blendProfiles } = await import('../src/services/music/similarity.ts');

const LIB = 'ss-lib';
const NOW = new Date(2026, 11, 1, 12).toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', NOW);

/** A SOUND_DIM vector: `hot` is the strong dimension, `jitter` a little per-track variation. */
function vec(hot: number, jitter = 0): number[] {
  return Array.from({ length: SOUND_DIM }, (_, i) => (i === hot ? 1 : i === 1 ? 0.05 * Math.sin(jitter * 5) : 0));
}
function track(id: string, sound: number[] | null) {
  const artist = `${id}-ar`, album = `${id}-al`;
  db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: artist, sort_title: artist, added_at: NOW, updated_at: NOW });
  db.insert('items', { id: album, library_id: LIB, type: 'album', title: album, sort_title: album, parent_id: artist, genres: JSON.stringify(['Rock']), added_at: NOW, updated_at: NOW });
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: album, grandparent_id: artist, genres: JSON.stringify(['Rock']), duration_ms: 180000, added_at: NOW, updated_at: NOW });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  // Identical timbre everywhere, so only the sound vector can tell the songs apart.
  db.insert('track_analysis', { item_id: id, version: 1, analyzed_at: NOW, timbre: JSON.stringify([1, 0.2, 0.1, 0.3]), bpm: 120, energy: 0.5, camelot: '8A' });
  if (sound) db.insert('track_sound', { item_id: id, media_mtime: 1, version: SOUND_VERSION, vector: encodeVector(sound), analyzed_at: NOW, error: null });
}
track('seed', vec(0));
for (let i = 0; i < 10; i++) track(`near${i}`, vec(0, i));
for (let i = 0; i < 10; i++) track(`far${i}`, vec(20, i));
refreshFeatureMap();

const unit = (v: number[]) => {
  const n = Math.hypot(...v);
  return Float64Array.from(v.map((x) => x / n));
};
const cand = (id: string, sound: number[] | null) => ({
  id, artistId: null, albumId: null, genres: [], durationMs: 180000, favorite: false, rating: null, year: null, styles: [], christmas: false, f: null, sound,
});
const ctxOf = (z: Map<string, Float64Array>, sound: Map<string, Float64Array>) => ({
  map: getFeatureMap(), harmonic: true, z, sound, skips: { tracks: new Map(), artists: new Map() }, preferFavorites: false,
});
const score = (ctx: ReturnType<typeof ctxOf>, p: typeof EMPTY_PROFILE, id: string) => similarityScore(ctx, p, cand(id, null), null);

test('a candidate that sounds like the profile scores higher by sound even when timbre says the opposite', () => {
  const p = { ...EMPTY_PROFILE, z: unit([1, 0]), sound: unit([1, 0, 0]) };
  const z = new Map([['near', unit([0, 1])], ['far', unit([1, 0])]]); // timbre prefers "far"
  const sound = new Map([['near', unit([1, 0.1, 0])], ['far', unit([0, 0, 1])]]);
  assert.ok(score(ctxOf(z, sound), p, 'near') > score(ctxOf(z, sound), p, 'far'));
});

test('a candidate without a sound vector falls back to timbre', () => {
  const p = { ...EMPTY_PROFILE, z: unit([1, 0]), sound: unit([1, 0, 0]) };
  const z = new Map([['a', unit([0.9, Math.sqrt(1 - 0.81)])], ['b', unit([0.1, Math.sqrt(1 - 0.01)])]]);
  const sound = new Map([['b', unit([0.1, Math.sqrt(1 - 0.01), 0])]]); // only b has sound, dot 0.1
  assert.ok(score(ctxOf(z, sound), p, 'a') > score(ctxOf(z, sound), p, 'b'));
});

test('neither vector gives the neutral 0.5 term', () => {
  const p = { ...EMPTY_PROFILE, z: unit([1, 0]), sound: unit([1, 0, 0]) };
  const withNone = score(ctxOf(new Map(), new Map()), p, 'x');
  const base = score(ctxOf(new Map(), new Map()), EMPTY_PROFILE, 'x');
  assert.equal(withNone, base);
  const neutral = 0.45 * 0.5 + 0.25 * 0.5 + 0.05 * 0.5;
  assert.ok(Math.abs(withNone - neutral) < 1e-9, `${withNone}`);
});

test('profileOf builds a unit sound centroid and blendProfiles mixes it', () => {
  const m = getFeatureMap();
  const sOf = (id: string) => { const s = m.sound(m.byId(id)!.idx); return s ? Float64Array.from(s) : undefined; };
  const a = profileOf(m, ['seed', 'near0'], undefined, sOf);
  const b = profileOf(m, ['far0', 'far1'], undefined, sOf);
  const len = (v: Float64Array) => Math.hypot(...v);
  assert.ok(a.sound && b.sound);
  assert.ok(Math.abs(len(a.sound!) - 1) < 1e-9);
  assert.equal(profileOf(m, ['seed']).sound, null);
  const mixed = blendProfiles(a, b, 0.5).sound!;
  assert.ok(Math.abs(len(mixed) - 1) < 1e-9);
  const dot = (x: Float64Array, y: Float64Array) => x.reduce((s, v, i) => s + v * y[i], 0);
  assert.ok(dot(mixed, a.sound!) > dot(b.sound!, a.sound!) && dot(mixed, b.sound!) > dot(a.sound!, b.sound!));
});

test('radio from a seed keeps to songs that sound like it', async () => {
  const user = await createUser({ username: 'ss-user', password: 'pass1234' });
  const mix = buildMix(user, { seedItemId: 'seed', count: 10, mode: 'radio' });
  const ids = mix.tracks.map((t) => t.item.id);
  assert.ok(ids.filter((id) => id.startsWith('near') || id === 'seed').length >= 8, ids.join());
});
