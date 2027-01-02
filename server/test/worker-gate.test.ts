// Who may knock at the server as a computer that is to help: only one on the home network that comes by itself (services/workers/fromHome.ts), and only so
// many lines at a time that haven't said yet who they are (services/workers/gate.ts). Workers that were paired by the command come from anywhere, as ever.
// Requests come from this computer; X-Forwarded-For stands for where the lines come from, or the address is given with `inject`.
import { test, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { saveNetwork } = await import('../src/services/network.ts');
const { enter, gateLimits, refusedLine } = await import('../src/services/workers/gate.ts');
const { throughSomebody, whoAsks } = await import('../src/services/workers/fromHome.ts');
const { createUser } = await import('../src/services/auth.ts');
const { createWorker, workerOnline } = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { sleep, until } = await import('./film-fake.ts');
const { goBetween, runsIn } = await import('./worker-callers.ts');

const [HOME, OTHER, PROXY, OWN] = ['192.168.1.5', '192.168.1.6', '10.0.0.1', '192.168.1.20'];

/** The network cards of this server. */
mock.method(os, 'networkInterfaces', () => ({
  lan: [
    { address: OWN, netmask: '255.255.255.0', family: 'IPv4', mac: '02:00:00:00:00:01', internal: false, cidr: `${OWN}/24` },
    { address: 'fe80::20', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '02:00:00:00:00:01', internal: false, cidr: 'fe80::20/64', scopeid: 2 },
  ],
}));

/** Null when it takes longer. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, sleep(ms).then(() => null)]);

const app = await buildApp();
app.get('/who-asks', async (req) => whoAsks(req));
app.get('/through-somebody', { websocket: true }, (socket, req) => {
  socket.on('message', (m: Buffer) => socket.send(JSON.stringify({ through: throughSomebody(req, JSON.parse(String(m)).port), caller: whoAsks(req) })));
});
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
const [CONNECT, LINK, PAIR] = ['/api/v1/workers/connect', '/api/v1/workers/link', '/api/v1/workers/pair'];

const usual = { ...gateLimits };
/** As few places for the command as for the others, so that a test needs few lines. */
const few = { commandLines: usual.lines, commandLinesPerAddress: usual.linesPerAddress };
Object.assign(gateLimits, few);

const sockets = new Set<WebSocket>();
afterEach(async () => {
  for (const s of sockets) s.terminate();
  sockets.clear();
  await until('all lines to be gone', () => app.websocketServer.clients.size === 0);
  delete process.env.MEDIAMAX_PAIR_THIS_COMPUTER;
  saveNetwork({ mode: 'direct' });
  Object.assign(gateLimits, few);
});
after(() => app.close());

/* ------------------------------- who asks ------------------------------- */

/** What the server says to a request from `remoteAddress`: who it is, or the code it is refused with. */
async function asks(remoteAddress: string, headers: Record<string, string> = {}) {
  const answer = await app.inject({ url: '/who-asks', remoteAddress, headers });
  const { error, ...caller } = answer.json();
  return answer.statusCode === 200 ? caller : `${answer.statusCode} ${error}`;
}
const believed = (...trustedProxies: string[]) => saveNetwork({ mode: 'proxy', trustedProxies });

test('a computer on the home network may ask, by any of its addresses there', async () => {
  for (const address of [HOME, '10.1.2.3', '172.16.0.9', '169.254.7.7', 'fd12::5', 'fe80::1%eth0']) assert.deepEqual(await asks(address), { address, via: null, place: 'home' }, address);
  assert.deepEqual(await asks(`::ffff:${HOME}`), { address: HOME, via: null, place: 'home' }, 'an IPv4 address in the form of an IPv6 one');
});

test('one that isn\'t at home may not, and hears which address the server saw', async () => {
  for (const address of ['100.64.1.2', 'fd7a:115c:a1e0::1', '203.0.113.7', '2001:db8::7']) {
    const answer = await app.inject({ url: '/who-asks', remoteAddress: address });
    assert.deepEqual([answer.statusCode, answer.json().error], [403, 'not_home'], address);
    assert.ok(answer.json().message.includes(address), answer.json().message);
  }
});

test('a web page may not, wherever it is open', async () => {
  for (const origin of ['http://192.168.1.20:8484', 'https://example.com', 'null']) assert.equal(await asks(HOME, { origin }), '403 web_page', origin);
  assert.equal(await asks('203.0.113.7', { origin: 'null', via: '1.1 cache' }), '403 web_page', 'asked before all else');
});

test('what a proxy has passed on counts only when it is believed, and names whom it stands for', async () => {
  const others = { 'x-real-ip': HOME, forwarded: `for=${HOME}`, via: '1.1 cache', 'cf-connecting-ip': HOME, 'true-client-ip': HOME };
  const each = Object.entries(others).map(([name, value]) => ({ [name]: value }));
  const named = { 'x-forwarded-for': HOME };
  for (const headers of [named, ...each]) assert.equal(await asks(PROXY, headers), '403 proxied', `not believed: ${Object.keys(headers)}`);

  believed(PROXY);
  const caller = { address: HOME, via: PROXY, place: 'home' };
  assert.deepEqual(await asks(PROXY, named), caller);
  assert.deepEqual(await asks(`::ffff:${PROXY}`, named), caller);
  for (const headers of each) {
    assert.equal(await asks(PROXY, headers), '403 proxied', `it doesn't say for whom: ${Object.keys(headers)}`);
    assert.deepEqual(await asks(PROXY, { ...named, ...headers }), caller, `beside it: ${Object.keys(headers)}`);
  }
  for (const nobody of ['', ' ', ',']) assert.equal(await asks(PROXY, { 'x-forwarded-for': nobody }), '403 proxied', `it names nobody: "${nobody}"`);
  assert.equal(await asks(PROXY, { 'x-forwarded-for': '203.0.113.7' }), '403 not_home');
  assert.equal(await asks(PROXY, { 'x-forwarded-for': `${HOME}, 203.0.113.7` }), '403 not_home', 'only what the believed one says counts');
  assert.equal(await asks(OTHER, named), '403 proxied', 'another computer is no believed proxy');
  assert.deepEqual(await asks(PROXY), { address: PROXY, via: null, place: 'home' }, 'one that passes nothing on comes for itself');
});

test('this computer itself may not, by none of its addresses, unless a test says so', async () => {
  const own = ['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1', OWN, `::ffff:${OWN}`, 'fe80::20%lan', 'FE80::20'];
  for (const address of own) assert.equal(await asks(address), '403 this_computer', address);
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1'; // (config's env.ts gives VIBE_PAIR_THIS_COMPUTER this name as well)
  for (const address of own) assert.equal((await asks(address)).place, 'home', address);
  assert.deepEqual(await asks('127.0.0.1'), { address: '127.0.0.1', via: null, place: 'home' });
  assert.equal(await asks('203.0.113.7'), '403 not_home', 'nobody else gets in by that');
  assert.equal(await asks('127.0.0.1', { via: '1.1 cache' }), '403 proxied');
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '0';
  assert.equal(await asks('127.0.0.1'), '403 this_computer');
});

