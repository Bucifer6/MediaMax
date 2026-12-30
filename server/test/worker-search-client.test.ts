// A computer that is to help looks for its server (worker/search.ts), and takes the address that somebody types. The home network exists only here: which cards
// this computer has, who hears a question, which addresses a name has, and which server stands behind an address. (The other side: worker-search.test.ts.)
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';

const { AddressError, homeCards, homeLookup, searchServers, searchTiming, serverAt } = await import('../src/worker/search.ts');
const { answerBytes, readQuestion, SEARCH_PORT } = await import('../src/services/workers/searchFormat.ts');
const { certificateFor } = await import('./certificate.ts');
type Search = ReturnType<typeof searchServers>;
type SearchOptions = Parameters<typeof searchServers>[0];

/* ------------------------------- the home network ------------------------------ */

const card = (address: string, netmask = '255.255.255.0', more: Partial<os.NetworkInterfaceInfo> = {}) =>
  ({ address, netmask, family: 'IPv4', mac: '02:00:00:00:00:01', internal: false, cidr: null, ...more }) as os.NetworkInterfaceInfo;
/** This computer, with cable and Wi-Fi. */
const [CABLE, WIFI] = ['192.168.1.5', '10.0.0.5'];

interface Heard { from: string; to: string; port: number; question: NonNullable<ReturnType<typeof readQuestion>>; bytes: number }
interface Answers { id: string; address: string; port?: number; name?: string; version?: string; /** The port that the answer comes from. */ from?: number }
let home: {
  /** Who answers a question that has gone to this broadcast address. */
  answers: Record<string, Answers[]>;
  /** Addresses of cards that can't be used, or can't send. */
  broken: { bind?: string; send?: string };
  /** By address and port: the port here of the server that stands there. */
  web: Record<string, number>;
  names: Record<string, string[]>;
  /** How long a name takes to be looked up. Infinity: nobody answers. */
  lookupMs: number;
  /** The names that were looked up. */
  lookedUp: string[];
  heard: Heard[];
  /** The addresses that a connection was tried to. */
  dialled: string[];
  /** The searches' sockets that aren't closed yet. */
  open: number;
};

beforeEach((t) => {
  const { mock } = t as TestContext;
  home = { answers: {}, broken: {}, web: {}, names: {}, lookupMs: 0, lookedUp: [], heard: [], dialled: [], open: 0 };
  mock.method(os, 'networkInterfaces', () => ({ cable: [card(CABLE)], wifi: [card(WIFI)], lo: [card('127.0.0.1', '255.0.0.0', { internal: true })] }));
  const { lookup } = dns;
  mock.method(dns, 'lookup', (name: string, o: dns.LookupOptions, found: (e: Error | null, all?: dns.LookupAddress[]) => void) => {
    if (net.isIP(name)) return Reflect.apply(lookup, dns, [name, o, found]); // (Whoever listens or sends asks so as well.)
    assert.equal(o.all, true);
    const addresses = home.names[name]?.map((address) => ({ address, family: net.isIP(address) }));
    home.lookedUp.push(name);
    const answer = () => (addresses ? found(null, addresses) : found(Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: 'ENOTFOUND', syscall: 'getaddrinfo' })));
    if (!home.lookupMs) process.nextTick(answer);
    else if (home.lookupMs < Infinity) setTimeout(answer, home.lookupMs);
  });
  // Connections go to the server that stands for the address here. Where none does, nobody listens.
  const { connect } = net.Socket.prototype;
  mock.method(net.Socket.prototype, 'connect', function (this: net.Socket, ...a: unknown[]) {
    const [o, done] = (Array.isArray(a[0]) ? a[0] : a) as [net.TcpNetConnectOpts, (() => void) | null];
    const dial = (address: string) => {
      home.dialled.push(`${address}:${o.port}`);
      Object.defineProperty(this, 'remoteAddress', { configurable: true, value: address });
      Reflect.apply(connect, this, [{ ...o, host: '127.0.0.1', port: home.web[`${address}:${o.port}`] ?? nobody, lookup: undefined }, ...(done ? [done] : [])]);
    };
    if (net.isIP(o.host!)) dial(o.host!);
    else o.lookup!(o.host!, { all: true }, (e, all) => (e ? this.destroy(e) : dial((all as dns.LookupAddress[])[0].address)));
    return this;
  });
});

