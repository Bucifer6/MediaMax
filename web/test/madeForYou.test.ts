import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedLines, madeForYouVisible, releaseAction, releaseDay, updatedWhen } from '../src/utils/madeForYou';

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