test('this computer itself may not through a proxy that is believed either, unless a test says so', async () => {
  // (The proxy is another computer, or runs here as well.)
  believed(PROXY, '127.0.0.1');
  for (const proxy of [PROXY, '127.0.0.1']) {
    for (const address of [OWN, `::ffff:${OWN}`, 'fe80::20', '127.0.0.1', '::1']) {
      delete process.env.MEDIAMAX_PAIR_THIS_COMPUTER;
      assert.equal(await asks(proxy, { 'x-forwarded-for': address }), '403 this_computer', `${address} through ${proxy}`);
      process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
      assert.deepEqual(await asks(proxy, { 'x-forwarded-for': address }), { address: address.replace('::ffff:', ''), via: proxy, place: 'home' }, `${address} through ${proxy}, in a test`);
    }
    delete process.env.MEDIAMAX_PAIR_THIS_COMPUTER;
    assert.deepEqual(await asks(proxy, { 'x-forwarded-for': HOME }), { address: HOME, via: proxy, place: 'home' }, 'another computer may');
  }
});

test('in a container, where everybody can arrive with its own address, only loopback is this computer', async () => {
  believed(PROXY);
  runsIn.container = true;
  assert.deepEqual(await asks(OWN), { address: OWN, via: null, place: 'unknown' });
  assert.deepEqual(await asks(PROXY, { 'x-forwarded-for': OWN }), { address: OWN, via: PROXY, place: 'unknown' });
  for (const address of ['127.0.0.1', '::1']) {
    assert.equal(await asks(address), '403 this_computer', address);
    assert.equal(await asks(PROXY, { 'x-forwarded-for': address }), '403 this_computer', `${address} through a proxy`);
  }
  runsIn.container = false;
  assert.equal(await asks(OWN), '403 this_computer', 'without a container');
});