/** The same for datagrams. (Without it they are real ones.) */
function broadcasts(t: TestContext) {
  const from = new WeakMap<dgram.Socket, string>();
  t.mock.method(dgram.Socket.prototype, 'bind', function (this: dgram.Socket, port: number, address: string, bound: () => void) {
    assert.equal(port, 0, 'with a port of its own Windows asks the person');
    from.set(this, address);
    home.open++;
    process.nextTick(() => (home.broken.bind === address ? this.emit('error', Object.assign(new Error(`bind EADDRNOTAVAIL ${address}`), { code: 'EADDRNOTAVAIL' })) : bound()));
    return this;
  });
  const mayBroadcast = new WeakSet<dgram.Socket>();
  t.mock.method(dgram.Socket.prototype, 'setBroadcast', function (this: dgram.Socket, on: boolean) {
    if (on) mayBroadcast.add(this);
  });
  t.mock.method(dgram.Socket.prototype, 'close', function (this: dgram.Socket) {
    home.open--;
  });
  t.mock.method(dgram.Socket.prototype, 'send', function (this: dgram.Socket, b: Buffer, port: number, to: string, sent: (e: Error | null) => void) {
    const address = from.get(this)!;
    if (home.broken.send === address || !mayBroadcast.has(this)) return void process.nextTick(sent, new Error('send EACCES'));
    home.heard.push({ from: address, to, port, question: readQuestion(b)!, bytes: b.length });
    process.nextTick(sent, null);
    for (const { address, from = port, id, name = 'Vibe at home', version = '1.0.69', port: web = 8484 } of home.answers[to] ?? []) {
      process.nextTick(() => this.emit('message', answerBytes({ id, name, version, port: web })!, { address, port: from, family: 'IPv4', size: 200 }));
    }
  });
}

/** What the server says of itself, or whatever else stands there. `web`: the port of one that answers so. */
async function web(t: TestContext, says: http.RequestListener | object, secure?: { key: string; cert: string }): Promise<number> {
  const listener: http.RequestListener = typeof says === 'function' ? says as http.RequestListener : (req, res) => {
    assert.equal(req.url, '/api/v1/system/info');
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ name: 'Vibe at home', version: '1.0.69', setupRequired: false, ...says }));
  };
  const server = (secure ? https.createServer(secure, listener) : http.createServer(listener)).on('tlsClientError', () => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}
/** A port at which nobody listens. */
const nobody = await new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => resolve(port));
  });
});

const searches = (t: TestContext, o: SearchOptions): Search => {
  const search = searchServers(o);
  t.after(() => search.stop());
  return search;
};
const states = (s: Search) => s.found().map(({ url, state }) => [url, state]);
/** Also while the clock of the test stands still. */
async function until(what: string, ok: () => boolean) {
  for (const begun = Date.now(); !ok(); await new Promise((r) => setImmediate(r))) if (Date.now() - begun > 10_000) assert.fail(`Waited 10 s: ${what}`);
}
const aMoment = async () => {
  for (let n = 0; n < 3; n++) await new Promise((r) => setImmediate(r));
};

/* ----------------------------------- cards ----------------------------------- */

test('the cards that a question goes out by: IPv4, at home, with a broadcast address, 16 at most', () => {
  assert.deepEqual(homeCards(), [{ address: CABLE, broadcast: '192.168.1.255' }, { address: WIFI, broadcast: '10.0.0.255' }]);
  assert.deepEqual(homeCards({
    wide: [card('172.16.21.4', '255.255.240.0'), card('fd12::5', 'ffff:ffff:ffff:ffff::', { family: 'IPv6' } as object)],
    alone: [card('192.168.7.1', '255.255.255.255')], pair: [card('192.168.8.1', '255.255.255.254')], four: [card('192.168.9.1', '255.255.255.252')],
    tailscale: [card('100.64.1.2', '255.192.0.0')], outside: [card('203.0.113.7')], lo: [card('10.1.1.1', '255.0.0.0', { internal: true })],
    noNetwork: [card('169.254.7.7', '255.255.0.0')], gone: undefined,
  }), [{ address: '172.16.21.4', broadcast: '172.16.31.255' }, { address: '192.168.9.1', broadcast: '192.168.9.3' }, { address: '169.254.7.7', broadcast: '169.254.255.255' }]);
  assert.deepEqual(homeCards({}), []);
  const many = homeCards(Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`vEthernet ${n}`, [card(`10.0.${n}.1`)]])));
  assert.deepEqual([many.length, many[15].address], [16, '10.0.15.1']);
});

