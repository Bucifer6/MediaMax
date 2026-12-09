import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qualityChips, ratingEntries } from '../src/components/PosterBadges';

test('ratingEntries: the chosen sources in order, at most three, missing ones left out', () => {
  const item = { communityRating: 6.44, ratings: { imdb: 7.46, rottenTomatoes: 31, metacritic: 72, letterboxd: 3.62, trakt: 0 } };
  const e = ratingEntries(item, ['rottenTomatoes', 'tmdb', 'imdb', 'metacritic', 'letterboxd']);
  assert.deepEqual(e.map((x) => [x.source, x.text, x.tone]), [['rottenTomatoes', '31%', 'bad'], ['imdb', '7.5', undefined]]);
  assert.equal(e[1].label, 'IMDb 7.5/10');
  assert.deepEqual(ratingEntries(item, ['metacritic', 'letterboxd', 'community']).map((x) => [x.text, x.tone]), [['72', 'good'], ['3.6', undefined], ['6.4', undefined]]);
  assert.equal(ratingEntries(item, ['trakt']).length, 0, 'a zero rating is no rating');
  assert.deepEqual(ratingEntries({ communityRating: null, ratings: null }, ['imdb']), []);
});

test('qualityChips: resolution, HDR or Dolby Vision, Atmos', () => {
  assert.deepEqual(qualityChips({ res: '4K', hdr: 'dv', atmos: true }).map((c) => c.text), ['4K', 'DV', 'ATMOS']);
  assert.deepEqual(qualityChips({ res: '1080p', hdr: null, atmos: false }).map((c) => c.text), ['1080p']);
  assert.deepEqual(qualityChips(undefined), []);
});
