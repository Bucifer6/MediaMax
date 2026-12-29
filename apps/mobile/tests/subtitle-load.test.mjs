// Loading a server subtitle while the server is still reading the film (src/player/subtitleLoad.ts; run: npm test in apps/mobile).
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSubtitle } from '../src/player/subtitleLoad.ts';

const realFetch = globalThis.fetch;
let asked; // the addresses asked for, in order
let reply; // what the server answers next
let film; // where the viewer is (ms)
let texts;
let errors;
let load;

/** Lets the replies that are already there be handled (setImmediate isn't one of the mocked timers). */
const settle = () => new Promise((r) => setImmediate(r));
const pass = async (ms) => {
  mock.timers.tick(ms);
  await settle();
};
const start = async (url = 'http://tv/7.vtt?token=t') => {
  load = loadSubtitle({ url, headers: { 'X-Test': '1' }, positionMs: () => film, onText: (t) => texts.push(t), onError: () => errors++ });
  await settle();
};
const at = (address) => new URL(address).searchParams.get('at');
const vtt = (complete, status = 200) => new Response('WEBVTT\n', { status, headers: { 'X-Subtitle-Complete': complete ? '1' : '0' } });

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  asked = [];
  texts = [];
  errors = 0;
  film = 0;
  reply = () => vtt(false);
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return reply();
  };
});
afterEach(() => {
  load?.stop();
  load = undefined;
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

test('asks again while the server is still reading, less and less often, until it has it all', async () => {
  await start();
  assert.equal(asked[0], 'http://tv/7.vtt?token=t&partial=1');
  await pass(1999);
  assert.equal(asked.length, 1);
  await pass(1);
  assert.equal(asked.length, 2);
  await pass(2999);
  assert.equal(asked.length, 2, 'the second wait is longer');
  reply = () => vtt(true);
  await pass(1);
  assert.equal(asked.length, 3);
  await pass(60_000);
  assert.equal(asked.length, 3, 'complete: nothing more to ask for');
  assert.equal(texts.length, 3);
  assert.equal(errors, 0);
});

test('an error reply is reported, never shown as a subtitle', async () => {
  reply = () => vtt(false, 500);
  await start();
  await pass(60_000);
  assert.deepEqual([asked.length, texts.length, errors], [1, 0, 1]);
});

test('says where the viewer is, each time', async () => {
  film = 3_600_000.4; // resumed at an hour, or turned on there
  await start('http://tv/7.vtt');
  assert.equal(asked[0], 'http://tv/7.vtt?partial=1&at=3600000');
  film = 3_602_000;
  await pass(2000);
  assert.equal(at(asked[1]), '3602000');
});

test('names no place when there is none yet', async () => {
  for (const nowhere of [undefined, 0, -5000, NaN]) {
    film = nowhere;
    await start();
    load.stop();
  }
  assert.deepEqual(asked.map(at), [null, null, null, null]);
});

/** Plays on until the app only asks every 10 seconds, and has just asked. */
const longAfterTheStart = async () => {
  film = 1000;
  await start();
  for (const wait of [2000, 3000, 4500, 6750, 10_000]) await pass(wait);
  assert.equal(asked.length, 6);
};

test('a skip is asked about at once, not at the next turn, and the lines there are then looked for often again', async () => {
  await longAfterTheStart();
  film = 5_400_000;
  load.moved();
  await pass(500);
  assert.equal(asked.length, 7);
  assert.equal(at(asked[6]), '5400000');
  await pass(2000);
  assert.equal(asked.length, 8);
});

test('several presses in a row ask once, about where they ended', async () => {
  await longAfterTheStart();
  for (let i = 1; i <= 8; i++) {
    film = i * 600_000;
    load.moved();
    await pass(300);
  }
  assert.equal(asked.length, 6, 'nothing while the presses go on');
  await pass(200);
  assert.equal(asked.length, 7);
  assert.equal(at(asked[6]), '4800000');
});

test('a skip while the server is answering is asked about right after that answer', async () => {
  let answer;
  reply = () => new Promise((r) => (answer = r));
  film = 1000;
  await start();
  film = 5_400_000;
  load.moved();
  await pass(5000);
  assert.equal(asked.length, 1, 'one request at a time');
  answer(vtt(false));
  await settle();
  await pass(500);
  assert.equal(asked.length, 2);
  assert.equal(at(asked[1]), '5400000');
});

test('a skip asks for nothing once the subtitle is complete, has failed or was turned off', async () => {
  reply = () => vtt(true);
  await start();
  load.moved();
  await pass(60_000);
  assert.equal(asked.length, 1);
  reply = () => vtt(false, 500);
  await start();
  load.moved();
  await pass(60_000);
  assert.equal(asked.length, 2);
  reply = () => vtt(false);
  await start();
  load.stop();
  load.moved();
  await pass(60_000);
  assert.equal(asked.length, 3);
});