test('one question for each IPv4 card, by that card, to its own broadcast address', async (t) => {
  broadcasts(t);
  searches(t, { how: 'page', name: 'Garage PC' });
  await aMoment();
  assert.deepEqual(home.heard.map(({ from, to, port, bytes }) => [from, to, port, bytes]), [[CABLE, '192.168.1.255', SEARCH_PORT, 512], [WIFI, '10.0.0.255', SEARCH_PORT, 512]]);
  const [first, second] = home.heard.map(({ question }) => question);
  assert.deepEqual(first, { v: 1, asker: first.asker, name: 'Garage PC' });
  assert.ok(first.asker);
  assert.deepEqual(second, first, 'by both cards it is one computer');
});

test('a card that can\'t be used, or can\'t send, fails alone, and is tried again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  broadcasts(t);
  home.answers['10.0.0.255'] = [{ id: 'home', address: '10.0.0.20' }];
  for (const broken of ['bind', 'send'] as const) {
    home.broken = { [broken]: CABLE };
    home.heard = [];
    const search = searchServers({ how: 'page' });
    await aMoment();
    assert.deepEqual([home.heard.map((h) => h.from), search.found().map((s) => s.address)], [[WIFI], ['10.0.0.20']], broken);
    home.broken = {};
    t.mock.timers.tick(1000);
    await aMoment();
    assert.deepEqual(home.heard.map((h) => h.from), [WIFI, CABLE, WIFI], broken);
    search.stop();
  }
});

test('without a card nothing is asked, until there is one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  broadcasts(t);
  const cards: ReturnType<typeof homeCards> = [];
  searches(t, { how: 'page', cards: () => cards });
  await aMoment();
  assert.equal(home.heard.length, 0);
  cards.push({ address: CABLE, broadcast: '192.168.1.255' });
  t.mock.timers.tick(1000);
  await aMoment();
  assert.equal(home.heard.length, 1);
});

/* ----------------------------------- when ----------------------------------- */

/** The seconds at which a question goes out, up to this one. */
async function secondsOf(t: TestContext, o: SearchOptions, upTo: number): Promise<number[]> {
  const at: number[] = [];
  for (let second = 0; second <= upTo; second++) {
    if (second) t.mock.timers.tick(1000);
    else searches(t, { cards: () => [{ address: CABLE, broadcast: '192.168.1.255' }], ...o });
    await aMoment();
    at.push(...home.heard.splice(0).map(() => second));
  }
  return at;
}

test('at once, after 1 s, then every 3 s; each socket is closed after 4 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  broadcasts(t);
  assert.deepEqual(await secondsOf(t, { how: 'page' }, 13), [0, 1, 4, 7, 10, 13]);
  t.mock.timers.tick(999);
  assert.equal(home.open, 2, 'those of 10 s and of 13 s');
  t.mock.timers.tick(1);
  assert.equal(home.open, 1);
});

test('with the page closed once a minute, and nothing is looked up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  broadcasts(t);
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20' }];
  const told = t.mock.fn();
  assert.deepEqual(await secondsOf(t, { how: 'quiet', name: 'Garage PC', onChange: told }, 130), [0, 60, 120]);
  assert.deepEqual([home.dialled, told.mock.callCount()], [[], 0]);
});

test('a paired one asks for its server only, without the name of the computer; after a minute every 30 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  broadcasts(t);
  home.web['192.168.1.20:8484'] = await web(t, { id: 'home' });
  home.answers['192.168.1.255'] = [{ id: 'another', address: '192.168.1.30' }, { id: 'home', address: '192.168.1.20' }];
  const search = searches(t, { how: 'paired', serverId: 'home', name: 'Garage PC' });
  await until('its server', () => states(search)[0]?.[1] === 'ready');
  assert.deepEqual(states(search), [['http://192.168.1.20:8484', 'ready']]);
  assert.deepEqual(home.heard.map(({ question: { asker, ...rest } }) => rest), [{ v: 1, id: 'home' }, { v: 1, id: 'home' }]);
  search.stop();
  home.heard = [];
  const at = await secondsOf(t, { how: 'paired', serverId: 'home' }, 160);
  assert.deepEqual(at.slice(0, 4), [0, 1, 4, 7]);
  assert.deepEqual(at.slice(-5), [58, 61, 91, 121, 151]);
});

