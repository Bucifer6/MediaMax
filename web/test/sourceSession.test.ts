// A source stream's play session on the web (utils/sourceSession.ts): heartbeats by token, StrictMode-safe unmounts,
// back/forward cache (run: npm test -w web).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepSourceSession, type SourceBeat, type SourceSessionDeps } from '../src/utils/sourceSession.ts';

function harness(answers: (string | null)[] = ['s1']) {
  const sent: { beat: SourceBeat; keepalive: boolean }[] = [];
  const timeouts: { fn: () => void; cleared: boolean }[] = [];
  const intervals: { fn: () => void; cleared: boolean }[] = [];
  const events = new EventTarget();
  let i = 0;
  const deps: SourceSessionDeps = {
    send: async (beat, keepalive) => {
      sent.push({ beat, keepalive });
      return { sessionId: answers[Math.min(i++, answers.length - 1)] };
    },
    read: () => ({ positionMs: 1000, durationMs: 60000, playing: true }),
    events,
    timers: {
      setInterval: (fn) => intervals[intervals.push({ fn, cleared: false }) - 1],
      clearInterval: (id) => { (id as { cleared: boolean }).cleared = true; },
      setTimeout: (fn) => timeouts[timeouts.push({ fn, cleared: false }) - 1],
      clearTimeout: (id) => { (id as { cleared: boolean }).cleared = true; },
    },
  };
  const flushTimeouts = () => { for (const t of timeouts.splice(0)) if (!t.cleared) t.fn(); };
  const tick = () => { for (const t of intervals) if (!t.cleared) t.fn(); };
  const pageEvent = (type: string, persisted: boolean) => events.dispatchEvent(Object.assign(new Event(type), { persisted }));
  return { sent, deps, flushTimeouts, tick, pageEvent };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test('binds at once by token and follows the session id the server names', async () => {
  const h = harness(['s1', 's2']);
  const k = keepSourceSession('tok-a', h.deps);
  await settle();
  assert.equal(h.sent[0].beat.state, 'playing');
  assert.equal(h.sent[0].beat.durationMs, 60000);
  assert.equal(k.sessionId(), 's1');
  h.tick();
  await settle();
  assert.equal(k.sessionId(), 's2', 'a re-registered session replaces the old id');
  k.release();
  h.flushTimeouts();
  await settle();
  assert.equal(h.sent.at(-1)!.beat.state, 'stopped');
  assert.equal(h.sent.at(-1)!.keepalive, true);
});

test('StrictMode: unmount + immediate remount of the same stream sends no stop', async () => {
  const h = harness();
  const first = keepSourceSession('tok-b', h.deps);
  first.release();
  const second = keepSourceSession('tok-b', h.deps);
  h.flushTimeouts();
  await settle();
  assert.ok(h.sent.every((x) => x.beat.state !== 'stopped'), 'the deferred stop was cancelled');
  assert.equal(second.sessionId(), 's1');
  second.release();
  h.flushTimeouts();
  await settle();
  assert.equal(h.sent.at(-1)!.beat.state, 'stopped');
});

test('a different stream does not cancel the previous one\'s stop', async () => {
  const h = harness();
  keepSourceSession('tok-c', h.deps).release();
  keepSourceSession('tok-d', h.deps);
  h.flushTimeouts();
  await settle();
  assert.equal(h.sent.filter((x) => x.beat.state === 'stopped').length, 1);
});

test('pagehide stops only when the page is not kept in the back/forward cache; pageshow re-binds', async () => {
  const h = harness();
  const k = keepSourceSession('tok-e', h.deps);
  await settle();
  h.pageEvent('pagehide', true);
  await settle();
  assert.ok(h.sent.every((x) => x.beat.state !== 'stopped'), 'persisted: may come back');
  const before = h.sent.length;
  h.pageEvent('pageshow', true);
  await settle();
  assert.equal(h.sent.length, before + 1);
  assert.equal(h.sent.at(-1)!.beat.state, 'playing');
  h.pageEvent('pagehide', false);
  await settle();
  assert.equal(h.sent.at(-1)!.beat.state, 'stopped');
  assert.equal(k.sessionId(), null);
  k.release();
});
