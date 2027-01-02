// How a computer that is to help finds this server on the home network: the two datagrams (workers/searchFormat.ts), who gets an answer and whose name is
// kept for a while (workers/searchAnswer.ts), and the socket.
import { test, afterEach, beforeEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { once } from 'node:events';
import os from 'node:os';

const { config } = await import('../src/config.ts');
const { updateBranding } = await import('../src/services/branding.ts');
const { getKv, serverId, setKv } = await import('../src/services/settings.ts');
const { mayAsk, setMayAsk } = await import('../src/services/workers/asking.ts');
const { answerTo, askers, forgetAsker, searchLimits, startWorkerSearch, stopWorkerSearch, _searchSocket } = await import('../src/services/workers/searchAnswer.ts');
const { answerBytes, questionBytes, readAnswer, readQuestion, SEARCH_BYTES, SEARCH_PORT } = await import('../src/services/workers/searchFormat.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { isHomeAddress } = await import('../src/util/net.ts');
const { shownName } = await import('../src/util/shownName.ts');
const { until } = await import('./film-fake.ts');

const HOME = '192.168.1.20';
const GARAGE = { asker: 'aaaaaaaaaaaaaaaa', name: 'Garage PC' };
const [EMOJI, FAMILY, HALF] = ['\u{1F600}', '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}', '\ud83d'];

/** Any question, also one that no worker would send. */
const raw = (text: string, length = SEARCH_BYTES) => Buffer.from(text + ' '.repeat(length - Buffer.byteLength(text)));
const asks = (more: object) => raw(JSON.stringify({ vibe: 'find', v: 1, asker: GARAGE.asker, ...more }));
/** The questions of other tests in the same second don't count: each test begins a day later. */
let day = 0;
const now = performance.now.bind(performance);
beforeEach(() => {
  const ahead = ++day * 86_400_000;
  performance.now = () => now() + ahead;
});

afterEach(() => {
  stopWorkerSearch();
  for (const a of askers()) forgetAsker(a.address, a.name);
  setKv('workerComputers', null);
});

/* ------------------------------ the two datagrams ------------------------------ */

test('a question is exactly 512 bytes, and one of another length gets no answer', () => {
  assert.equal(SEARCH_BYTES, 512);
  for (const q of [GARAGE, { asker: GARAGE.asker, id: serverId() }, { ...GARAGE, name: EMOJI.repeat(60) }, { ...GARAGE, name: '"\\'.repeat(30) }, { ...GARAGE, name: HALF.repeat(60) }]) {
    assert.equal(questionBytes(q).length, 512, JSON.stringify(q));
    assert.ok(answerTo(questionBytes(q), HOME), JSON.stringify(q));
  }
  const text = JSON.stringify({ vibe: 'find', v: 1, ...GARAGE });
  assert.equal(questionBytes(GARAGE).toString(), text.padEnd(512));
  assert.deepEqual(readQuestion(questionBytes(GARAGE)), { v: 1, ...GARAGE });
  assert.ok(answerTo(raw(text), HOME));
  for (const length of [511, 513]) {
    assert.equal(readQuestion(raw(text, length)), null);
    assert.equal(answerTo(raw(text, length), HOME), null, `${length} bytes`);
  }
  assert.throws(() => questionBytes({ asker: 'x'.repeat(600) }), /512/);
});

test('the answer says which server it is and where, and is never longer than the question', () => {
  const names = { Vibe: 'Vibe', [EMOJI.repeat(80)]: EMOJI.repeat(60), ['"'.repeat(80)]: '"'.repeat(60), [`Vibe${HALF.repeat(80)}`]: 'Vibe' };
  for (const [name, shown] of Object.entries(names)) {
    updateBranding({ serverName: name });
    const answer = answerTo(questionBytes(GARAGE), HOME)!;
    assert.ok(answer.length <= 512, `${answer.length} bytes`);
    assert.doesNotMatch(answer.toString(), / $/, 'not filled up');
    assert.deepEqual(JSON.parse(answer.toString()), { vibe: 'here', v: 1, id: serverId(), name: shown, version: config.version, port: config.port });
    assert.deepEqual(readAnswer(answer), { v: 1, id: serverId(), name: shown, version: config.version, port: config.port });
  }
  updateBranding({ serverName: 'Vibe' });
  assert.equal(answerBytes({ id: 'x'.repeat(500), name: 'Vibe', version: '1.0.0', port: 8484 }), null);
});

test('what is no question for this server gets no answer', () => {
  for (const text of ['', 'who is there?', '[]', 'null', '"find"', '{"vibe":"find"', '{}', '{"vibe":"here","v":1}', '{"vibe":["find"],"v":1}']) assert.equal(answerTo(raw(text), HOME), null, text);
  for (const id of ['another one', '', null, 5, [serverId()]]) assert.equal(answerTo(asks({ id }), HOME), null, JSON.stringify(id));
  // By its id a computer asks for the server that it has lost. A later version may say another `v`, and more than this one knows.
  for (const more of [{ id: serverId() }, { v: 2, colour: 'blue' }, { v: 'x' }, { asker: 5 }, { name: ['Garage PC'] }]) assert.equal(readAnswer(answerTo(asks(more), HOME)!)?.v, 1, JSON.stringify(more));
});

test('what a worker takes for an answer', () => {
  const good = { vibe: 'here', v: 2, id: 'x', name: ' Vibe\nat home ', version: '1.0.68', port: 8096 };
  const read = (more: object) => readAnswer(Buffer.from(JSON.stringify({ ...good, ...more })));
  assert.deepEqual(read({ more: 1 }), { v: 2, id: 'x', name: 'Vibe at home', version: '1.0.68', port: 8096 });
  for (const more of [{ id: 'x'.repeat(64) }, { port: 1 }, { port: 65535 }, { version: 'x'.repeat(40) }]) assert.ok(read(more), JSON.stringify(more));
  for (const more of [{ vibe: 'find' }, { id: '' }, { id: 'x'.repeat(65) }, { id: 5 }, { port: 0 }, { port: 65536 }, { port: 80.5 }, { port: '8484' }, { version: 'x'.repeat(41) }, { version: undefined }]) {
    assert.equal(read(more), null, JSON.stringify(more));
  }
  const bytes = JSON.stringify(good);
  assert.ok(readAnswer(Buffer.from(bytes.padEnd(512))));
  assert.equal(readAnswer(Buffer.from(bytes.padEnd(513))), null);
  assert.equal(readAnswer(Buffer.from('{')), null);
});

test('a name as it is shown: one line of 60 characters, without what turns the writing round', () => {
  const names: [unknown, string][] = [
    ['  Garage \t\r\n  PC\u0000\u2028', 'Garage PC'], ['\u202eCP egaraG\u202c\u2066\u200f', 'CP egaraG'], [`${HALF}Garage${HALF}`, 'Garage'], [FAMILY, FAMILY],
    ['é'.repeat(70), 'é'.repeat(60)], [`${'x'.repeat(59)} y`, 'x'.repeat(59)], [`${'x'.repeat(58)}${FAMILY}`, `${'x'.repeat(58)}\u{1F468}`],
    ['\u200d\u200c \u200b', ''], ['', ''], [undefined, ''], [null, ''], [5, ''], [{ toString: () => 'x' }, ''],
  ];
  for (const [text, shown] of names) assert.equal(shownName(text), shown, JSON.stringify(text));
  assert.equal(shownName(EMOJI.repeat(9), 3), EMOJI.repeat(3));
});

/* --------------------------------- who is answered ------------------------------- */

test('only home addresses are answered', () => {
  for (const from of ['203.0.113.7', '100.64.1.2', '8.8.8.8']) assert.equal(answerTo(questionBytes(GARAGE), from), null, from);
  for (const from of [HOME, '10.0.0.3', '172.16.0.9', '169.254.7.7', '127.0.0.1']) assert.ok(answerTo(questionBytes(GARAGE), from), from);
});

test('a home address is a real one, neither this computer itself nor one of Tailscale', () => {
  for (const ip of [HOME, `::ffff:${HOME}`, '10.0.0.3', '172.31.0.9', '169.254.7.7', 'fe80::1', 'fd12:3456:789a::1', 'fd7a:115c:a1e1::1']) assert.equal(isHomeAddress(ip), true, ip);
  for (const ip of ['127.0.0.1', '::ffff:127.0.0.1', '127.0.0.2', '::1', 'fd7a:115c:a1e0::1', 'FD7A:115C:A1E0:ab12::1', '100.64.1.2', '203.0.113.7', '2001:db8::1',
    '10.example.com', 'fcserver', 'fd-nas', '192.168.1', `${HOME}:8484`, '', null, undefined]) assert.equal(isHomeAddress(ip), false, String(ip));
});

test('a server that listens on one address answers only the network of that one', (t) => {
  const card = (address: string): os.NetworkInterfaceInfo => ({ address, netmask: '255.255.255.0', family: 'IPv4', mac: '02:00:00:00:00:01', internal: false, cidr: `${address}/24` });
  const cards = t.mock.method(os, 'networkInterfaces', (): NodeJS.Dict<os.NetworkInterfaceInfo[]> => ({ cable: [card('192.168.1.5')], other: [card('10.0.0.5')] }));
  const { host } = config;
  t.after(() => void (config.host = host));
  const NOWHERE = '172.16.9.9'; // a home address, but in no network of this server
  const everybody = [HOME, '10.0.0.3', NOWHERE, '127.0.0.1'];
  const answered = () => everybody.filter((from) => answerTo(questionBytes(GARAGE), from));
  assert.deepEqual(answered(), everybody);
  config.host = '10.0.0.5';
  assert.deepEqual(answered(), ['10.0.0.3']);
  config.host = '192.168.1.5';
  assert.deepEqual(answered(), [HOME], 'the first card doesn\'t stand for every network');

  // Cable and Wi-Fi in one network, or two addresses on one card: it is that network by either.
  cards.mock.mockImplementation(() => ({ cable: [card('192.168.1.5')], wifi: [card('192.168.1.6')], other: [card('10.0.0.5')] }));
  for (config.host of ['192.168.1.5', '192.168.1.6']) assert.deepEqual(answered(), [HOME], config.host);
  config.host = '192.168.1.7';
  assert.deepEqual(answered(), [], 'no card has this address');
});

test('at most 100 questions a second are read', (t) => {
  let clock = performance.now();
  t.mock.method(performance, 'now', () => clock);
  const answers = (n: number) => Array.from({ length: n }, () => answerTo(questionBytes(GARAGE), HOME)).filter(Boolean).length;
  assert.equal(answers(150), 100);
  clock += 999;
  assert.equal(answers(1), 0);
  clock += 1;
  assert.equal(answers(150), 100);
  clock += 1000;
  for (let n = 0; n < 150; n++) for (const [b, from] of [[raw('', 511), HOME], [questionBytes(GARAGE), '203.0.113.7']] as const) assert.equal(answerTo(b, from), null);
  assert.equal(answers(150), 100, 'what is dropped at once takes no place');
});

/* ------------------------------------ names ----------------------------------- */

const ask = (n: number, name = `PC ${n}`, from = `192.168.1.${n}`) => answerTo(questionBytes({ asker: `asker ${n}`, name }), from);
const names = () => askers().map((a) => a.name);

test('at most 10 names are kept, 60 characters each, and forgotten after 3 minutes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-30T12:00:00Z') });
  setMayAsk(true);
  for (let n = 1; n <= 10; n++) assert.ok(ask(n, `${n} ${'x'.repeat(80)}`));
  assert.ok(ask(11), 'the eleventh is answered as well');
  assert.deepEqual(names(), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => `${n} ${'x'.repeat(80)}`.slice(0, 60)));

  // Who asks again stays, under the name and the address that it has now.
  t.mock.timers.tick(120_000);
  ask(1, 'Garage PC', '192.168.1.99');
  assert.deepEqual(askers()[0], { name: 'Garage PC', address: '192.168.1.99', at: '2026-12-30T12:02:00.000Z' });
  assert.equal(askers().length, 10);
  t.mock.timers.tick(59_999);
  assert.equal(askers().length, 10);
  t.mock.timers.tick(1);
  assert.deepEqual(names(), ['Garage PC']);
  ask(11);
  assert.deepEqual(names(), ['PC 11', 'Garage PC'], 'now there is room for the one that waited');
  t.mock.timers.tick(180_000);
  assert.deepEqual(askers(), []);
});