test('in a container nobody knows whether an address is the computer\'s own', async () => {
  const { place: _, ...rest } = await asks(HOME);
  runsIn.container = true;
  assert.deepEqual(await asks(HOME), { ...rest, place: 'unknown' });
  assert.equal(await asks('203.0.113.7'), '403 not_home');
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
  assert.equal((await asks(OWN)).place, 'home');
  assert.equal((await asks(HOME)).place, 'unknown');
  runsIn.container = false;
  process.env.KUBERNETES_SERVICE_HOST = '10.96.0.1';
  assert.equal((await asks(HOME)).place, 'unknown');
});

/* -------------------------------- lines -------------------------------- */

interface Refusal { status: number; retryAfter: string | undefined; error: string; message: string; inBody: number }
/** A try to open a line, and what became of it. `from`: the address that it comes from. */
async function knock(from: string | null, { at = port, path = CONNECT } = {}): Promise<{ ws: WebSocket; own: number; refused: Refusal | null }> {
  const ws = new WebSocket(`ws://127.0.0.1:${at}${path}`, { headers: from === null ? {} : { 'x-forwarded-for': from } });
  sockets.add(ws);
  ws.on('error', () => {});
  let own = 0;
  ws.on('upgrade', ({ socket }) => (own = socket.localPort!));
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, own, refused: null }));
    ws.once('close', () => reject(new Error('the line has closed')));
    ws.once('unexpected-response', (_request, answer: http.IncomingMessage) => {
      let text = '';
      answer.on('data', (d) => (text += d)).on('end', () => {
        const { error, message, retryAfter } = JSON.parse(text);
        resolve({ ws, own, refused: { status: answer.statusCode!, retryAfter: answer.headers['retry-after'], error, message, inBody: retryAfter } });
        ws.terminate();
      });
    });
  });
}
const letIn = async (from: string | null, path = CONNECT) => {
  const { ws, refused } = await knock(from, { path });
  assert.equal(refused, null, `a line from ${from} to ${path}`);
  return ws;
};
const full = async (from: string, path = CONNECT) => assert.equal((await knock(from, { path })).refused?.error, 'too_many_lines', `a line from ${from} to ${path}`);
/** `n` lines from this address that say nothing. */
const silent = (from: string, n: number, path = CONNECT) => Promise.all(Array.from({ length: n }, () => letIn(from, path)));

const hello = (key: string, more: object = {}) => JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', ...more });
async function saysHello(ws: WebSocket, more?: object): Promise<string> {
  const { worker, key } = createWorker('Garage PC');
  const welcome = new Promise((done) => ws.on('message', (m) => JSON.parse(String(m)).type === 'welcome' && done('welcome')));
  ws.send(hello(key, more));
  assert.equal(await within(welcome, 5000), 'welcome');
  return worker.id;
}

test('a go-between with a port of its own is noticed by the worker\'s, unless it is believed and names the worker', async () => {
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
  const line = async (at?: number) => {
    const { ws, own } = await knock(null, { at, path: '/through-somebody' });
    return async (said: unknown = own) => {
      ws.send(JSON.stringify({ port: said }));
      const [m] = await once(ws, 'message');
      return JSON.parse(String(m));
    };
  };
  const [straight, silentOne, naming] = [await line(), await line(await goBetween(port)), await line(await goBetween(port, HOME))];
  assert.equal((await straight()).through, false);
  assert.equal((await silentOne()).through, true);
  assert.deepEqual(await naming(), { through: false, caller: { address: HOME, via: '127.0.0.1', place: 'home' } });
  for (const odd of [null, 'x', 0, {}]) assert.equal((await straight(odd)).through, true, `no port: ${JSON.stringify(odd)}`);
  runsIn.container = true;
  assert.equal((await silentOne()).through, false, 'in a container all have another port');
});

test('a port that isn\'t said is not that of a line of which the server doesn\'t know it either', () => {
  assert.equal(throughSomebody({ headers: {}, socket: {} } as any, undefined), true);
});

test('a worker by command is let in from anywhere, and through a proxy that says nothing', async () => {
  for (const from of ['100.64.1.2', '203.0.113.7']) assert.equal(workerOnline(await saysHello(await letIn(from))), true, from);
  const { ws, own } = await knock(null, { at: await goBetween(port) });
  assert.equal(workerOnline(await saysHello(ws, { port: own })), true);
});