test('`ask` begins anew: at once, after 1 s, then every 3 s; `since` counts from there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 5000;
  t.mock.method(performance, 'now', () => clock);
  broadcasts(t);
  const search = searches(t, { how: 'page', cards: () => [{ address: CABLE, broadcast: '192.168.1.255' }] });
  await aMoment();
  t.mock.timers.tick(1000);
  t.mock.timers.tick(1000);
  clock += 2000;
  await aMoment();
  assert.deepEqual([home.heard.length, search.since()], [2, 2000]);
  search.ask();
  await aMoment();
  assert.deepEqual([home.heard.length, search.since()], [3, 0]);
  const more = [];
  for (let second = 1; second <= 5; second++) {
    t.mock.timers.tick(1000);
    await aMoment();
    more.push(home.heard.length);
  }
  assert.deepEqual(more, [4, 4, 4, 5, 5]);
});

test('stopped, it asks no more, closes its sockets and tells nothing; it keeps no program alive', async (t) => {
  broadcasts(t);
  const never = await web(t, () => {});
  home.web['192.168.1.20:8484'] = never;
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20' }];
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  const before = timers();
  const told = t.mock.fn();
  const search = searchServers({ how: 'page', onChange: told, timing: { againMs: 20, everyMs: 20 } });
  assert.equal(timers(), before);
  await until('the server to be asked', () => home.dialled.length === 1);
  await until('some questions', () => home.heard.length > 4);
  search.stop();
  const [asked, changes] = [home.heard.length, told.mock.callCount()];
  assert.deepEqual([home.open, search.found()], [0, []]);
  await new Promise((r) => setTimeout(r, 200));
  search.ask();
  await aMoment();
  assert.deepEqual([home.heard.length, told.mock.callCount()], [asked, changes]);
});

/* ----------------------------------- what is found ----------------------------------- */

test('each state: being looked at, ready, not set up yet, this computer, out of reach', async (t) => {
  broadcasts(t);
  const silent = await web(t, () => {});
  const elsewhere = await web(t, (_req, res) => void res.writeHead(302, { location: `http://127.0.0.1:${silent}/` }).end());
  let answers: (() => void) | null = null;
  const says = JSON.stringify({ id: 'home', name: 'Vibe', version: '1.0.69', setupRequired: false });
  home.web = {
    '192.168.1.20:8484': await web(t, (_req, res) => void (answers = () => void res.end(says))), '192.168.1.21:8485': await web(t, { id: 'new', setupRequired: true }), '192.168.1.22:8484': silent, '192.168.1.23:8484': elsewhere,
  };
  home.answers['192.168.1.255'] = [
    { id: 'home', address: '192.168.1.20', name: 'Vibe\u0000 at home' }, { id: 'new', address: '192.168.1.21', port: 8485 }, { id: 'silent', address: '192.168.1.22' },
    { id: 'elsewhere', address: '192.168.1.23' }, { id: 'nobody', address: '192.168.1.24', port: 80 }, { id: 'mine', address: CABLE },
  ];
  const told: string[] = [];
  const search = searches(t, { how: 'page', timing: { askInfoMs: 500, againMs: 20, everyMs: 20 }, onChange: () => told.push(search.found().map((s) => s.state).join()) });
  await until('the first one to be asked', () => !!answers);
  assert.deepEqual(search.found()[0], { id: 'home', name: 'Vibe at home', version: '1.0.69', protocol: 1, address: '192.168.1.20', port: 8484, url: 'http://192.168.1.20:8484', state: 'checking' });
  answers!();
  await until('all of them', () => !search.found().some((s) => s.state === 'checking'));
  assert.deepEqual(states(search), [
    ['http://192.168.1.20:8484', 'ready'], ['http://192.168.1.21:8485', 'not-set-up'], ['http://192.168.1.22:8484', 'unreachable'], ['http://192.168.1.23:8484', 'unreachable'],
    ['http://192.168.1.24', 'unreachable'], [`http://${CABLE}:8484`, 'this-pc'],
  ]);
  assert.equal(told.at(-1), 'ready,not-set-up,unreachable,unreachable,unreachable,this-pc');
  assert.equal(new Set(told).size, told.length, 'told only when something is another one');
});

test('a server that isn\'t the one that has answered isn\'t shown; one at two addresses is shown twice', async (t) => {
  broadcasts(t);
  const [its, another] = [await web(t, { id: 'home' }), await web(t, { id: 'another' })];
  home.web = { '192.168.1.20:8484': its, '10.0.0.20:8484': its, '192.168.1.30:8484': another };
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.30' }, { id: 'home', address: '192.168.1.20' }];
  home.answers['10.0.0.255'] = [{ id: 'home', address: '10.0.0.20' }];
  const search = searches(t, { how: 'page' });
  await until('all of them', () => search.found().length > 0 && !search.found().some((s) => s.state === 'checking'));
  assert.deepEqual(states(search), [['http://192.168.1.20:8484', 'ready'], ['http://10.0.0.20:8484', 'ready']]);
});