test('a computer with two network cards is one, and is forgotten by either address', () => {
  setMayAsk(true);
  ask(1, 'Garage PC', HOME);
  ask(1, 'Garage PC', '10.0.0.3');
  ask(2, 'Garage PC', '192.168.1.21');
  assert.deepEqual(askers().map((a) => a.address), ['192.168.1.21', '10.0.0.3']);
  forgetAsker(HOME, 'Laptop');
  forgetAsker('10.0.0.4', 'Garage PC');
  assert.equal(askers().length, 2);
  forgetAsker(HOME, 'Garage PC');
  assert.deepEqual(askers().map((a) => a.address), ['192.168.1.21']);
});

test('only who asks for the first time, and says a name, is kept', () => {
  setMayAsk(true);
  assert.ok(answerTo(asks({ name: 'Garage PC', id: serverId() }), HOME));
  assert.ok(answerTo(asks({ name: ' \u202e ' }), HOME));
  assert.ok(answerTo(asks({ name: 'Garage PC', asker: '' }), HOME));
  assert.ok(answerTo(asks({ name: 'Garage PC', asker: 'x'.repeat(65) }), HOME));
  assert.equal(answerTo(asks({ name: 'Garage PC', id: 'another one' }), HOME), null);
  assert.equal(answerTo(asks({ name: 'Garage PC' }), '203.0.113.7'), null);
  assert.deepEqual(askers(), []);
  assert.ok(answerTo(asks({ name: 'Garage\u0000 PC\u202e' }), HOME));
  assert.deepEqual(names(), ['Garage PC']);
});