test('the 6th line of an address that hasn\'t said who it is has to wait, others not', async () => {
  const lines = await silent(HOME, 5);
  const { refused } = await knock(HOME);
  assert.deepEqual(refused && { ...refused, message: typeof refused.message }, { status: 429, retryAfter: '10', error: 'too_many_lines', message: 'string', inBody: 10 });
  await letIn(OTHER);

  // One says who it is: that frees its place, and once only, also when it closes later.
  await saysHello(lines[0]);
  const next = await letIn(HOME);
  await full(HOME);
  lines[0].close();
  await once(lines[0], 'close');
  await full(HOME);

  // One closes without a word.
  next.close();
  await once(next, 'close');
  await letIn(HOME);
  await full(HOME);
});

test('a wrong hello frees no place, until its line has closed', async () => {
  const lines = await silent(HOME, 5);
  lines[0].send('{"type":"goodbye"}');
  lines[0].send('no JSON');
  // (Its answer shows that the server has read all of it.)
  lines[0].ping();
  await once(lines[0], 'pong');
  await full(HOME);
  lines[0].send(hello('vw_wrong'));
  assert.equal((await once(lines[0], 'close'))[0], 4001);
  await letIn(HOME);
  await full(HOME);
});

test('a place is freed once, however often that is said, and a line that has closed already takes none', () => {
  const line = () => ({ ws: true, socket: new net.Socket() }) as any;
  const lines = Array.from({ length: 5 }, line);
  const [free] = lines.map((req) => enter(req, HOME, 'asks'));
  free();
  free();
  lines.push(line());
  enter(lines[5], HOME, 'asks');
  assert.throws(() => enter(line(), HOME, 'asks'), { statusCode: 429, code: 'too_many_lines', retryAfter: 10 });
  for (const { socket } of lines) socket.emit('close');
  const gone = line();
  gone.socket.destroy();
  for (let i = 0; i < 6; i++) enter(gone, OTHER, 'asks');
  assert.doesNotThrow(() => enter(line(), OTHER, 'asks')());
});

test('the 31st line in all has to wait', async () => {
  for (let i = 0; i < 6; i++) await silent(`192.168.2.${i}`, 5);
  await full(HOME);
  const [one] = sockets;
  one.close();
  await once(one, 'close');
  await letIn(HOME);
  await full(OTHER);
});

test('workers by command have places of their own, those at home and those from elsewhere, and computers that ask or were approved have theirs', async () => {
  await createUser({ username: 'lets-them-in', password: 'pw-123456', isAdmin: true });
  const AWAY = ['203.0.113', '100.64.1'];
  const all = async (network: string, path?: string) => {
    for (let i = 1; i <= 6; i++) await silent(`${network}.${i}`, 5, path);
  };
  const ends = async () => {
    for (const s of sockets) s.terminate();
    sockets.clear();
    await until('all lines to be gone', () => app.websocketServer.clients.size === 0);
  };
  for (const network of AWAY) {
    await all(network);
    await full('198.51.100.7');
    for (const path of [LINK, PAIR, CONNECT]) await letIn(HOME, path);
    assert.equal(workerOnline(await saysHello(await letIn(OTHER))), true, network);
    await ends();
  }
  await all('192.168.2');
  await full(HOME);
  for (const path of [LINK, PAIR]) await letIn(HOME, path);
  await letIn('203.0.113.7');
  await ends();
  for (const path of [LINK, PAIR]) {
    await all('192.168.3', path);
    for (const each of [LINK, PAIR]) await full(HOME, each);
    for (const from of [HOME, '203.0.113.7', null]) assert.equal(workerOnline(await saysHello(await letIn(from))), true, `${from} beside ${path}`);
    await ends();
  }
});

test('many workers by command behind one address all come in at once, as after a restart of the server', async () => {
  Object.assign(gateLimits, usual);
  assert.deepEqual(usual, { lines: 30, linesPerAddress: 5, commandLines: 100, commandLinesPerAddress: 50, logMs: 60_000 });
  for (const from of ['192.168.1.1', '203.0.113.7']) {
    const lines = await silent(from, 50);
    await full(from);
    for (const id of await Promise.all(lines.map((ws) => saysHello(ws)))) assert.ok(workerOnline(id));
    await letIn(from);
  }
});

