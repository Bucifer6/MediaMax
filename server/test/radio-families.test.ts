// Radio by big genre: `families` picks every song whose tags (or heaviest style) fall in a family, OR-ed with `genres`;
// GET /music/genre-families lists the big genres of what a person may hear.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { createUser, issueToken, getUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');

const app = await buildApp();
after(() => app.close());

const iso = new Date().toISOString();
const lib = (id: string) => db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', iso);
lib('rf-lib');
lib('rf-lib-b');
lib('rf-lib-c');

/** One track per genre tag in `genres` (a separate artist each), plus a media row. Returns the ids in order. */
function tracks(prefix: string, library: string, genres: string[]): string[] {
  return genres.map((genre, i) => {
    const artist = `${prefix}-ar${i}`;
    const t = `${prefix}-t${i}`;
    db.insert('items', { id: artist, library_id: library, type: 'artist', title: artist, sort_title: artist, added_at: iso, updated_at: iso });
    db.insert('items', { id: t, library_id: library, type: 'track', title: t, sort_title: t, grandparent_id: artist, genres: JSON.stringify([genre]), duration_ms: 180000, added_at: iso, updated_at: iso });
    db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    return t;
  });
}

const mixed = tracks('rf-mix', 'rf-lib', ['australian indie rock', 'Rock', 'soft rock', 'chicago house']);
const [indie, rock, soft, house] = mixed;
// 25 rock and 5 jazz tracks in their own library.
const rock25 = tracks('rf-r', 'rf-lib-b', Array(25).fill('Rock'));
const jazz5 = tracks('rf-j', 'rf-lib-b', Array(5).fill('Jazz'));
refreshFeatureMap();

const admin = getUser((await createUser({ username: 'rf-admin', password: 'pass1234', isAdmin: true })).id);
const outsiderUser = await createUser({ username: 'rf-outsider', password: 'pass1234', libraryIds: ['rf-lib-c'] });
const bearer = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `d-${id}`, deviceName: 't', platform: 'web' }).token}` });
const families = async (id: string, qs = '') => (await app.inject({ method: 'GET', url: `/api/v1/music/genre-families${qs}`, headers: bearer(id) })).json();

// A mix with no matching song throws "No music matches those filters" (an empty candidate list), shown here as [].
function ids(req: object, seed = 1): string[] {
  try {
    return buildMix(admin, { mode: 'radio', libraryId: 'rf-lib', count: 20, artistGap: 0, ...req }, undefined, { random: seeded(seed) }).tracks.map((t) => t.item.id).sort();
  } catch (e) {
    if ((e as { code?: string }).code === 'bad_request' && /No music matches/.test((e as Error).message)) return [];
    throw e;
  }
}

function seeded(n: number): () => number {
  let a = n >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('families picks every rock tag', () => {
  assert.deepEqual(ids({ families: ['Rock'] }), [indie, rock, soft].sort());
});

test('families and genres are OR-ed', () => {
  assert.deepEqual(ids({ families: ['Rock'], genres: ['chicago house'] }), [...mixed].sort());
});

test('unknown family matches nothing', () => {
  assert.deepEqual(ids({ families: ['Polka Metal'] }), []);
});

test('no families behaves as before', () => {
  assert.deepEqual(ids({}, 7), ids({ families: undefined }, 7));
  assert.deepEqual(ids({ genres: ['chicago house'] }), [house]);
  assert.equal((ids({})).length, 4);
});

test('GET /music/genre-families lists families with 20 or more songs', async () => {
  assert.deepEqual(await families(admin.id, '?libraryId=rf-lib-b'), [{ family: 'Rock', songs: 25 }]);
  assert.ok(rock25.length === 25 && jazz5.length === 5);
  const all = await families(admin.id);
  assert.deepEqual(all, [{ family: 'Rock', songs: 28 }]); // 25 + the three rock tracks; Jazz and House stay under 20
});

test('genre-families: another library gives [] and a person without access gets []', async () => {
  assert.deepEqual(await families(admin.id, '?libraryId=rf-lib-c'), []);
  assert.deepEqual(await families(outsiderUser.id, '?libraryId=rf-lib-b'), []);
  assert.deepEqual(await families(outsiderUser.id), []);
});