test('as released new computers may ask to join, and those that look for a server are named', () => {
  assert.equal(mayAsk(), true);
  assert.ok(ask(1));
  assert.deepEqual(names(), ['PC 1']);
});

test('while new computers may not ask to join no name is kept, but the question is answered', () => {
  setMayAsk(false);
  assert.ok(ask(1));
  assert.deepEqual(askers(), []);
  setMayAsk(true);
  assert.deepEqual(askers(), [], 'nor is it remembered for later');
  ask(1);
  assert.deepEqual(names(), ['PC 1']);
  setMayAsk(false);
  assert.deepEqual(askers(), []);
  setMayAsk(true);
  assert.deepEqual(askers(), []);
  ask(1);
  setMayAsk(false);
  ask(2);
  setMayAsk(true);
  assert.deepEqual(askers(), []);
});

test('whether new computers may ask lies beside what is chosen for each one, and neither touches the other', () => {
  const row = { format: 1, choices: { one: { use: 'busy' } }, later: 'kept' };
  setKv('workerComputers', row);
  assert.equal(mayAsk(), true);
  setMayAsk(false);
  assert.deepEqual(getKv('workerComputers', null), { ...row, mayAsk: false });
  assert.equal(mayAsk(), false);
  setKv('workerComputers', { ...row, mayAsk: 'no' });
  assert.equal(mayAsk(), true, 'what is neither yes nor no counts as not chosen');
});