test('an answer counts only from the port that was asked, and from the home network', async (t) => {
  broadcasts(t);
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20', from: 8485 }, { id: 'home', address: '203.0.113.7' }, { id: 'home', address: '100.64.1.2' }];
  const search = searches(t, { how: 'page', timing: { againMs: 10, everyMs: 10 } });
  await until('some questions', () => home.heard.length > 6);
  assert.deepEqual([search.found(), home.dialled], [[], []]);
});

/** So many that answer at each of these addresses. */
const crowd = (id: string, addresses: number, each: number): Answers[] => Array.from({ length: addresses * each }, (_, n) => ({ id, address: `192.168.1.${100 + Math.floor(n / each)}`, port: 1000 + n % each }));

test('however many answer, no more than 32 are looked at, and 4 at each address: one that names many ports keeps no other one out', async (t) => {
  broadcasts(t);
  home.answers['192.168.1.255'] = [...crowd('one', 1, 40), { id: 'home', address: '192.168.1.20' }];
  const allSeen = async (search: Search) => {
    await until('all of them', () => search.found().length > 0 && !search.found().some((s) => s.state === 'checking'));
    return [search.found().length, home.dialled.length];
  };
  const search = searches(t, { how: 'page' });
  assert.deepEqual(await allSeen(search), [5, 5]);
  assert.equal(search.found()[4].address, '192.168.1.20');
  search.stop();

  home.dialled = [];
  home.answers['192.168.1.255'] = crowd('many', 10, 5);
  assert.deepEqual(await allSeen(searches(t, { how: 'page' })), [32, 32]);
});

// Others can answer too, and its server is found all the same.
for (const [what, says] of Object.entries({ 'are another server': { id: 'another' }, 'can\'t be reached': null, 'say nothing': () => {}, 'say that they are it': { id: 'home' } })) {
  test(`a paired worker finds its server also while others fill the list with its id, and answer before it: they ${what}`, async (t) => {
    broadcasts(t);
    const its = await web(t, { id: 'home' });
    home.web = { '192.168.1.20:8484': its, '192.168.1.100:8484': its };
    const others = says && await web(t, says);
    const all = crowd('home', 10, 5);
    if (others) for (const { address, port } of all) home.web[`${address}:${port}`] = others;
    // One question only, as when it asks every 30 s. (The second is at the address of others.)
    for (const address of ['192.168.1.20', '192.168.1.100']) {
      home.dialled = [];
      home.answers['192.168.1.255'] = [...all, { id: 'home', address }];
      let most = 0;
      const search = searchServers({ how: 'paired', serverId: 'home', timing: { againMs: 60_000, askInfoMs: 300 }, onChange: () => (most = Math.max(most, search.found().length)) });
      t.after(() => search.stop());
      await until('its server', () => states(search).some(([url, state]) => url === `http://${address}:8484` && state === 'ready'));
      await new Promise((r) => setTimeout(r, 100));
      assert.ok(most <= 32, `${most} places`);
      assert.ok(home.dialled.length <= 64, `${home.dialled.length} looked at for one question`);
      assert.ok(states(search).some(([url]) => url === `http://${address}:8484`), 'it stays');
      search.stop();
    }
    if (what === 'say that they are it') return;
    // It was there first: only the others make room for those that are late.
    home.dialled = [];
    home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20' }, ...all];
    const search = searches(t, { how: 'paired', serverId: 'home', timing: { againMs: 60_000, askInfoMs: 300 } });
    await until('all of them to be looked at', () => home.dialled.length === 51);
    await until('the answer of its server', () => states(search)[0][1] !== 'checking');
    assert.deepEqual(states(search)[0], ['http://192.168.1.20:8484', 'ready']);
  });
}

test('however many answer a paired worker, no more than 64 are looked at for each question', async (t) => {
  broadcasts(t);
  home.web['192.168.1.20:8484'] = await web(t, { id: 'home' });
  home.answers['192.168.1.255'] = crowd('home', 40, 4);
  const search = searches(t, { how: 'paired', serverId: 'home', timing: { againMs: 1000, everyMs: 60_000 } });
  await until('the first ones', () => home.dialled.length >= 64);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(home.dialled.length, 64);
  // The next question counts anew.
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20' }];
  await until('its server', () => states(search).some(([, state]) => state === 'ready'));
  assert.equal(home.dialled.length, 65);
});

