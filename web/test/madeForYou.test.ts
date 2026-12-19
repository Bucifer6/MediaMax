import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChartMissingResponse } from '@mediamax/shared';
import { chartCountriesInput, chartRequests, chartRowStatus, conflictStatus, isChartPlaylist, lockedLines, madeForYouVisible, releaseAction, releaseDay, requestEach, updatedWhen } from '../src/utils/madeForYou';

test('lockedLines: one explainer line per locked mix, in the spec order, unknown kinds ignored', () => {
  assert.deepEqual(lockedLines(['onRepeat', 'dailyMix']), ['music.made.locked.dailyMix', 'music.made.locked.onRepeat']);
  assert.deepEqual(lockedLines(['discoverWeekly', 'discoverWeekly']), ['music.made.locked.discoverWeekly']);
  assert.deepEqual(lockedLines(['weekly' as never]), []);
  assert.deepEqual(lockedLines(undefined), []);
});

test('madeForYouVisible: playlists, the New releases card or the explainer make it worth showing', () => {
  assert.equal(madeForYouVisible({ items: [], newReleases: null, locked: [] }), false);
  assert.equal(madeForYouVisible({ items: [] }), false);
  assert.equal(madeForYouVisible({ items: [{ id: 'p' }] }), true);
  assert.equal(madeForYouVisible({ items: [], locked: ['onRepeat'] }), true);
  assert.equal(madeForYouVisible({ items: [], newReleases: { count: 2, updatedAt: '2026-12-04T04:00:00Z' } }), true);
});

test('releaseAction: the New releases button follows the request status, as on the discography page', () => {
  assert.equal(releaseAction(null), 'request');
  assert.equal(releaseAction(undefined), 'request');
  assert.equal(releaseAction('pending'), 'requested');
  assert.equal(releaseAction('approved'), 'inLidarr');
  assert.equal(releaseAction('processing'), 'inLidarr');
  assert.equal(releaseAction('available'), 'available');
  // A declined or failed request can be made again.
  assert.equal(releaseAction('declined'), 'request');
  assert.equal(releaseAction('failed'), 'request');
});

test('updatedWhen: the weekday within the last week ("Updated Friday"), the date before that', () => {
  const fri = new Date(2026, 11, 4, 4, 0).toISOString();
  assert.equal(updatedWhen(fri, new Date(2026, 11, 4, 18, 0), 'en'), 'Friday');
  assert.equal(updatedWhen(fri, new Date(2026, 11, 9, 12, 0), 'en'), 'Friday');
  assert.equal(updatedWhen(fri, new Date(2026, 11, 9, 12, 0), 'ro'), 'vineri');
  assert.equal(updatedWhen(fri, new Date(2026, 11, 20, 12, 0), 'en'), 'Dec 4');
  assert.equal(updatedWhen(fri, new Date(2027, 1, 20, 12, 0), 'en'), 'Dec 4, 2026');
  assert.equal(updatedWhen(null, new Date(), 'en'), null);
  assert.equal(updatedWhen('nope', new Date(), 'en'), null);
});

test('releaseDay: a YYYY-MM-DD release date in the interface language, whatever the time zone', () => {
  const now = new Date(2026, 11, 4, 12);
  assert.equal(releaseDay('2026-11-27', now, 'en'), 'Nov 27');
  assert.equal(releaseDay('2025-12-31', now, 'en'), 'Dec 31, 2025');
  assert.equal(releaseDay('2026-11-27', now, 'fr'), '27 nov.');
  assert.equal(releaseDay('soon', now, 'en'), 'soon');
});

// Missing from this chart (src/components/ChartMissing.tsx) and the admin's chart countries.
type Entry = ChartMissingResponse['entries'][number];
const entry = (rank: number, releaseGroup: string | null, status: Entry['request']['status'] = 'none', canRequest = status === 'none' && !!releaseGroup, album: string | null = null): Entry => ({
  rank, title: `Song ${rank}`, artist: `Artist ${rank}`, album, coverUrl: null, itemId: null, releaseGroup, request: { status, canRequest },
});

test('isChartPlaylist: only weekly chart playlists (chart-us, chart-world) get the missing list', () => {
  assert.equal(isChartPlaylist({ type: 'playlist', generated: 'chart-us' }), true);
  assert.equal(isChartPlaylist({ type: 'playlist', generated: 'chart-world' }), true);
  assert.equal(isChartPlaylist({ type: 'playlist', generated: 'genre-rock' }), false);
  assert.equal(isChartPlaylist({ type: 'playlist', generated: null }), false);
  assert.equal(isChartPlaylist({ type: 'album', generated: 'chart-us' }), false);
});

