// Poster badges: list responses carry each video's best-file quality, and the per-profile badge choice is validated.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { mergePrefs, createUser } = await import('../src/services/auth.ts');
const { qualityOf, selectItems } = await import('../src/services/items.ts');

test('quality: resolution from the larger side, Dolby Vision over HDR, Atmos from the audio tracks', () => {
  assert.deepEqual(qualityOf('[3840,1600,1,"dolbyvision",1]').quality, { res: '4K', hdr: 'dv', atmos: true });
  assert.deepEqual(qualityOf('[1920,800,0,"hdr10",0]').quality, { res: '1080p', hdr: 'hdr', atmos: false });
  assert.deepEqual(qualityOf('[1280,720,0,"sdr",0]').quality, { res: '720p', hdr: null, atmos: false });
  assert.deepEqual(qualityOf('[640,480,0,null,0]').quality, { res: 'SD', hdr: null, atmos: false });
  assert.deepEqual(qualityOf(null), {});
});

test('list responses carry the best file’s quality for movies', async () => {
  const u = await createUser({ username: 'pb-admin', password: 'password-123', isAdmin: true } as never);
  db.run("INSERT INTO libraries (id, name, type, paths, created_at) VALUES ('pb', 'Movies', 'movies', '[]', '2026-01-01')");
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('pb-m', 'pb', 'movie', 'M', 'M', '2026-01-01', '2026-01-01')");
  db.run(`INSERT INTO media (id, item_id, path, width, height, hdr, video_range, audio) VALUES
    ('pb-1', 'pb-m', '/x/m-1080.mkv', 1920, 1080, 0, NULL, '[{"codec":"ac3"}]'),
    ('pb-2', 'pb-m', '/x/m-2160.mkv', 3840, 2160, 1, '{"hdrFormat":"hdr10"}', '[{"codec":"truehd","atmos":true}]')`);
  const [m] = selectItems(u, "i.id = 'pb-m'", []);
  assert.deepEqual(m.quality, { res: '4K', hdr: 'hdr', atmos: true });
});

test('poster badge preferences: known sources only, no repeats, at most three', () => {
  const p = mergePrefs({}, { posterBadges: { ratings: ['imdb', 'imdb', 'bogus', 'rottenTomatoes', 'metacritic', 'trakt'] as never, quality: true, newTag: 'yes' as never } });
  assert.deepEqual(p.posterBadges, { ratings: ['imdb', 'rottenTomatoes', 'metacritic'], quality: true, newTag: false });
  assert.equal(mergePrefs({}, { posterBadges: null as never }).posterBadges, undefined);
  assert.equal(mergePrefs({}, {}).posterBadges, undefined, 'off unless chosen');
});
