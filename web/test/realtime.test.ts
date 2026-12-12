// The live-updates socket belongs to one sign-in (run: npm test -w web).
// Regression: accepting an invite or a set-password link while signed in kept the earlier account's socket, so the
// new account got the old one's events (progress, notifications, remote-control requests) until a reload.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
const sockets: FakeSocket[] = [];
const tickets: (string | null)[] = [];

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    sockets.push(this);
  }
  send() {}
  close() {
    this.readyState = FakeSocket.CLOSED;
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
}

Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  window: { dispatchEvent: () => true, setInterval: () => 1, clearInterval: () => undefined, setTimeout: () => 1, clearTimeout: () => undefined },
  location: { protocol: 'http:', host: 'vibe.test' },
  WebSocket: FakeSocket,
  CustomEvent: class extends Event {},
});
// POST /auth/ws-ticket answers a ticket naming the session it was asked with.
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  const auth = (init.headers as Record<string, string>).Authorization ?? null;
  const token = auth ? auth.replace('Bearer ', '') : null;
  tickets.push(token);
  return new Response(JSON.stringify({ ticket: `t-${token}` }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const { setToken } = await import('../src/api/client.ts');
const { realtime } = await import('../src/api/ws.ts');

const ticketOf = (s: FakeSocket) => new URL(s.url).searchParams.get('ticket');

test('a new sign-in replaces the socket opened for the previous one', async () => {
  setToken('A');
  await realtime.connect();
  assert.equal(sockets.length, 1);
  sockets[0].open();
  assert.equal(ticketOf(sockets[0]), 't-A');

  setToken('B'); // e.g. an invite accepted while signed in as A
  await realtime.connect();
  assert.equal(sockets[0].readyState, FakeSocket.CLOSED, "A's socket is closed");
  assert.equal(sockets.length, 2);
  assert.equal(ticketOf(sockets[1]), 't-B');
  sockets[1].open();
  realtime.disconnect();
});

test('the same sign-in keeps its open socket', async () => {
  sockets.length = 0;
  setToken('C');
  await realtime.connect();
  sockets[0].open();
  await realtime.connect();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].readyState, FakeSocket.OPEN);
  realtime.disconnect();
});

test('a sign-in made while the previous one was still asking for its ticket gets its own socket', async () => {
  sockets.length = 0;
  setToken('D');
  const first = realtime.connect();
  setToken('E');
  const second = realtime.connect();
  await Promise.all([first, second]);
  assert.deepEqual(sockets.map(ticketOf), ['t-E']);
  realtime.disconnect();
});