test('the IPv6 addresses of one network count as one', async () => {
  for (let i = 1; i <= 5; i++) await letIn(`fd00:1:2:3::${i}`);
  await full('fd00:1:2:3:aaaa::6');
  await letIn('fd00:1:2:4::1');
});

test('what never becomes a line keeps no place', async () => {
  const request = (headers: http.OutgoingHttpHeaders) => new Promise<number>((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path: CONNECT, agent, headers: { 'x-forwarded-for': HOME, ...headers } }, (answer) => {
      answer.resume().on('end', () => resolve(answer.statusCode!));
    }).on('error', reject);
  });
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    // An upgrade that fails after it has got its place.
    for (let i = 0; i < 6; i++) assert.equal(await request({ connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '5', 'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAA==' }), 400, `upgrade ${i + 1}`);
    // Requests that ask for no line, on a connection that stays open.
    for (let i = 0; i < 6; i++) assert.equal(await request({}), 404, `request ${i + 1}`);
    await silent(HOME, 5);
    await full(HOME);
  } finally {
    agent.destroy();
  }
});

test('refusals: one line in the log a minute for each address', async (t) => {
  const { logMs } = gateLimits;
  t.after(() => void (gateLimits.logMs = logMs));
  assert.equal(logMs, 60_000);
  const lines = (address: string) => recentLogLines(2000).filter((l) => l.includes(`${address}:`)).length;
  const [one, other] = ['192.168.9.1', '192.168.9.2'];
  await silent(one, 5);
  for (let i = 0; i < 3; i++) await full(one);
  assert.equal(lines(one), 1);
  refusedLine(other, 'for another reason');
  refusedLine(other, 'and for one more');
  assert.deepEqual([lines(one), lines(other)], [1, 1]);
  gateLimits.logMs = 0; // the minute is over
  refusedLine(one, 'again');
  assert.deepEqual([lines(one), lines(other)], [2, 1]);
});

test('a line that says other things, but no hello, is cut after 10 s', async (t) => {
  assert.equal(workerSocketTiming.identifyMs, 10_000);
  t.after(() => void (workerSocketTiming.identifyMs = 10_000));
  workerSocketTiming.identifyMs = 5500; // (long enough for a question that would come at the fifth look)
  const at = performance.now();
  const [chatty, worker] = [await letIn(HOME), await letIn(HOME)];
  const heard: string[] = [];
  chatty.on('message', (m) => void heard.push(String(m)));
  const chatter = setInterval(() => chatty.readyState === WebSocket.OPEN && chatty.send('{"type":"pong"}'), 100);
  t.after(() => clearInterval(chatter));
  await saysHello(worker);
  const [code] = await within(once(chatty, 'close'), 10_000) ?? [];
  const ms = performance.now() - at;
  assert.equal(code, 1006, 'cut');
  assert.ok(ms >= 5500, `after ${ms} ms`);
  assert.deepEqual(heard, [], 'and nothing is said to it before');
  assert.equal(worker.readyState, WebSocket.OPEN, 'one that has said hello stays');
});

test('a line with a wrong key in its address has no longer than the others, also when it doesn\'t answer the server\'s goodbye', async (t) => {
  t.after(() => void (workerSocketTiming.identifyMs = 10_000));
  workerSocketTiming.identifyMs = 1000;
  // Bare connections: they read what comes, and answer nothing.
  const lines = Array.from({ length: 5 }, () => net.connect(port, '127.0.0.1'));
  try {
    const gone = lines.map((line) => once(line, 'close'));
    const refused = await Promise.all(lines.map((line) => new Promise<boolean>((resolve) => {
      let heard = Buffer.alloc(0);
      // The server closes with the code 4001.
      line.on('data', (d) => (heard = Buffer.concat([heard, d])).includes(Buffer.from([4001 >> 8, 4001 & 255])) && resolve(true)).on('error', () => {}).on('close', () => resolve(false));
      line.write(`GET ${CONNECT}?key=vw_wrong HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\nX-Forwarded-For: ${HOME}\r\n\r\n`);
    })));
    assert.deepEqual(refused, [true, true, true, true, true]);
    await full(HOME);
    assert.ok(await within(Promise.all(gone), 10_000), 'cut, and not only when the time for closing is over');
    await silent(HOME, 5);
    await full(HOME);
  } finally {
    for (const line of lines) line.destroy();
  }
});