test('a server is looked at once, and again after 30 s; it is gone when it hasn\'t answered for 10 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  broadcasts(t);
  let setupRequired = true;
  home.web['192.168.1.20:8484'] = await web(t, (_req, res) => void res.end(JSON.stringify({ id: 'home', name: 'Vibe', version: '1.0.69', setupRequired })));
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20' }];
  const search = searches(t, { how: 'page' });
  const pass = async (seconds: number) => {
    for (let n = 0; n < seconds; n++) {
      t.mock.timers.tick(1000);
      await aMoment();
    }
  };
  await until('the server', () => search.found()[0]?.state === 'not-set-up');
  setupRequired = false;
  await pass(29);
  assert.deepEqual([home.dialled.length, search.found()[0].state], [1, 'not-set-up']);
  await pass(1);
  await until('it to be set up', () => search.found()[0].state === 'ready');
  assert.equal(home.dialled.length, 2);

  // Its last answer was at 28 s, or 31 s: the next question comes at 31 s.
  home.answers = {};
  await pass(7);
  assert.equal(search.found().length, 1);
  await pass(1);
  assert.equal(search.found().length, 0);
  home.answers['192.168.1.255'] = [{ id: 'home', address: '192.168.1.20' }];
  await pass(3);
  await until('it to be back', () => search.found()[0]?.state === 'ready');
  assert.equal(home.dialled.length, 3);
});
test('real datagrams: a server that this computer finds on itself is this one, and a card that it doesn\'t have disturbs nobody', async (t) => {
  const asked: { bytes: Buffer; from: dgram.RemoteInfo }[] = [];
  const server = dgram.createSocket('udp4');
  t.after(() => void server.close());
  server.on('message', (bytes, from) => {
    asked.push({ bytes, from });
    server.send(answerBytes({ id: 'home', name: 'Vibe', version: '1.0.69', port: 8484 })!, from.port, from.address);
  });
  server.bind(0, '127.0.0.1');
  await once(server, 'listening');
  const search = searches(t, { how: 'page', name: 'Garage PC', port: server.address().port, cards: () => [{ address: '203.0.113.9', broadcast: '203.0.113.255' }, { address: '127.0.0.1', broadcast: '127.0.0.1' }] });
  await until('the server', () => search.found().length === 1);
  assert.deepEqual([search.found()[0].state, search.found()[0].url, home.dialled], ['this-pc', 'http://127.0.0.1:8484', []]);
  assert.equal(asked[0].from.address, '127.0.0.1');
  assert.equal(readQuestion(asked[0].bytes)?.name, 'Garage PC');
});

/* --------------------------------- what people type -------------------------------- */

const refused = (code: string) => (e: unknown) => e instanceof AddressError && e.code === code;

test('what people type leads to the right server', async (t) => {
  const its = await web(t, { id: 'home' });
  home.web = { '192.168.1.20:8484': its, '192.168.1.20:9000': its, '192.168.1.21:8484': its, '192.168.1.22:80': its, '127.0.0.1:8484': its, [`${CABLE}:8484`]: its, 'fd12::20:8484': its };
  home.names = { nas: ['2001:db8::21', '192.168.1.21'], 'nas.fritz.box': ['fd12::20', '192.168.1.21'], six: ['fd12::20'] };
  const leadsTo = async (typed: string, url: string, address: string, port = 8484, state = 'ready') => {
    home.dialled = [];
    assert.deepEqual(await serverAt(typed), { id: 'home', name: 'Vibe at home', version: '1.0.69', protocol: null, address, port, url, state }, typed);
    assert.equal(home.dialled.at(-1), `${address}:${port}`, typed);
  };
  for (const typed of ['192.168.1.20', ' 192.168.1.20 ', '192.168.1.20:8484', '192.168.1.20:8484/admin/overview', '192.168.1.20/', 'http://192.168.1.20:8484/#/home', 'HTTP://192.168.1.20:8484?a=b', 'somebody:secret@192.168.1.20:8484',
    'http://somebody:secret@192.168.1.20:8484/']) await leadsTo(typed, 'http://192.168.1.20:8484', '192.168.1.20');
  await leadsTo('192.168.1.20:9000', 'http://192.168.1.20:9000', '192.168.1.20', 9000);
  // Of a name that also has an address on the internet the one at home is dialled.
  for (const typed of ['\\\\NAS', '\\\\NAS\\films', 'nas', 'NAS:8484']) await leadsTo(typed, 'http://nas:8484', '192.168.1.21');
  await leadsTo('nas.fritz.box', 'http://nas.fritz.box:8484', '192.168.1.21');
  await leadsTo('six', 'http://six:8484', 'fd12::20');
  await leadsTo('[fd12::20]', 'http://[fd12::20]:8484', 'fd12::20');
  for (const typed of ['127.0.0.1', 'localhost', 'LOCALHOST:8484']) await leadsTo(typed, 'http://127.0.0.1:8484', '127.0.0.1', 8484, 'this-pc');
  await leadsTo(CABLE, `http://${CABLE}:8484`, CABLE, 8484, 'this-pc');
  home.web['192.168.1.20:8484'] = await web(t, { id: 'home', name: ` Vibe\u0000\u202e at home${'x'.repeat(80)}` });
  assert.equal((await serverAt('192.168.1.20')).name, `Vibe at home${'x'.repeat(48)}`);
});