/* ----------------------------------- the socket ---------------------------------- */

/** The search on a port of the system's choice, open. */
async function open(): Promise<dgram.Socket> {
  startWorkerSearch({ port: 0 });
  const s = _searchSocket()!;
  await once(s, 'listening');
  return s;
}
const socketOf = async (t: TestContext) => {
  const c = dgram.createSocket('udp4');
  t.after(() => new Promise<void>((done) => c.close(() => done())));
  c.bind(0, '127.0.0.1');
  await once(c, 'listening');
  return c;
};
async function answerOver(t: TestContext, port: number) {
  const c = await socketOf(t);
  const heard = once(c, 'message', { signal: AbortSignal.timeout(10_000) });
  c.send(questionBytes(GARAGE), port, '127.0.0.1');
  const [bytes, from] = await heard as [Buffer, dgram.RemoteInfo];
  return { answer: readAnswer(bytes), port: from.port };
}

test('a real question over 127.0.0.1 is answered from the port that it went to', async (t) => {
  assert.equal(SEARCH_PORT, 8484);
  const { address, port } = (await open()).address();
  assert.equal(address, '0.0.0.0');
  assert.deepEqual(await answerOver(t, port), { answer: { v: 1, id: serverId(), name: 'Vibe', version: config.version, port: config.port }, port });
});

test('a sender with port 0, one that is gone and an error of the socket: the next one gets its answer', async (t) => {
  const s = await open();
  const { port } = s.address();
  const sent = t.mock.method(s, 'send');
  s.emit('message', questionBytes(GARAGE), { address: '127.0.0.1', family: 'IPv4', port: 0, size: 512 });
  assert.equal(sent.mock.callCount(), 0);
  const gone = dgram.createSocket('udp4');
  gone.send(questionBytes(GARAGE), port, '127.0.0.1', () => gone.close());
  await until('the one that is gone is answered', () => sent.mock.callCount() === 1);
  s.emit('error', Object.assign(new Error('recvmsg ECONNRESET'), { code: 'ECONNRESET' }));
  assert.equal(_searchSocket(), s);
  assert.equal((await answerOver(t, port)).answer?.id, serverId());
});

test('an answer that cannot be sent is no error of the server', async (t) => {
  const s = await open();
  const { port } = s.address();
  const fails = t.mock.method(s, 'send', (...a: unknown[]) => (a.at(-1) as (e: Error) => void)(new Error('send ENETUNREACH')));
  s.emit('message', questionBytes(GARAGE), { address: HOME, family: 'IPv4', port: 4000, size: 512 });
  assert.equal(fails.mock.callCount(), 1);
  fails.mock.restore();
  assert.equal((await answerOver(t, port)).answer?.id, serverId());
});

