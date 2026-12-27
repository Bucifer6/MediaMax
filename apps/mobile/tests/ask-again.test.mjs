// What an admin page shows of something that changes by itself, like the cards that are set aside (app/admin/transcoding.tsx):
// src/admin/askAgain.ts, the same as on the web, whose test has every case of it (web/test/askAgain.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAgain, withReport } from '../src/admin/askAgain.ts';

test('an answer without a report leaves the last one on the page, and the rest of it counts', () => {
  const [old, next] = [{ ranAt: 'yesterday' }, { ranAt: 'now' }];
  const shown = withReport({ report: old, cardsAside: ['one card'] }, { report: null, cardsAside: [] });
  assert.deepEqual(shown, { report: old, cardsAside: [] });
  assert.deepEqual(withReport(shown, { report: next }), { report: next });
});

test('the page asks again and again, keeps the report of a detection, and stops when it is closed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const shown = [];
  const answers = [];
  const asks = askAgain(() => new Promise((ok, fails) => void answers.push({ ok, fails })), (answer) => void shown.push(answer), 5000);
  const heard = () => new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5000);
  assert.equal(answers.length, 2);
  answers[0].ok('the report before');
  await heard();
  asks.newest('the new report');
  answers[1].ok('the report before');
  await heard();
  assert.deepEqual(shown, ['the report before', 'the new report']);
  t.mock.timers.tick(5000);
  answers[2].fails(new Error('no network'));
  t.mock.timers.tick(5000);
  answers[3].ok('the new report, and a card that has failed since');
  await heard();
  assert.deepEqual(shown.slice(2), ['the new report, and a card that has failed since']);
  asks.stop();
  t.mock.timers.tick(60_000);
  assert.equal(answers.length, 4);
});