test('without a port it is 8484, then 80; with a port, or with http://, exactly that', async (t) => {
  const its = await web(t, { id: 'home', setupRequired: true });
  home.web['192.168.1.22:80'] = its;
  const found = await serverAt('192.168.1.22');
  assert.deepEqual([found.url, found.port, found.state, home.dialled], ['http://192.168.1.22', 80, 'not-set-up', ['192.168.1.22:8484', '192.168.1.22:80']]);
  const only = async (typed: string, dialled: string) => {
    home.dialled = [];
    await assert.rejects(serverAt(typed), refused('no_answer'), typed);
    assert.deepEqual(home.dialled, [dialled], typed);
  };
  home.web = { '192.168.1.22:8484': its };
  await only('192.168.1.22:80', '192.168.1.22:80');
  await only('http://192.168.1.22', '192.168.1.22:80');
  await only('https://192.168.1.22', '192.168.1.22:443');
  home.web = { '192.168.1.22:80': its };
  await only('http://192.168.1.22:8484', '192.168.1.22:8484');
});

test('what isn\'t typed quite right gets a plain word, and leads to no other computer', async () => {
  home.names = { http: ['192.168.1.66'], htp: ['192.168.1.66'] };
  for (const typed of ['192.168.1', '192.168.1.020', '1921681020', 'http//192.168.1.20', 'http:/192.168.1.20', 'htp://192.168.1.20', 'http://http://192.168.1.20', 'http://192.168.1', '192.168.1:8484', '192.168.1.300', '192.168.1.20.', '192.168.1.20..', '192.168.1..', '192.168.1..:8484', '...', '.', '192.168.1.20.5',
    '0xC0A80114', '１９２.168.1', '192.168.1.2%30', '482 913', 'Vibe at home', 'nas:port', 'nas:99999', 'fd12::20', 'http://', '\\\\', '', '   ']) await assert.rejects(serverAt(typed), refused('bad_address'), typed);
  assert.deepEqual([home.dialled, home.lookedUp], [[], []]);
});

test('a name that takes longer to be found than a server may take to answer: it is looked up once, before any port is asked', async (t) => {
  t.after(() => void Object.assign(searchTiming, { askInfoMs: 3000, lookUpMs: 10_000 }));
  assert.equal(searchTiming.lookUpMs, 10_000);
  searchTiming.askInfoMs = 300;
  home.lookupMs = 600;
  home.names.nas = ['2001:db8::21', '192.168.1.21'];
  home.web['192.168.1.21:80'] = await web(t, { id: 'home' });
  assert.equal((await serverAt('nas')).url, 'http://nas');
  assert.deepEqual([home.lookedUp, home.dialled], [['nas'], ['192.168.1.21:8484', '192.168.1.21:80']]);
  await assert.rejects(serverAt('nsa'), refused('not_found'));
  assert.deepEqual([home.lookedUp, home.dialled.length], [['nas', 'nsa'], 2]);
  // Nobody says whether there is such a name.
  home.lookupMs = Infinity;
  searchTiming.lookUpMs = 100;
  await assert.rejects(serverAt('nas'), refused('not_found'));
  assert.equal(home.dialled.length, 2);
});

