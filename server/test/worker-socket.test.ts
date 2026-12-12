// Remote worker sockets: a connection that never says hello with a valid key is dropped after the hello deadline,
// whatever else it sends; a paired worker that answers pings stays.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { createWorker } = await import('../src/services/workers/registry.ts');
const { WebSocket } = await import('ws');

workerSocketTiming.pingMs = 50;
workerSocketTiming.quietMs = 400;
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/workers/connect`;
const sockets: InstanceType<typeof WebSocket>[] = [];
after(async () => {
  for (const s of sockets) s.terminate();
  await app.close();
});

async function open() {
  const ws = new WebSocket(url);
  sockets.push(ws);
  await once(ws, 'open');
  const closed = once(ws, 'close').then(() => Date.now());
  return { ws, closed };
}
const within = (p: Promise<number>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

test('a socket that keeps sending but never says hello is dropped after the hello deadline', async () => {
  const { ws, closed } = await open();
  const opened = Date.now();
  const chatter = setInterval(() => ws.readyState === 1 && ws.send('{}'), 30);
  try {
    const at = await within(closed, 3000);
    assert.ok(at, 'still open 3 s later');
    // The server's clock starts when the socket connects, a moment before 'open' reaches the test (a few ms under load).
    assert.ok(at - opened >= 300, `closed after ${at - opened} ms`);
  } finally {
    clearInterval(chatter);
  }
});

test('a paired worker that answers pings stays connected past the deadline', async () => {
  const { key } = createWorker('Socket test');
  const { ws, closed } = await open();
  const got: string[] = [];
  ws.on('message', (m: Buffer) => {
    const msg = JSON.parse(String(m));
    got.push(msg.type);
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
  });
  ws.send(JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }));
  assert.equal(await within(closed, 1500), null, 'dropped');
  assert.ok(got.includes('welcome'));
  ws.close();
});