test('chartRequests: each release group once, skipping requested, available, unrequestable and group-less songs', () => {
  const entries = [
    entry(1, 'rg-a', 'none', true, 'Album A'),
    entry(2, 'rg-b', 'requested'),
    entry(3, 'rg-c', 'available'),
    entry(4, null),
    entry(5, 'rg-a', 'none', true, 'Album A'),
    entry(6, 'rg-d', 'none', false),
    entry(7, 'rg-e'),
  ];
  assert.deepEqual(chartRequests(entries), [{ releaseGroup: 'rg-a', title: 'Album A' }, { releaseGroup: 'rg-e', title: 'Song 7' }]);
  assert.deepEqual(chartRequests(entries, { 'rg-a': 'pending' }), [{ releaseGroup: 'rg-e', title: 'Song 7' }]);
  assert.deepEqual(chartRequests(entries, { 'rg-e': 'busy' }), [{ releaseGroup: 'rg-a', title: 'Album A' }]);
  assert.deepEqual(chartRequests(entries, { 'rg-e': 'failed' }).map((r) => r.releaseGroup), ['rg-a', 'rg-e']);
});

test('chartRowStatus: the status a row shows, from this page first, else the server', () => {
  assert.equal(chartRowStatus(entry(1, 'rg-a'), {}), null);
  assert.equal(chartRowStatus(entry(1, 'rg-a', 'requested'), {}), 'pending');
  assert.equal(chartRowStatus(entry(1, 'rg-a', 'available'), {}), 'available');
  assert.equal(chartRowStatus(entry(1, 'rg-a'), { 'rg-a': 'processing' }), 'processing');
  assert.equal(chartRowStatus(entry(1, null), { 'rg-a': 'pending' }), null);
});

test('Request all: the request endpoint once per release group, rows updated as each finishes, failures reported', async () => {
  const entries = [entry(1, 'rg-a', 'none', true, 'Album A'), entry(2, 'rg-a', 'none', true, 'Album A'), entry(3, 'rg-b'), entry(4, 'rg-c', 'requested'), entry(5, 'rg-d')];
  const bodies: unknown[] = [];
  const local: Record<string, string | null> = {};
  const errors: unknown[] = [];
  const boom = new Error('quota');
  await requestEach(
    chartRequests(entries),
    async (r) => { bodies.push({ mediaType: 'album', externalId: r.releaseGroup, title: r.title }); if (r.releaseGroup === 'rg-b') throw boom; return 'pending'; },
    (rg, s) => { local[rg] = s; },
    (e) => errors.push(e),
  );
  assert.deepEqual(bodies, [
    { mediaType: 'album', externalId: 'rg-a', title: 'Album A' },
    { mediaType: 'album', externalId: 'rg-b', title: 'Song 3' },
    { mediaType: 'album', externalId: 'rg-d', title: 'Song 5' },
  ]);
  assert.deepEqual(local, { 'rg-a': 'pending', 'rg-b': null, 'rg-d': 'pending' });
  assert.deepEqual(errors, [boom]);
});

test('chartCountriesInput: comma or space separated two-letter codes, lower case, each once, at most 6', () => {
  assert.deepEqual(chartCountriesInput('us, GB ro'), { countries: ['us', 'gb', 'ro'], invalid: [], tooMany: false });
  assert.deepEqual(chartCountriesInput(' us,,us ;de '), { countries: ['us', 'de'], invalid: [], tooMany: false });
  assert.deepEqual(chartCountriesInput('usa, g1, fr'), { countries: ['fr'], invalid: ['usa', 'g1'], tooMany: false });
  assert.deepEqual(chartCountriesInput('us gb ro de fr it es'), { countries: ['us', 'gb', 'ro', 'de', 'fr', 'it', 'es'], invalid: [], tooMany: true });
  assert.deepEqual(chartCountriesInput(''), { countries: [], invalid: [], tooMany: false });
});

test('conflictStatus: a 409 duplicate is shown as requested, or available when the album is in the library', () => {
  const conflict = (m: string) => Object.assign(new Error(m), { status: 409 });
  assert.equal(conflictStatus(conflict('Someone has already requested this')), 'pending');
  assert.equal(conflictStatus(conflict('That title is already in the library')), 'available');
  assert.equal(conflictStatus(Object.assign(new Error('quota'), { status: 429 })), null);
  assert.equal(conflictStatus(new Error('offline')), null);
  assert.equal(conflictStatus(null), null);
});

test('requestEach: a 409 (already requested, or in the library) settles the row without an error', async () => {
  const sent: string[] = [];
  const seen: string[] = [];
  const errors: unknown[] = [];
  const conflict = (m: string) => Object.assign(new Error(m), { status: 409 });
  await requestEach(
    [{ releaseGroup: 'rg-a', title: 'A' }, { releaseGroup: 'rg-b', title: 'B' }, { releaseGroup: 'rg-c', title: 'C' }],
    async (r) => {
      sent.push(r.releaseGroup);
      if (r.releaseGroup === 'rg-a') throw conflict('Someone has already requested this');
      if (r.releaseGroup === 'rg-b') throw conflict('That title is already in the library');
      return 'approved';
    },
    (rg, s) => seen.push(`${rg}:${s}`),
    (e) => errors.push(e),
  );
  assert.deepEqual(sent, ['rg-a', 'rg-b', 'rg-c']);
  assert.deepEqual(seen, ['rg-a:busy', 'rg-a:pending', 'rg-b:busy', 'rg-b:available', 'rg-c:busy', 'rg-c:approved']);
  assert.deepEqual(errors, []);
});
