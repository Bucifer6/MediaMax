// What an admin page shows of something that changes by itself, like the cards that are set aside (src/admin/askAgain.ts, used by
// HardwareDetect.tsx). The app does the same: apps/mobile/tests/ask-again.test.mjs.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { askAgain, withReport } from '../src/admin/askAgain.ts';

/** A page that asks every 5 s. `shown`: all that it has shown; `answers`: how each of its questions can be answered. */
function page(t: TestContext, failing?: (times: number, error: unknown) => void) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const shown: string[] = [];
  const answers: { ok: (answer: string) => void; fails: (e: Error) => void }[] = [];
  const asks = askAgain(() => new Promise<string>((ok, fails) => void answers.push({ ok, fails })), (answer) => void shown.push(answer), 5000, failing);
  /** Until what has been answered has been heard. */
  const heard = () => new Promise((resolve) => setImmediate(resolve));
  return { asks, shown, answers, heard, wait: (ms: number) => t.mock.timers.tick(ms) };
}

test('it asks at once and then again and again, and shows every answer', async (t) => {
  const { answers, shown, heard, wait } = page(t);
  assert.equal(answers.length, 1);
  answers[0].ok('one card is set aside');
  await heard();
  wait(4999);
  assert.equal(answers.length, 1);
  wait(1);
  assert.equal(answers.length, 2);
  answers[1].ok('none is');
  await heard();
  wait(10_000);
  assert.equal(answers.length, 4);
  assert.deepEqual(shown, ['one card is set aside', 'none is']);
});

test('what was asked for before a detection had ended doesn\'t replace its report, and what is asked for after it does', async (t) => {
  const { asks, answers, shown, heard, wait } = page(t);
  wait(5000);
  answers[0].ok('the report before');
  await heard();
  asks.newest('the new report');
  // (The server had answered this one before the detection had ended.)
  answers[1].ok('the report before');
  await heard();
  assert.deepEqual(shown, ['the report before', 'the new report']);
  wait(5000);
  answers[2].ok('the new report, and a card that has failed since');
  await heard();
  assert.deepEqual(shown.slice(2), ['the new report, and a card that has failed since']);
});

test('an answer that comes late doesn\'t replace that to a later question', async (t) => {
  const { answers, shown, heard, wait } = page(t);
  wait(5000);
  answers[1].ok('second');
  await heard();
  answers[0].ok('first');
  await heard();
  assert.deepEqual(shown, ['second']);
});

test('a question that fails changes nothing, and it goes on asking', async (t) => {
  const { answers, shown, heard, wait } = page(t);
  answers[0].ok('one card is set aside');
  await heard();
  wait(5000);
  answers[1].fails(new Error('the server starts again'));
  await heard();
  assert.deepEqual(shown, ['one card is set aside']);
  wait(5000);
  answers[2].ok('none is');
  await heard();
  assert.deepEqual(shown, ['one card is set aside', 'none is']);
});

test('a page can hear how many questions have failed since the last answer; one that is older than what is shown doesn\'t count', async (t) => {
  const heardOf: string[] = [];
  const { asks, answers, shown, heard, wait } = page(t, (times, error) => void heardOf.push(`${times}: ${(error as Error).message}`));
  const fails = async (question: number, why: string) => {
    answers[question].fails(new Error(why));
    await heard();
  };
  await fails(0, 'no network');
  wait(5000);
  await fails(1, 'no answer');
  assert.deepEqual(heardOf.splice(0), ['1: no network', '2: no answer']);
  // Three more are on their way when the second of them is answered.
  wait(15_000);
  answers[3].ok('one card is set aside');
  await heard();
  await fails(2, 'too late to say anything');
  assert.deepEqual(heardOf, []);
  await fails(4, 'no answer');
  assert.deepEqual(heardOf.splice(0), ['1: no answer'], 'it counts from the answer on');
  // What the server has said in another way is an answer too.
  wait(5000);
  asks.newest('none is');
  await fails(5, 'no answer');
  wait(5000);
  await fails(6, 'no answer');
  assert.deepEqual(heardOf.splice(0), ['1: no answer']);
  assert.deepEqual(shown, ['one card is set aside', 'none is']);
  wait(5000);
  asks.stop();
  await fails(7, 'the page is closed');
  assert.deepEqual(heardOf, []);
});

test('an answer without a report leaves the last one where it is, and the rest of it counts; the next report is shown again', () => {
  interface Detected { report: { ranAt: string } | null; cardsAside?: string[] }
  const [old, next] = [{ ranAt: 'yesterday' }, { ranAt: 'now' }];
  const answers: Detected[] = [
    { report: null, cardsAside: [] }, { report: old, cardsAside: ['one card'] }, { report: null, cardsAside: ['another card'] }, { report: null }, { report: next, cardsAside: [] },
  ];
  const shown: Detected[] = [{ report: null }];
  for (const answer of answers) shown.push(withReport(shown.at(-1)!, answer));
  assert.deepEqual(shown.slice(1), [
    { report: null, cardsAside: [] }, { report: old, cardsAside: ['one card'] }, { report: old, cardsAside: ['another card'] }, { report: old }, { report: next, cardsAside: [] },
  ]);
});

test('it can be asked in between, and with the page everything ends', async (t) => {
  const { asks, answers, shown, heard, wait } = page(t);
  asks.again();
  assert.equal(answers.length, 2);
  asks.stop();
  wait(60_000);
  assert.equal(answers.length, 2);
  // What is still on its way, and a detection that ends later.
  answers[1].ok('too late');
  asks.newest('too late as well');
  await heard();
  assert.deepEqual(shown, []);
});