test('a port that is taken is said once, and tried again every minute', async (t) => {
  let taken = true;
  const bind = dgram.Socket.prototype.bind;
  const tries = t.mock.method(dgram.Socket.prototype, 'bind', function (this: dgram.Socket, ...a: unknown[]) {
    if (!taken) return Reflect.apply(bind, this, a) as dgram.Socket;
    process.nextTick(() => this.emit('error', Object.assign(new Error('bind EACCES 0.0.0.0'), { code: 'EACCES' })));
    return this;
  });
  const warnings = () => recentLogLines(2000).filter((l) => l.includes('[WARN]') && l.includes('bind EACCES')).length;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const aMoment = () => new Promise((r) => setImmediate(r));
  startWorkerSearch({ port: 0 });
  await aMoment();
  assert.equal(_searchSocket(), null);
  for (let n = 1; n <= 3; n++) {
    assert.equal(tries.mock.callCount(), n);
    t.mock.timers.tick(searchLimits.bindAgainMs - 1);
    assert.equal(tries.mock.callCount(), n);
    if (n === 3) taken = false;
    t.mock.timers.tick(1);
    await aMoment();
  }
  assert.equal(searchLimits.bindAgainMs, 60_000);
  assert.equal(warnings(), 1);
  const s = _searchSocket()!;
  t.mock.timers.reset();
  await until('the port is open', () => { try { return s.address().port > 0; } catch { return false; } });
  assert.equal((await answerOver(t, s.address().port)).answer?.id, serverId());

  // Stopped while it waits for the next try: there is none.
  taken = true;
  stopWorkerSearch();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  startWorkerSearch({ port: 0 });
  await aMoment();
  const before = tries.mock.callCount();
  stopWorkerSearch();
  t.mock.timers.tick(600_000);
  assert.equal(tries.mock.callCount(), before);
});

test('no socket for a server that only this computer reaches, or only over IPv6, nor with VIBE_WORKER_SEARCH=0', (t) => {
  const { host } = config;
  t.after(() => {
    config.host = host;
    delete process.env.MEDIAMAX_WORKER_SEARCH;
  });
  const opens = () => {
    startWorkerSearch({ port: 0 });
    const is = !!_searchSocket();
    stopWorkerSearch();
    return is;
  };
  assert.equal(opens(), true);
  for (config.host of ['127.0.0.1', '127.0.0.2', '::1', 'localhost', 'fd12::5', 'fe80::1%eth0']) assert.equal(opens(), false, config.host);
  for (config.host of ['0.0.0.0', '::', '0:0:0:0:0:0:0:0', '192.168.1.5']) assert.equal(opens(), true, config.host);
  config.host = host;
  process.env.MEDIAMAX_WORKER_SEARCH = '0'; // (config's env.ts gives VIBE_WORKER_SEARCH this name as well)
  assert.equal(opens(), false);
  process.env.MEDIAMAX_WORKER_SEARCH = '1';
  assert.equal(opens(), true);
});

test('the search keeps nothing alive: neither its socket, nor what waits for the next try, nor the names', async (t) => {
  const held = (what: 'UDPWrap' | 'Timeout') => process.getActiveResourcesInfo().filter((r) => r === what).length;
  const before = held('UDPWrap');
  const s = await open();
  assert.equal(held('UDPWrap'), before);
  s.ref();
  assert.equal(held('UDPWrap'), before + 1, 'and this would show it');
  s.unref();
  startWorkerSearch({ port: 0 });
  assert.equal(_searchSocket(), s, 'started twice, it is one');
  stopWorkerSearch();

  /** How many timers that keep the program alive are begun by this. (All at once, so no other one can begin or end meanwhile.) */
  const begun = (what: () => void) => {
    const already = held('Timeout');
    what();
    return held('Timeout') - already;
  };
  const waits = t.mock.method(globalThis, 'setTimeout');
  let control: NodeJS.Timeout;
  assert.equal(begun(() => void (control = setTimeout(() => {}, 60_000))), 1, 'and this would show it');
  clearTimeout(control!);
  t.mock.method(dgram.Socket.prototype, 'bind', function (this: dgram.Socket) {
    this.emit('error', new Error('bind EACCES 0.0.0.0'));
    return this;
  });
  setMayAsk(true);
  for (const [what, ms] of [[() => startWorkerSearch({ port: 0 }), searchLimits.bindAgainMs], [() => void ask(1), searchLimits.nameMs]] as const) {
    waits.mock.resetCalls();
    assert.equal(begun(what), 0, `${ms} ms`);
    assert.deepEqual(waits.mock.calls.map((c) => c.arguments[1]), [ms], 'it does wait');
  }
  assert.deepEqual(names(), ['PC 1']);
});
