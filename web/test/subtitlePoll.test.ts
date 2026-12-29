// How often a player asks for a subtitle the server is still reading, and what a skip changes (shared/src/subtitlePoll.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { pollSubtitle } from '../src/player/subtitlePoll';

/** `asked`: where the viewer was at each request. */
const watching = (t: TestContext, answer: () => boolean | Promise<boolean> = () => true) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const film = { at: 1 };
  const asked: number[] = [];
  const poll = pollSubtitle(async () => {
    asked.push(film.at);
    return answer();
  });
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise((r) => setImmediate(r)); // not one of the mocked timers: lets an answer be handled
  };
  return { film, asked, poll, pass };
};
/** Plays on until it only asks every 10 seconds, and has just asked. */
const longAfterTheStart = async (t: TestContext) => {
  const w = watching(t);
  for (const ms of [0, 2000, 3000, 4500, 6750, 10_000]) await w.pass(ms);
  assert.equal(w.asked.length, 6);
  return w;
};

test('it asks less and less often, every 10 seconds in the end, until it has it all', async (t) => {
  let more = true;
  const w = watching(t, () => more);
  for (const ms of [0, 2000, 3000, 4500, 6750, 10_000, 10_000]) await w.pass(ms);
  assert.equal(w.asked.length, 7);
  await w.pass(9999);
  assert.equal(w.asked.length, 7);
  more = false;
  await w.pass(1);
  assert.equal(w.asked.length, 8);
  await w.pass(60_000);
  assert.equal(w.asked.length, 8);
});

test('a skip is asked about at once, and the lines there are looked for often again', async (t) => {
  const w = await longAfterTheStart(t);
  w.film.at = 5400;
  w.poll.moved();
  await w.pass(500);
  assert.deepEqual(w.asked.slice(6), [5400]);
  await w.pass(2000);
  await w.pass(3000);
  assert.equal(w.asked.length, 9);
});

test('presses in a row ask once, about where they ended: the server reads from two places at most', async (t) => {
  const w = await longAfterTheStart(t);
  for (let i = 1; i <= 8; i++) {
    w.film.at = i * 600;
    w.poll.moved();
    await w.pass(300);
  }
  assert.equal(w.asked.length, 6);
  await w.pass(200);
  assert.deepEqual(w.asked.slice(6), [4800]);
});

test('a skip during a request is asked about right after its answer', async (t) => {
  let answer = (_more: boolean) => {};
  const w = watching(t, () => new Promise((r) => (answer = r)));
  await w.pass(0);
  w.film.at = 5400;
  w.poll.moved();
  await w.pass(5000);
  assert.deepEqual(w.asked, [1], 'one request at a time');
  answer(true);
  await w.pass(0);
  await w.pass(500);
  assert.deepEqual(w.asked, [1, 5400]);
});

test('a skip asks for nothing when there is no more to come, or the subtitle was turned off', async (t) => {
  const complete = watching(t, () => false);
  await complete.pass(0);
  complete.poll.moved();
  await complete.pass(60_000);
  assert.equal(complete.asked.length, 1);
  t.mock.timers.reset();
  const off = watching(t);
  await off.pass(0);
  off.poll.stop();
  off.poll.moved();
  await off.pass(60_000);
  assert.equal(off.asked.length, 1);
});
