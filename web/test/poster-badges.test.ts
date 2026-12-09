import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ItemQuality } from '@mediamax/shared';
import { badgeEntries, ratingEntries } from '../src/components/PosterBadges';

test('ratingEntries: the chosen sources in order, at most four, missing ones left out', () => {
  const item = { communityRating: 6.44, ratings: { imdb: 7.46, rottenTomatoes: 31, metacritic: 72, letterboxd: 3.62, trakt: 0 } };
  const e = ratingEntries(item, ['rottenTomatoes', 'tmdb', 'imdb', 'metacritic', 'letterboxd']);
  assert.deepEqual(e.map((x) => [x.source, x.text, x.tone]), [['rottenTomatoes', '31%', 'bad'], ['imdb', '7.5', undefined], ['metacritic', '72', 'good']]);
  assert.equal(e[1].label, 'IMDb 7.5/10');
  assert.deepEqual(ratingEntries(item, ['metacritic', 'letterboxd', 'community']).map((x) => [x.text, x.tone]), [['72', 'good'], ['3.6', undefined], ['6.4', undefined]]);
  assert.equal(ratingEntries(item, ['trakt']).length, 0, 'a zero rating is no rating');
  assert.deepEqual(ratingEntries({ communityRating: null, ratings: null }, ['imdb']), []);
});

test('ratingEntries with fill gaps: a missing source is stood in for by the next rating the title has', () => {
  const item = { communityRating: 6.4, ratings: { imdb: 7.5, letterboxd: 3.6, metacritic: 72 } };
  // TMDB and Trakt are missing: Letterboxd stands in for the first, then the community rating (Metacritic is chosen already).
  assert.deepEqual(ratingEntries(item, ['imdb', 'tmdb', 'metacritic', 'trakt'], true).map((x) => x.source), ['imdb', 'letterboxd', 'metacritic', 'community']);
  assert.deepEqual(ratingEntries(item, ['imdb', 'tmdb'], false).map((x) => x.source), ['imdb'], 'off: left out');
});

test('badgeEntries: in the chosen order, only what the title has, at most max', () => {
  const quality: ItemQuality = { res: '4K', hdr: 'dv', atmos: true, videoCodec: 'HEVC', audioCodec: 'TrueHD', channels: '7.1', edition: null };
  const item = { quality, contentRating: 'PG-13' };
  const text = (kinds: Parameters<typeof badgeEntries>[1], fresh = false, max = 8) => badgeEntries(item, kinds, fresh, max).map((b) => b.text);
  assert.deepEqual(text(['atmos', 'resolution', 'edition', 'channels']), ['ATMOS', '4K', '7.1'], 'no edition: left out');
  assert.deepEqual(text(['hdr', 'dolbyVision']), ['DV'], 'Dolby Vision alone when both are chosen');
  assert.deepEqual(text(['hdr']), ['HDR'], 'a Dolby Vision title counts as HDR when only HDR is chosen');
  assert.deepEqual(text(['new', 'certification']), ['PG-13'], 'NEW only for fresh titles');
  assert.deepEqual(text(['new', 'certification'], true), ['New', 'PG-13'], 'upper-cased by the style');
  assert.deepEqual(text(['resolution', 'videoCodec', 'audioCodec', 'channels'], false, 2), ['4K', 'HEVC']);
  assert.deepEqual(badgeEntries({ quality: undefined, contentRating: null }, ['resolution', 'atmos'], false), []);
});
