// A skip on a paused Chromecast that needs a new stream (src/cast/pause.ts, used by VideoPlayerScreen.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { castPause } from '../src/cast/pause.ts';

/** A receiver whose load takes until `done()`: before that, Play and Pause have nothing to act on. */
const receiver = () => {
  const said = [];
  let done;
  const client = {
    loadMedia: (r) => {
      said.push(`load ${r.startTime} ${r.autoplay ? 'playing' : 'paused'}`);
      return new Promise((resolve) => { done = resolve; });
    },
    play: async () => { said.push('play'); },
    pause: async () => { said.push('pause'); throw new Error('no media'); },
  };
  return { client, said, done: () => done() };
};
/** One load from start to end. `asking` happens while the server answers, `loading` while the receiver loads. */
const load = async (pause, keep, { room = () => null, asking, loading } = {}) => {
  const { client, said, done } = receiver();
  const into = pause.streamAsked(keep);
  asking?.();
  const loaded = into(client, { startTime: 5 }, room);
  loading?.();
  done();
  const paused = await loaded;
  return [...said, paused ? 'is paused' : 'plays'];
};
const pausedCast = () => {
  const p = castPause();
  p.said('playing');
  p.asked(true);
  p.said('paused');
  return p;
};

test('a skip leaves a paused Chromecast paused, and a playing one playing', async () => {
  const p = pausedCast();
  assert.deepEqual(await load(p, true), ['load 5 paused', 'is paused']);
  assert.deepEqual(await load(p, true), ['load 5 paused', 'is paused'], 'and the next skip');
  assert.deepEqual(await load(castPause(), true), ['load 5 playing', 'plays']);
});

test('paused or played with the TV\'s own remote counts as well; loading and buffering say nothing', async () => {
  const p = castPause();
  p.said('paused');
  p.said('buffering');
  assert.deepEqual(await load(p, true), ['load 5 paused', 'is paused']);
  p.said('playing');
  for (const state of ['loading', 'idle', 'buffering']) p.said(state);
  assert.deepEqual(await load(p, true), ['load 5 playing', 'plays']);
});

test('Play or Pause pressed before the new stream is there wins', async () => {
  const p = pausedCast();
  assert.deepEqual(await load(p, true, { asking: () => p.asked(false) }), ['load 5 playing', 'plays']);
  p.asked(true);
  assert.deepEqual(await load(p, true, { loading: () => p.asked(false) }), ['load 5 paused', 'play', 'plays']);
  assert.deepEqual(await load(p, true, { asking: () => p.asked(true) }), ['load 5 paused', 'is paused']);
  p.asked(false);
  assert.deepEqual(await load(p, true, { loading: () => p.asked(true) }), ['load 5 playing', 'pause', 'is paused'], 'a refused command is no failed load');
});

test('what the receiver says of the stream before doesn\'t undo that', async () => {
  const p = pausedCast();
  const press = () => { p.asked(false); p.said('paused'); };
  assert.deepEqual(await load(p, true, { asking: press }), ['load 5 playing', 'plays']);
  p.said('paused');
  assert.deepEqual(await load(p, true, { loading: press }), ['load 5 paused', 'play', 'plays']);
  p.said('paused');
  assert.deepEqual(await load(p, true), ['load 5 paused', 'is paused'], 'its word counts again after the load');
});

test('watching together: the TV waits while the room is paused or waits for someone', async () => {
  const p = castPause();
  let room = { state: 'paused' };
  assert.deepEqual(await load(p, true, { room: () => room }), ['load 5 paused', 'is paused']);
  assert.deepEqual(await load(p, true), ['load 5 paused', 'is paused'], 'the room was left: the TV is still paused');
  // The room's Play comes as a command too.
  const plays = () => { room = { state: 'playing', waiting: false }; p.asked(false); };
  plays();
  assert.deepEqual(await load(p, true, { room: () => room }), ['load 5 playing', 'plays']);
  assert.deepEqual(await load(p, true, { room: () => room, loading: () => { room = { state: 'playing', waiting: true }; } }), ['load 5 playing', 'pause', 'is paused']);
  assert.deepEqual(await load(p, true, { room: () => room, loading: plays }), ['load 5 paused', 'play', 'plays']);
  p.asked(true);
  assert.deepEqual(await load(p, true, { room: () => room }), ['load 5 paused', 'is paused'], 'only this TV was paused');
});

test('a cast that begins, another sound track or quality: it plays, as before', async () => {
  const p = pausedCast();
  assert.deepEqual(await load(p, false, { asking: () => p.said('paused'), room: () => ({ state: 'paused' }) }), ['load 5 playing', 'plays']);
  assert.deepEqual(await load(p, true), ['load 5 playing', 'plays'], 'so a skip after it plays too');
});

test('a load that was replaced says nothing more', async () => {
  const p = castPause();
  const { client, said, done } = receiver();
  const paused = p.streamAsked(true)(client, { startTime: 1 }, () => null);
  p.asked(true);
  const next = p.streamAsked(true);
  done();
  assert.equal(await paused, false);
  assert.deepEqual(said, ['load 1 playing']);
  p.said('playing');
  const second = receiver();
  const last = next(second.client, { startTime: 2 }, () => null);
  second.done();
  assert.equal(await last, true, 'the new one is still on its way: the receiver spoke of the one before');
});

test('wiring: only a skip keeps the pause, and every Play and Pause for the Chromecast is remembered', () => {
  const screen = readFileSync(new URL('../src/player/VideoPlayerScreen.tsx', import.meta.url), 'utf8');
  const part = (from, to) => screen.slice(screen.indexOf(from), screen.indexOf(to, screen.indexOf(from)));
  assert.match(screen, /reloadAt\.current = \(ms\) => void load\(ms, \{ keepPause: true \}\);/);
  assert.equal([...screen.matchAll(/keepPause: true/g)].length, 1);
  const cast = part('castLoadRef.current = async (', '\n  };');
  assert.match(cast, /castHold\.current\.streamAsked\(!!opts\.keepPause\)[\s\S]*await answerOf\(/, 'before the server is asked');
  assert.match(cast, /if \(stale\(\)\) return;[\s\S]*if \(paused\) report\('paused'\);/);
  assert.doesNotMatch(cast, /autoplay/);
  assert.match(part('const playAny = ', '}, ['), /castHold\.current\.asked\(false\);/);
  assert.match(part('const pauseAny = ', '}, ['), /castHold\.current\.asked\(true\);/);
  assert.match(part('// Mirror the receiver', '}, [castStatus]);'), /castHold\.current\.said\(st\);/);
  assert.equal([...screen.matchAll(/castClientRef\.current\?\.(play|pause)\(/g)].length, 2, 'both in playAny / pauseAny');
});
