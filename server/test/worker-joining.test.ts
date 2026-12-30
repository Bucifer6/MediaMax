// A computer asks to join (/workers/pair): who may, how many at a time, and what the two say to each other until an administrator can see the request. The lines
// are real ones, and a test plays the computer at the other end. They come from this computer; X-Forwarded-For stands for where they come from.
import { test, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

const { buildApp } = await import('../src/app.ts');
const { createUser } = await import('../src/services/auth.ts');
const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { serverId } = await import('../src/services/settings.ts');
const { joinLimits, onWaitingChange, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { serverKeys } = await import('../src/services/workers/computers.ts');
const { codeOf, newKeys, promiseOf } = await import('../src/services/workers/proof.ts');
const { answerTo, askers } = await import('../src/services/workers/searchAnswer.ts');
const { questionBytes } = await import('../src/services/workers/searchFormat.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { until } = await import('./film-fake.ts');
const { goBetween, lineTo, refusal, runsIn } = await import('./worker-callers.ts');

type Line = Awaited<ReturnType<typeof lineTo>>;

const [HOME, OTHER] = ['192.168.1.5', '192.168.1.6'];
const [PAIR, LINK] = ['/api/v1/workers/pair', '/api/v1/workers/link'];
const MINUTE = 60_000;

/** The server's clock is so much ahead. */
let ahead = 0;
const now = performance.now.bind(performance);
mock.method(performance, 'now', () => now() + ahead);

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;

const usual = { ...joinLimits };
afterEach(async () => {
  await until('all lines to be gone', () => app.websocketServer.clients.size === 0 && !waiting().length);
  delete process.env.MEDIAMAX_PAIR_THIS_COMPUTER;
  Object.assign(joinLimits, usual);
  ahead += usual.begunMs; // nothing has begun before the next test
});
after(() => app.close());

/* ------------------------------- the computer's side ------------------------------- */

const from = (address: string) => ({ 'x-forwarded-for': address });
const refused = (address = HOME) => refusal(port, PAIR, from(address));
/** The word that this address is refused with; null: it is let in. */
const word = async (address = HOME) => (await refused(address))?.error ?? null;

const text = (bytes: Buffer) => bytes.toString('base64url');
/** A computer with its keys and its random number, and what it says with them. `o`: what it says otherwise. */
function computer(o: object = {}) {
  const { publicKey } = newKeys();
  const worker = Buffer.from(publicKey, 'base64url');
  const nonce = crypto.randomBytes(32);
  const ask = (own: number) => ({
    type: 'ask', v: 1, name: 'Garage PC', host: 'DESKTOP-7', version: '1.0.69', platform: 'win32', arch: 'x64', port: own, key: publicKey, promise: text(promiseOf(worker, nonce)), ...o,
  });
  return { publicKey, worker, nonce, ask };
}

/** It has said `ask`, and has the server's offer. */
async function offered(address: string | null = HOME, o: object = {}, at = port) {
  const line = await lineTo(at, PAIR, address === null ? {} : from(address));
  const pc = computer(o);
  line.say(pc.ask(line.own));
  await until('the offer', () => line.heard.length > 0);
  const [offer] = line.heard.splice(0);
  assert.equal(offer.type, 'offer', JSON.stringify(offer));
  const open = () => line.say({ type: 'open', nonce: text(pc.nonce) });
  /** The six digits that it shows. */
  const code = () => codeOf({ serverId: offer.id, server: Buffer.from(offer.key, 'base64url'), worker: pc.worker, workerNonce: pc.nonce, serverNonce: Buffer.from(offer.nonce, 'base64url'), address: offer.address });
  return Object.assign(line, { pc, offer, open, code });
}
/** It has said its random number as well, and waits for an administrator. */
async function waits(address?: string | null, o?: object) {
  const line = await offered(address, o);
  line.open();
  await until('the word that it waits', () => line.heard.length > 0);
  assert.deepEqual(line.heard.splice(0), [{ type: 'waiting', forMs: joinLimits.waitingMs }]);
  return line;
}
async function leaves(line: Line) {
  line.ws.close();
  await line.closed();
}
/** `n` pairings from there that break off right after the offer. */
async function breakOff(address: string, n: number) {
  for (let i = 0; i < n; i++) await leaves(await offered(address));
}

/* ---------------------------------- who may ---------------------------------- */

const PROXIED = { 'x-real-ip': HOME };
/** From the home network, from this computer itself, through a proxy that doesn't say for whom, from a web page and from elsewhere. */
const EVERYBODY = [from(HOME), {}, PROXIED, { ...from(HOME), origin: 'http://192.168.1.20:8484' }, from('203.0.113.7')];

test('a server without an account lets nobody ask', async () => {
  setMayAsk(true);
  for (const headers of EVERYBODY) assert.deepEqual(await refusal(port, PAIR, headers), { status: 403, error: 'not_set_up', retryAfter: null });
  setMayAsk(false);
  assert.equal(await word(), 'not_set_up');
});

test('as released nobody may ask, wherever he comes from', async () => {
  await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
  const { setKv } = await import('../src/services/settings.ts');
  setKv('workerComputers', null);
  for (const headers of EVERYBODY) assert.deepEqual(await refusal(port, PAIR, headers), { status: 403, error: 'pairing_off', retryAfter: null });
  setMayAsk(true); // for all tests from here on
  assert.equal(await word(), null);
});

test('only another computer on the home network that comes by itself may ask, and the log says who was refused', async () => {
  const words = await Promise.all(EVERYBODY.map(async (headers) => (await refusal(port, PAIR, headers))?.error ?? null));
  assert.deepEqual(words, [null, 'this_computer', 'proxied', 'web_page', 'not_home']);
  assert.equal(recentLogLines(2000).filter((l) => l.includes('refused at 203.0.113.7: Only computers on the home network')).length, 1);
  // Without the upgrade there is nothing here.
  assert.equal((await app.inject({ url: PAIR, remoteAddress: HOME })).statusCode, 404);
});

/* ------------------------------- until it can be seen ------------------------------- */

test('both sides work out the same six digits, and an administrator can see the request only once the computer has kept its promise', async () => {
  const before = Date.now();
  const line = await offered();
  assert.deepEqual(line.offer, { type: 'offer', v: 1, id: serverId(), name: getBranding().serverName, version: config.version, key: serverKeys().publicKey, nonce: line.offer.nonce, address: line.dialled });
  assert.equal(Buffer.from(line.offer.nonce, 'base64url').length, 32);
  assert.deepEqual(waiting(), []);
  line.open();
  await until('the request', () => waiting().length > 0);
  const [{ id, askedAt, expiresAt, ...request }] = waiting();
  assert.deepEqual(request, {
    name: 'Garage PC', host: 'DESKTOP-7', platform: 'win32', arch: 'x64', version: '1.0.69', publicKey: line.pc.publicKey, code: line.code(), caller: { address: HOME, via: '127.0.0.1', place: 'home' },
  });
  assert.match(request.code, /^\d{6}$/);
  assert.ok(id.length >= 16);
  assert.ok(Date.parse(askedAt) >= before && Date.parse(askedAt) <= Date.now(), askedAt);
  assert.equal(Date.parse(expiresAt) - Date.parse(askedAt), 10 * MINUTE);

  // The oldest first, and each with numbers of its own.
  const second = await waits(OTHER, { name: 'Laptop' });
  assert.deepEqual(waiting().map((w) => [w.name, w.code]), [['Garage PC', line.code()], ['Laptop', second.code()]]);
  assert.notEqual(waiting()[1].id, id);
  assert.notEqual(second.offer.nonce, line.offer.nonce);
  await leaves(line);
  await until('the first request to be gone', () => waiting().length === 1);
  assert.equal(waiting()[0].name, 'Laptop');
});

test('whoever wants to know hears when a request comes and when it goes', async () => {
  const heard: number[] = [];
  const stop = onWaitingChange(() => heard.push(waiting().length));
  const line = await offered();
  assert.deepEqual(heard, []);
  line.open();
  await until('the request', () => heard.length > 0);
  await leaves(line);
  await until('its end', () => heard.length > 1);
  await breakOff(HOME, 1);
  assert.deepEqual(heard, [1, 0], 'nothing of one that nobody could see');
  stop();
  await leaves(await waits());
  await until('the request to be gone', () => !waiting().length);
  assert.deepEqual(heard, [1, 0]);
});

test('names are one line each, and a computer without one has that of its Windows', async () => {
  await waits(HOME, { name: ' Garage\r\n\u202ePC\u200b ', host: 'DESK\nTOP\u2066-7' });
  await waits(OTHER, { name: '\n\u202e', host: 'DESKTOP-8' });
  await waits('192.168.1.7', { name: 'x'.repeat(200), host: undefined });
  assert.deepEqual(waiting().map((w) => [w.name, w.host]), [['Garage PC', 'DESK TOP-7'], ['DESKTOP-8', 'DESKTOP-8'], ['x'.repeat(60), '']]);
});

test('one that has asked is no longer among those that only look for a server', async () => {
  const names = () => askers().map((a) => a.name);
  answerTo(questionBytes({ asker: 'one', name: 'Garage PC' }), HOME);
  answerTo(questionBytes({ asker: 'two', name: 'Laptop' }), HOME);
  const line = await offered();
  assert.deepEqual(names(), ['Laptop', 'Garage PC']);
  line.open();
  await until('the request', () => waiting().length > 0);
  assert.deepEqual(names(), ['Laptop']);
});

/* ------------------------------- what ends it ------------------------------- */

test('what isn\'t understood, or comes in the wrong order, ends the line, and nobody sees a request', async () => {
  const { publicKey, nonce, ask } = computer();
  const open = { type: 'open', nonce: text(nonce) };
  const bad = (o: object) => ({ ...ask(0), ...o });
  for (const [first, code] of [
    ['no JSON', 4000], ['null', 4000], ['5', 4000], [{ type: 'pong' }, 4000], [open, 4000],
    [bad({ v: undefined }), 4000], [bad({ v: '1' }), 4000], [bad({ v: 2 }), 4011], [{ type: 'ask', v: 2, something: 'else' }, 4011],
    [bad({ key: undefined }), 4000], [bad({ key: publicKey.slice(1) }), 4000], [bad({ promise: 'short' }), 4000], [bad({ name: '\n', host: ' ' }), 4000],
    ...['1.0', 'v1.0.69', '1.0.69\n', '1.0.69-', `1.0.69-${'x'.repeat(41)}`, 5].map((version) => [bad({ version }), 4000] as const),
    ...['', 'win 32', 'x'.repeat(17), undefined].flatMap((odd) => [[bad({ platform: odd }), 4000], [bad({ arch: odd }), 4000]] as const),
  ] as const) {
    const line = await lineTo(port, PAIR, from(HOME));
    line.say(first);
    assert.deepEqual([(await line.closed())[0], line.heard], [code, []], JSON.stringify(first));
    ahead += 10 * MINUTE;
  }
  for (const [what, says] of [
    ['a second ask', (line) => line.say(line.pc.ask(line.own))],
    ['a word that nobody has asked for', (line) => line.say({ type: 'pong' })],
    ['another random number', (line) => line.say({ type: 'open', nonce: text(crypto.randomBytes(32)) })],
    ['none', (line) => line.say({ type: 'open' })],
  ] as [string, (line: Awaited<ReturnType<typeof offered>>) => void][]) {
    const line = await offered();
    says(line);
    line.open(); // too late
    assert.deepEqual([(await line.closed())[0], line.heard, waiting()], [4000, [], []], what);
  }
  ahead += 10 * MINUTE;
  for (const [what, says] of [
    ['a second open', (line) => line.open()],
    ['an ask while it waits', (line) => line.say(line.pc.ask(line.own))],
  ] as [string, (line: Awaited<ReturnType<typeof offered>>) => void][]) {
    const line = await waits();
    says(line);
    assert.equal((await line.closed())[0], 4000, what);
    assert.deepEqual([line.heard, waiting()], [[], []], what);
  }
});

test('a version may have a word behind it', async () => {
  await waits(HOME, { version: '1.0.69-beta.1' });
  assert.equal(waiting()[0].version, '1.0.69-beta.1');
});

test('nothing it says is longer than 4 KB', async () => {
  const long = (own: number, bytes: number) => {
    const ask = { ...computer().ask(own), more: '' };
    return JSON.stringify({ ...ask, more: 'x'.repeat(bytes - JSON.stringify(ask).length) });
  };
  const [fits, tooLong] = [await lineTo(port, PAIR, from(HOME)), await lineTo(port, PAIR, from(HOME))];
  fits.say(long(fits.own, 4096));
  await until('the offer', () => fits.heard.length > 0);
  assert.equal(fits.heard[0].type, 'offer');
  tooLong.say(long(tooLong.own, 4097));
  assert.deepEqual([(await tooLong.closed())[0], tooLong.heard], [4000, []]);
});

test('10 s without a word end it at every step, and one that answers goes on waiting', async () => {
  assert.deepEqual([joinLimits.silentMs, joinLimits.pingMs], [10_000, 3000]);
  Object.assign(joinLimits, { silentMs: 1500, pingMs: 300 });
  const at = now();
  const [mute, half, gone, there] = [await lineTo(port, PAIR, from(HOME)), await offered(), await waits(), await waits(OTHER)];
  gone.silent = true;
  for (const [step, line] of Object.entries({ mute, half, gone })) {
    assert.equal((await line.closed())[0], 1006, `${step}: cut`);
    assert.ok(now() - at >= 1500, `${step}: after ${now() - at} ms`);
  }
  assert.deepEqual([mute.pings, half.pings], [0, 0], 'it is asked only while it waits');
  await until('the request of the one that is gone to end', () => waiting().length === 1);
  const { pings } = there;
  await until('more questions', () => there.pings >= pings + 7);
  assert.deepEqual([there.ws.readyState, there.heard, waiting().map((w) => w.caller.address)], [there.ws.OPEN, [], [OTHER]]);
});

test('a request ends after 10 minutes, and the computer hears so', async () => {
  assert.equal(joinLimits.waitingMs, 10 * MINUTE);
  joinLimits.waitingMs = 700;
  const line = await waits();
  assert.equal(waiting().length, 1);
  assert.deepEqual([await line.closed(), line.heard, waiting()], [[1000, 'expired'], [{ type: 'expired' }], []]);
});

test('switched off meanwhile: all that have asked hear so, and one that is about to', async () => {
  const [seen, half, about] = [await waits(), await offered(OTHER), await lineTo(port, PAIR, from(OTHER))];
  try {
    setMayAsk(false);
    assert.deepEqual(waiting(), []);
    about.say(computer().ask(about.own));
    for (const line of [seen, half, about]) assert.deepEqual([await line.closed(), line.heard], [[1000, 'off'], [{ type: 'off' }]]);
    assert.equal(await word(), 'pairing_off');
  } finally {
    setMayAsk(true);
  }
});

test('one that wants to know and fails when it hears keeps nobody waiting: all are told, and their lines are closed', async () => {
  const lines = [await waits(), await waits(OTHER)];
  const heard: number[] = [];
  const stops = [
    onWaitingChange(() => {
      throw new Error('the disk is full');
    }),
    onWaitingChange(() => heard.push(waiting().length)),
  ];
  try {
    setMayAsk(false);
    assert.deepEqual([waiting(), heard], [[], [1, 0]]);
    for (const line of lines) assert.deepEqual([await line.closed(), line.heard], [[1000, 'off'], [{ type: 'off' }]]);
    assert.equal(recentLogLines(2000).filter((l) => l.includes('could not follow: the disk is full')).length, 2);
  } finally {
    for (const stop of stops) stop();
    setMayAsk(true);
  }
});

test('a proxy on the way: one that is believed and names the computer passes it on, another one doesn\'t', async () => {
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
  await leaves(await offered(null));
  const through = await offered(null, {}, await goBetween(port, HOME));
  through.open();
  await until('the request', () => waiting().length > 0);
  assert.deepEqual(waiting()[0].caller, { address: HOME, via: '127.0.0.1', place: 'home' });

  const line = await lineTo(await goBetween(port), PAIR);
  line.say(computer().ask(line.own));
  assert.deepEqual([await line.closed(), line.heard], [[1000, 'proxied'], [{ type: 'refused', why: 'proxied' }]]);
});

/* ---------------------------------- how many ---------------------------------- */

/** Refused with this word, and told to come again in about so many minutes. */
async function tooMany(address: string, error: string, minutes: number) {
  const r = await refused(address);
  assert.deepEqual([r?.status, r?.error], [429, error]);
  assert.ok(r!.retryAfter! <= minutes * 60 && r!.retryAfter! > minutes * 60 - 30, `again after ${r!.retryAfter} s`);
}

test('the limits', () => {
  assert.deepEqual(joinLimits, {
    begun: 20, begunPerAddress: 5, begunUnknownPlace: 10, begunMs: 600_000, waiting: 10, waitingPerAddress: 3, waitingMs: 600_000, silentMs: 10_000, pingMs: 3000, bellMs: 3_600_000, askLineMs: 3_600_000,
  });
});

test('the 4th that waits of an address is one too many', async () => {
  const [first] = [await waits(), await waits(), await waits()];
  await tooMany(HOME, 'too_many_waiting', 10);
  assert.equal(await word(OTHER), null);
  await leaves(first);
  await until('its request to be gone', () => waiting().length === 2);
  assert.equal(await word(), null);
});

test('the 11th that waits in all is one too many', async () => {
  for (let i = 0; i < 9; i++) await waits(`192.168.2.${i % 3}`);
  assert.equal(await word(), null);
  await waits('192.168.2.3');
  await tooMany(HOME, 'too_many_waiting', 10);
});

test('three that wait leave all five places of their address free', async () => {
  for (let i = 0; i < 3; i++) await waits();
  for (let i = 0; i < 5; i++) await lineTo(port, LINK, from(HOME));
  assert.equal((await refusal(port, LINK, from(HOME)))?.error, 'too_many_lines');
});

test('one that has only an offer still has its place among those that haven\'t said who they are', async () => {
  await offered();
  for (let i = 0; i < 4; i++) await lineTo(port, PAIR, from(HOME));
  assert.equal(await word(), 'too_many_lines');
});

test('the 6th that begins from an address in 10 minutes is one too many, also when each breaks off right after the offer', async () => {
  await breakOff(HOME, 1);
  ahead += 4 * MINUTE;
  await breakOff(HOME, 4);
  await tooMany(HOME, 'too_many_begun', 6);
  assert.equal(await word(OTHER), null);
  ahead += 5 * MINUTE;
  await tooMany(HOME, 'too_many_begun', 1);
  ahead += MINUTE;
  await breakOff(HOME, 1); // the first one no longer counts
  await tooMany(HOME, 'too_many_begun', 4);
});

test('one that isn\'t understood has begun as well, and one that never asked hasn\'t', async () => {
  for (let i = 0; i < 6; i++) await leaves(await lineTo(port, PAIR, from(HOME)));
  for (let i = 0; i < 5; i++) {
    const line = await lineTo(port, PAIR, from(HOME));
    line.say({ type: 'ask', v: 2 });
    assert.equal((await line.closed())[0], 4011);
  }
  assert.equal(await word(), 'too_many_begun');
});

test('the 21st that begins in all is one too many', async () => {
  for (let i = 0; i < 4; i++) await breakOff(`192.168.2.${i}`, i === 3 ? 4 : 5);
  assert.equal(await word(), null);
  await breakOff('192.168.2.3', 1);
  await tooMany(HOME, 'too_many_begun', 10);
});

test('the IPv6 addresses of one network count as one', async () => {
  for (let i = 1; i <= 5; i++) await breakOff(`fd00:1:2:3::${i}`, 1);
  assert.deepEqual([await word('fd00:1:2:3:aaaa::6'), await word('fd00:1:2:4::1')], ['too_many_begun', null]);
});

test('in a container, where a whole house can have one address, 10 may begin from there', async () => {
  runsIn.container = true;
  await breakOff(HOME, 9);
  const tenth = await waits();
  assert.equal(waiting()[0].caller.place, 'unknown');
  await leaves(tenth);
  await tooMany(HOME, 'too_many_begun', 10);
});

test('lines that were let in at the same time are counted once more when they ask, and when they are to be seen', async () => {
  const say = async (line: Line) => {
    line.say(computer().ask(line.own));
    await until('an answer', () => line.heard.length > 0);
    return line.heard[0];
  };
  const [one, two] = [await lineTo(port, PAIR, from(HOME)), await lineTo(port, PAIR, from(HOME))];
  await breakOff(HOME, 4);
  assert.equal((await say(one)).type, 'offer');
  const { retryAfter, ...no } = await say(two);
  assert.deepEqual([no, (await two.closed())], [{ type: 'refused', why: 'too_many_begun' }, [1000, 'too_many_begun']]);
  assert.ok(retryAfter > 9 * 60 && retryAfter <= 10 * 60, `again after ${retryAfter} s`);

  const early = await lineTo(port, PAIR, from(OTHER));
  const four = [await offered(OTHER), await offered(OTHER), await offered(OTHER), await offered(OTHER)];
  for (const line of four) {
    line.open();
    await until('an answer', () => line.heard.length > 0);
  }
  assert.deepEqual(four.map((line) => line.heard[0].why ?? line.heard[0].type), ['waiting', 'waiting', 'waiting', 'too_many_waiting']);
  assert.equal((await four[3].closed())[0], 1000);
  assert.equal((await say(early)).why, 'too_many_waiting');
  assert.equal(waiting().length, 3);
});
