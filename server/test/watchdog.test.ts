import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { inflightSummary, startWatchdog, trackRequests } from '../src/util/watchdog.js';
import { readId3Extras } from '../src/services/music/tags.js';
import { db } from '../src/db.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The watchdog starts once per process: every stall test reads the same log file.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-watchdog-'));
const file = path.join(dir, 'vibe.log');
const logText = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('requests in progress are listed (path only, no query) and forgotten when they finish', async () => {
  const app = Fastify();
  trackRequests(app);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  app.get('/slow', async () => {
    await held;
    return { ok: true };
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  const pending = fetch(`http://127.0.0.1:${port}/slow?token=secret`);
  await sleep(100);
  const during = inflightSummary();
  assert.match(during, /^GET \/slow \(\d+\.\d s\)$/);
  assert.doesNotMatch(during, /secret/);
  release();
  assert.equal((await pending).status, 200);
  await sleep(50);
  assert.equal(inflightSummary(), 'none');
  await app.close();
});

test('an open WebSocket is not a request in progress (it stays open for hours and buried the real one)', async () => {
  const app = Fastify();
  await app.register((await import('@fastify/websocket')).default);
  trackRequests(app);
  app.get('/ws', { websocket: true }, (socket) => {
    socket.on('message', (m: Buffer) => socket.send(m.toString()));
  });
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  app.get('/slow', async () => {
    await held;
    return { ok: true };
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=secret`);
  try {
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    const echo = new Promise((r) => (ws.onmessage = (e) => r(e.data)));
    ws.send('hi');
    assert.equal(await echo, 'hi', 'the socket works');
    assert.equal(inflightSummary(), 'none');
    const pending = fetch(`http://127.0.0.1:${port}/slow`);
    await sleep(100);
    assert.match(inflightSummary(), /^GET \/slow \(\d+\.\d s\)$/, 'ordinary requests are still listed');
    release();
    await pending;
  } finally {
    release();
    ws.close();
    await app.close();
  }
});

test('a blocked main thread is reported in the log file by the watchdog thread while it is still blocked', async () => {
  startWatchdog(dir, 600);
  await sleep(1200); // worker up, first heartbeats sent
  // Block the event loop (a named function, so the captured stack can be checked).
  function blockMainThreadForTest(ms: number) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      /* busy */
    }
  }
  blockMainThreadForTest(4000);
  // The report is written during the stall, not after it: check before yielding to the event loop again.
  const text = logText();
  assert.match(text, /watchdog: Main thread stack: blockMainThreadForTest \(watchdog\.test\.ts:\d+\)/, text);
  assert.match(text, /watchdog: The server has not responded for \d+ s \(main thread blocked\)\. Last known memory: heap \d+ MB of \d+ MB, process \d+ MB\. Requests in progress: none/);
  assert.doesNotMatch(text, /Database query running/, 'no query was running');
});

test('a database query that holds the main thread is named in the log while it runs', async () => {
  await sleep(1500); // the previous stall is over
  // Runs for seconds inside SQLite (native code): the stack can't be read, the query can.
  db.get('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 60000000) SELECT count(*) n FROM c');
  assert.match(logText(), /Database query running: WITH RECURSIVE c\(x\) AS \(SELECT 1 UNION ALL SELECT x \+ 1 FROM c WHERE x < 60000000\) SELECT count\(\*\) n FROM c/, logText());
});

test('readId3Extras is asynchronous and never throws on a missing file', async () => {
  const r = readId3Extras(path.join(os.tmpdir(), 'kinora-no-such-file.mp3'));
  assert.ok(r instanceof Promise, 'a synchronous read on a network share would block the whole server');
  assert.deepEqual(await r, {});
});
