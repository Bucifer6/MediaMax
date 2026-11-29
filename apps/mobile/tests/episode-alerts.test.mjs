import { test } from 'node:test';
import assert from 'node:assert/strict';
import { episodeAlertPlan } from '../src/player/episodeAlertPlan.ts';

const show = { id: 's1', title: 'The Show' };
const day = (d) => { const x = new Date(2026, 0, d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

test('only followed upcoming episodes, at 18:00 on air day, future only, de-duplicated and sorted', () => {
  const now = new Date(2026, 0, 2, 12, 0).getTime();
  const entries = [
    { kind: 'upcoming', date: day(5), show, seasonNumber: 2, episodeNumber: 4, title: 'Four', following: true },
    { kind: 'upcoming', date: day(3), show, seasonNumber: 2, episodeNumber: 3, title: null, following: true },
    { kind: 'upcoming', date: day(3), show, seasonNumber: 2, episodeNumber: 3, title: null, following: true },
    { kind: 'upcoming', date: day(4), show: { id: 's2', title: 'Other' }, seasonNumber: 1, episodeNumber: 1, following: false },
    { kind: 'added', date: day(6), show, seasonNumber: 1, episodeNumber: 1, following: true },
    { kind: 'upcoming', date: day(1), show, seasonNumber: 2, episodeNumber: 2, following: true },
  ];
  const plan = episodeAlertPlan(entries, now);
  assert.deepEqual(plan.map((a) => a.body), ['S2E3 airs today', 'S2E4 · Four airs today']);
  assert.equal(new Date(plan[0].at).getHours(), 18);
  assert.equal(plan[0].itemId, 's1');
});