test('an address that isn\'t at home is not even asked, whether it is typed or a name has it', async () => {
  home.names = { 'vibe.example.com': ['203.0.113.7', '2001:db8::7'], 'laptop.tail1234.ts.net': ['100.64.1.2', 'fd7a:115c:a1e0::2'] };
  for (const typed of ['100.64.1.2', '203.0.113.7:8484', '0.0.0.0', '[fd7a:115c:a1e0::2]:8484', 'https://vibe.example.com', 'laptop.tail1234.ts.net']) await assert.rejects(serverAt(typed), refused('not_home'), typed);
  await assert.rejects(serverAt('nsa'), refused('not_found'));
  assert.deepEqual(home.dialled, []);
});

test('something else that answers there isn\'t Vibe, and silence is no answer', async (t) => {
  t.after(() => void Object.assign(searchTiming, { askInfoMs: 3000 }));
  searchTiming.askInfoMs = 500;
  const its = await web(t, { id: 'home' });
  let ended = 0;
  const others: Record<string, http.RequestListener> = {
    'a page': (_req, res) => void res.end('<html>'),
    'another program\'s JSON': (_req, res) => void res.end('{"id":7,"name":"Router","version":"1"}'),
    'an endless id': (_req, res) => void res.end(JSON.stringify({ id: 'x'.repeat(65), name: 'Vibe', version: '1' })),
    'a list': (_req, res) => void res.end('[]'),
    'an error': (_req, res) => void res.writeHead(404).end(JSON.stringify({ id: 'home', name: 'Vibe', version: '1' })),
    'a redirect': (_req, res) => void res.writeHead(301, { location: `http://127.0.0.1:${its}/api/v1/system/info` }).end(),
    'more than 64 KB': (_req, res) => void res.on('close', () => ended++).write(`{"id":"home","name":"Vibe","version":"1","more":"${'x'.repeat(70_000)}`),
  };
  for (const [what, says] of Object.entries(others)) {
    home.web['192.168.1.20:8484'] = await web(t, says);
    await assert.rejects(serverAt('192.168.1.20'), refused('not_vibe'), what);
  }
  await until('the long answer to be given up', () => ended === 1);
  const silent: Record<string, http.RequestListener> = {
    'nothing': () => {},
    'half of it': (_req, res) => void res.write('{"id":"home"'),
    'a line that breaks': (_req, res) => void res.write('{"id":"home"', () => res.destroy()),
  };
  for (const [what, says] of Object.entries(silent)) {
    home.web['192.168.1.20:8484'] = await web(t, says);
    const begun = performance.now();
    await assert.rejects(serverAt('http://192.168.1.20:8484'), refused('no_answer'), what);
    assert.ok(performance.now() - begun < 3000, what);
  }
});

test('a certificate that isn\'t accepted here is a word of its own, and nothing is asked there', async (t) => {
  let asked = 0;
  const secure = await web(t, () => void asked++, certificateFor('nas.home'));
  home.names = { 'nas.home': ['192.168.1.21'] };
  home.web = { '192.168.1.21:443': secure, '192.168.1.21:8484': await web(t, { id: 'home' }) };
  await assert.rejects(serverAt('https://nas.home'), refused('certificate'));
  await assert.rejects(serverAt('https://192.168.1.21'), refused('certificate'));
  assert.equal(asked, 0);
  await assert.rejects(serverAt('https://nas.home:8484'), refused('no_answer'), 'there is no https at that port');
});

test('a name\'s home addresses only, IPv4 first, in each form that a socket asks for', async () => {
  home.names = { nas: ['fd12::20', '2001:db8::21', '192.168.1.21', '203.0.113.7', '10.0.0.21'], outside: ['203.0.113.7'] };
  const looksUp = (name: string, o: dns.LookupOptions) => new Promise((resolve, reject) => homeLookup(name, o, (e, address, family) => (e ? reject(e) : resolve(o.all ? address : [address, family]))));
  assert.deepEqual(await looksUp('nas', { all: true }), [{ address: '192.168.1.21', family: 4 }, { address: '10.0.0.21', family: 4 }, { address: 'fd12::20', family: 6 }]);
  assert.deepEqual(await looksUp('nas', {}), ['192.168.1.21', 4]);
  await assert.rejects(looksUp('outside', { all: true }), refused('not_home'));
  await assert.rejects(looksUp('nowhere', {}), { code: 'ENOTFOUND' });
});

test('it needs neither settings nor the database', () => {
  assert.deepEqual(fs.readdirSync(process.env.MEDIAMAX_DATA!), []);
});
