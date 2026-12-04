// A source stream's play session in the app (src/utils/sourceSession.ts): reports carry the stream token and follow
// the session the server names; StrictMode-safe unmounts; older servers keep the old behaviour (run: npm test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepSourceSession } from '../src/utils/sourceSession.ts';

function harness(answers) {
  const sent = [];
  const timeouts = [];
  const intervals = [];
  let i = 0;
  const deps = {
    send: async (id, report) => {
      sent.push({ id, report });
      return answers[Math.min(i++, answers.length - 1)];
    },
    read: () => ({ positionMs: 2000, durationMs: 90000, playing: true }),
    timers: {
      setInterval: (fn) => intervals[intervals.push({ fn, cleared: false }) - 1],
      clearInterval: (t) => { t.cleared = true; },
      setTimeout: (fn) => timeouts[timeouts.push({ fn, cleared: false }) - 1],
      clearTimeout: (t) => { t.cleared = true; },
    },
  };
  return {
    sent, deps,
    tick: () => { for (const t of intervals) if (!t.cleared) t.fn(); },
    flush: () => { for (const t of timeouts.splice(0)) if (!t.cleared) t.fn(); },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test('reports carry the token and switch to the session the server names', async () => {
  const h = harness([{ ok: true, sessionId: 's1' }, { ok: true, sessionId: 's2' }, { ok: true, sessionId: null }, { ok: true, sessionId: 's3' }]);
  const k = keepSourceSession('tok', 's1', h.deps);
  await settle();
  assert.deepEqual(h.sent[0], { id: 's1', report: { positionMs: 2000, durationMs: 90000, state: 'playing', sourceToken: 'tok' } });
  h.tick();
  await settle();
  assert.equal(k.sessionId(), 's2');
  h.tick();
  await settle();
  assert.equal(k.sessionId(), null, 'none held right now (stream limit)');
  h.tick();
  await settle();
  assert.equal(h.sent.at(-1).id, 's2', 'keeps reporting to the last known id meanwhile');
  assert.equal(k.sessionId(), 's3');
  k.release();
  h.flush();
  await settle();
  assert.deepEqual({ id: h.sent.at(-1).id, state: h.sent.at(-1).report.state }, { id: 's3', state: 'stopped' });
});

test('older servers: the answer names no session, reports keep going to the first one', async () => {
  const h = harness([{ ok: true }]);
  const k = keepSourceSession('tok2', 'old', h.deps);
  h.tick();
  await settle();
  assert.ok(h.sent.every((x) => x.id === 'old'));
  assert.equal(k.sessionId(), 'old');
  k.release();
});

test('no session from the server: nothing is reported', async () => {
  const h = harness([{ ok: true }]);
  const k = keepSourceSession('tok3', undefined, h.deps);
  h.tick();
  k.release();
  h.flush();
  await settle();
  assert.equal(h.sent.length, 0);
});

test('StrictMode: an immediate remount of the same stream cancels the stop', async () => {
  const h = harness([{ ok: true, sessionId: 's1' }]);
  keepSourceSession('tok4', 's1', h.deps).release();
  const again = keepSourceSession('tok4', 's1', h.deps);
  h.flush();
  await settle();
  assert.ok(h.sent.every((x) => x.report.state !== 'stopped'));
  again.release();
  h.flush();
  await settle();
  assert.equal(h.sent.at(-1).report.state, 'stopped');
});
