// Poster badges: list responses carry each video's best-file quality, and the per-profile badge choice is validated.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { mergePrefs, createUser } = await import('../src/services/auth.ts');
const { qualityOf, selectItems, audioLabel, channelLabel } = await import('../src/services/items.ts');

test('quality: resolution from the larger side, Dolby Vision over HDR, Atmos from the audio tracks', () => {
  const q = (s: string) => { const { res, hdr, atmos } = qualityOf(s).quality!; return { res, hdr, atmos }; };
  assert.deepEqual(q('[3840,1600,1,"dolbyvision",1]'), { res: '4K', hdr: 'dv', atmos: true });
  assert.deepEqual(q('[1920,800,0,"hdr10",0]'), { res: '1080p', hdr: 'hdr', atmos: false });
  assert.deepEqual(q('[1280,720,0,"sdr",0]'), { res: '720p', hdr: null, atmos: false });
  assert.deepEqual(q('[640,480,0,null,0]'), { res: 'SD', hdr: null, atmos: false });
  assert.deepEqual(qualityOf(null), {});
});

test('list responses carry the best file’s quality for movies', async () => {
  const u = await createUser({ username: 'pb-admin', password: 'password-123', isAdmin: true } as never);
  db.run("INSERT INTO libraries (id, name, type, paths, created_at) VALUES ('pb', 'Movies', 'movies', '[]', '2026-01-01')");
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('pb-m', 'pb', 'movie', 'M', 'M', '2026-01-01', '2026-01-01')");
  db.run(`INSERT INTO media (id, item_id, path, width, height, hdr, video_range, audio) VALUES
    ('pb-1', 'pb-m', '/x/m-1080.mkv', 1920, 1080, 0, NULL, '[{"codec":"ac3"}]'),
    ('pb-2', 'pb-m', '/x/m-2160.mkv', 3840, 2160, 1, '{"hdrFormat":"hdr10"}', '[{"codec":"truehd","atmos":true}]')`);
  db.run(`UPDATE media SET video_codec = 'hevc', edition = 'IMAX', audio = '[{"codec":"ac3","channels":2},{"codec":"truehd","atmos":true,"channels":8}]' WHERE id = 'pb-2'`);
  const [m] = selectItems(u, "i.id = 'pb-m'", []);
  assert.deepEqual(m.quality, { res: '4K', hdr: 'hdr', atmos: true, videoCodec: 'HEVC', audioCodec: 'TrueHD', channels: '7.1', edition: 'IMAX' });
});

test('audio and channel badge text', () => {
  assert.equal(audioLabel('dts', 'DTS-HD MA'), 'DTS-HD MA');
  assert.equal(audioLabel('dts', 'DTS-HD MA', true), 'DTS:X');
  assert.equal(audioLabel('dts', null), 'DTS');
  assert.equal(audioLabel('eac3'), 'DD+');
  assert.equal(audioLabel('pcm_s24le'), 'PCM');
  assert.equal(audioLabel(null), null);
  assert.deepEqual([8, 6, 2, 1, 0].map(channelLabel), ['7.1', '5.1', '2.0', '1.0', null]);
});

test('poster overlay preferences: each overlay on its own, known values only, no repeats', () => {
  const p = mergePrefs({}, { posterBadges: {
    ratingsOn: true, ratings: ['imdb', 'imdb', 'bogus', 'rottenTomatoes', 'metacritic', 'trakt', 'letterboxd'] as never, fillGaps: true, ratingsPosition: 'top', ratingsStyle: 'neon' as never,
    badgesOn: false, badges: ['atmos', 'resolution', 'atmos', 'sparkles'] as never, badgePosition: 'bottomRight', badgeSize: 'large', maxBadges: 99, landscape: 'yes' as never,
  } });
  assert.deepEqual(p.posterBadges, {
    ratingsOn: true, ratings: ['imdb', 'rottenTomatoes', 'metacritic', 'trakt'], fillGaps: true, ratingsPosition: 'top', ratingsStyle: 'bar',
    badgesOn: false, badges: ['atmos', 'resolution'], badgePosition: 'bottomRight', badgeSize: 'large', maxBadges: 8, landscape: false,
  });
  // Saved before the overlays were split: the quality switch becomes the quality badges, NEW first.
  const old = mergePrefs({ posterBadges: { ratings: ['imdb'], quality: true, newTag: true } as never }, {}).posterBadges!;
  assert.equal(old.ratingsOn, true);
  assert.equal(old.badgesOn, true);
  assert.deepEqual(old.badges, ['new', 'resolution', 'hdr', 'dolbyVision', 'atmos']);
  const ratingsOnly = mergePrefs({ posterBadges: { ratings: ['imdb'], quality: false, newTag: false } as never }, {}).posterBadges!;
  assert.equal(ratingsOnly.badgesOn, false);
  assert.equal(mergePrefs({}, { posterBadges: null as never }).posterBadges, undefined);
  assert.equal(mergePrefs({}, {}).posterBadges, undefined, 'off unless chosen');
});
