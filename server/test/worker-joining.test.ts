// A computer asks to join (/workers/pair): who may, how many at a time, what the two say to each other until an administrator can see the request, what comes of
// his answer, and what the computer is told from then on. The lines are real ones, and a test plays the computer at the other end. They come from this
// computer; X-Forwarded-For stands for where they come from.
import { test, after, afterEach, mock, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { ComputersAsking, JoinRequest, TranscodeWorkerInfo, UseIt } from '@mediamax/shared';

const { buildApp } = await import('../src/app.ts');
const { createApiKey, createUser, getUser, issueToken, updateMe, updateUser } = await import('../src/services/auth.ts');
const { getBranding, updateBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { listNotifications } = await import('../src/services/notifications.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { getKv, getSettings, serverId, updateSettings } = await import('../src/services/settings.ts');
const { chooseMachine } = await import('../src/services/transcoder.ts');
const { approve, joinLimits, mayAsk, onWaitingChange, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { approvedComputers, serverKeys, standing } = await import('../src/services/workers/computers.ts');
const { aboutOf } = await import('../src/services/workers/about.ts');
const { setUse, useOf } = await import('../src/services/workers/helpers.ts');
const { codeOf, newKeys, openSays, promiseOf, signed, workerSays } = await import('../src/services/workers/proof.ts');
const { answerTo, askers, forgetAsker } = await import('../src/services/workers/searchAnswer.ts');
const { questionBytes } = await import('../src/services/workers/searchFormat.ts');
const reg = await import('../src/services/workers/registry.ts');
const { giveTicket } = await import('../src/services/workers/tickets.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { FULL_HD, card, entriesOf, helper, processor, report, takesPlace, thisServer } = await import('./computers.ts');
const { sleep, until } = await import('./film-fake.ts');
const { goBetween, greets, lineTo, refusal, runsIn, saysHello } = await import('./worker-callers.ts');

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
type Keys = ReturnType<typeof newKeys>;
/** A computer with its keys and its random number, and what it says with them. `o`: what it says otherwise; `keys`: those that it has already. */
function computer({ keys = newKeys(), ...o }: { keys?: Keys } & Record<string, unknown> = {}) {
  const { publicKey } = keys;
  const worker = Buffer.from(publicKey, 'base64url');
  const nonce = crypto.randomBytes(32);
  const ask = (own: number) => ({
    type: 'ask', v: 1, name: 'Garage PC', host: 'DESKTOP-7', version: '1.0.69', platform: 'win32', arch: 'x64', port: own, key: publicKey, promise: text(promiseOf(worker, nonce)), ...o,
  });
  return { keys, publicKey, worker, nonce, ask };
}

/** It has said `ask`, and has the server's offer. */
async function offered(address: string | null = HOME, o: object = {}, at = port) {
  const line = await lineTo(at, PAIR, address === null ? {} : from(address));
  const pc = computer(o);
  line.say(pc.ask(line.own));
  await until('the offer', () => line.heard.length > 0);
  const [offer] = line.heard.splice(0);
  assert.equal(offer.type, 'offer', JSON.stringify(offer));
  const talk = { serverId: offer.id, server: Buffer.from(offer.key, 'base64url'), worker: pc.worker, workerNonce: pc.nonce, serverNonce: Buffer.from(offer.nonce, 'base64url'), address: offer.address };
  const open = (more: object = {}) => line.say({ type: 'open', nonce: text(pc.nonce), proof: signed(openSays(talk), pc.keys.privateKey), ...more });
  /** The six digits that it shows. */
  const code = () => codeOf(talk);
  return Object.assign(line, { pc, offer, talk, open, code });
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

test('as released a computer may ask, and its request appears in Admin; switched off nobody may, wherever he comes from', async () => {
  await people();
  const { setKv } = await import('../src/services/settings.ts');
  setKv('workerComputers', null);
  const line = await waits();
  const { out, mayAsk: may, requests } = await shown();
  assert.deepEqual([out, may, requests.map(({ name, code }) => [name, code])], [true, true, [['Garage PC', line.code()]]]);

  setMayAsk(false);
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
    ['another random number', (line) => line.open({ nonce: text(crypto.randomBytes(32)) })],
    ['none', (line) => line.open({ nonce: undefined })],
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

/** What a computer says first, made so long. */
const long = (own: number, bytes: number) => {
  const ask = { ...computer().ask(own), more: '' };
  return JSON.stringify({ ...ask, more: 'x'.repeat(bytes - JSON.stringify(ask).length) });
};

test('nothing it says is longer than 4 KB', async () => {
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

test('one that is refused because somebody has passed it on without a word has begun as well', async () => {
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
  const between = await goBetween(port);
  for (let i = 0; i < 5; i++) {
    const line = await lineTo(between, PAIR);
    line.say(computer().ask(line.own));
    assert.equal((await line.closed())[1], 'proxied');
  }
  assert.equal((await refusal(between, PAIR))?.error, 'too_many_begun');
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

test('one that asks in more than 4 KB has begun as well', async () => {
  for (let i = 0; i < 5; i++) {
    const line = await lineTo(port, PAIR, from(HOME));
    line.say(long(line.own, 4097));
    assert.deepEqual([(await line.closed())[0], line.heard], [4000, []]);
  }
  await tooMany(HOME, 'too_many_begun', 10);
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

/* ------------------------------ an administrator answers ------------------------------ */

type Headers = Record<string, string>;
/** Those who answer, made when they are needed first: the first test wants a server without an account. */
const makePeople = async () => {
  const signedIn = (userId: string): Headers => ({ authorization: `Bearer ${issueToken(userId, { deviceId: `joins-${userId}` }).token}` });
  const admin = await createUser({ username: 'joins-ana', displayName: 'Ana', password: 'pw-123456', isAdmin: true });
  const viewer = await createUser({ username: 'joins-ben', password: 'pw-123456' });
  return { admin, viewer, ana: signedIn(admin.id), ben: signedIn(viewer.id), key: { 'x-api-key': createApiKey(admin.id, 'ha').key } };
};
let made: ReturnType<typeof makePeople> | undefined;
const people = () => (made ??= makePeople());

async function call(who: Headers, method: 'GET' | 'PUT' | 'POST', way = '', payload?: object) {
  const r = await app.inject({ method, url: `/api/v1/admin/workers/asking${way}`, headers: who, ...(payload ? { payload } : {}) });
  return { status: r.statusCode, body: r.json() };
}
/** What Admin shows of those that ask. */
const shown = async (): Promise<ComputersAsking> => {
  const { status, body } = await call((await people()).ana, 'GET');
  assert.equal(status, 200);
  return body;
};
const requestOf = async (line: { code(): string }): Promise<JoinRequest> => (await shown()).requests.find((r) => r.code === line.code())!;
/** Ana presses the button: the status, with the server's own word when it refuses. */
async function presses(id: string, button: 'approve' | 'decline') {
  const { status, body } = await call((await people()).ana, 'POST', `/${id}/${button}`);
  return status === 200 ? '200' : `${status} ${body.error}`;
}
/** Ana approves the one with this code. It is there until the end of the test. */
async function approves(t: TestContext, line: Awaited<ReturnType<typeof waits>>): Promise<TranscodeWorkerInfo> {
  const { status, body } = await call((await people()).ana, 'POST', `/${(await requestOf(line)).id}/approve`);
  assert.equal(status, 200, JSON.stringify(body));
  t.after(() => void reg.deleteWorker(body.id));
  return body;
}
const activity = (type: string) => db.all<{ user_name: string | null; message: string }>('SELECT * FROM activity WHERE type = ? ORDER BY id', type).map((l) => [l.user_name, l.message]);

test('only an administrator sees who asks and answers, and Approve needs one who has signed in on a device', async (t) => {
  const line = await waits();
  const [{ id }] = waiting();
  const { ana, ben, key } = await people();
  const ways = [['GET', ''], ['PUT', '', { mayAsk: false }], ['POST', `/${id}/approve`], ['POST', `/${id}/decline`]] as const;
  for (const [method, way, payload] of ways) {
    assert.equal((await call({}, method, way, payload)).status, 401, `${method} ${way}`);
    assert.deepEqual([(await call(ben, method, way, payload)).status, mayAsk()], [403, true], `${method} ${way}`);
  }
  const refusedKey = await call(key, 'POST', `/${id}/approve`);
  assert.deepEqual([refusedKey.status, refusedKey.body.error], [403, 'api_key_not_allowed']);
  assert.deepEqual([(await call(key, 'GET')).body.requests.map((r: JoinRequest) => r.id), line.heard, approvedComputers()], [[id], [], []], 'the request stays');
  const { status, body } = await call(ana, 'POST', `/${id}/approve`);
  t.after(() => void reg.deleteWorker(body.id));
  assert.equal(status, 200);
});

test('Admin shows the request with the code that the computer shows, and where it comes from', async () => {
  forgetAsker(HOME, 'Laptop'); // (from a test before)
  assert.deepEqual(await shown(), { out: true, mayAsk: true, requests: [], seen: [], limited: [], download: null });
  const line = await waits();
  const second = await waits(OTHER, { name: 'Laptop', host: 'LAPTOP-1' });
  const { requests } = await shown();
  const [{ id, askedAt, expiresAt }] = waiting();
  assert.deepEqual(requests[0], {
    id, name: 'Garage PC', host: 'DESKTOP-7', platform: 'win32', arch: 'x64', version: '1.0.69', address: HOME, via: '127.0.0.1', place: 'home', code: line.code(), askedAt, expiresAt,
    before: null, helpsAlready: null, namesake: false,
  });
  assert.deepEqual(requests.map((r) => r.code), [line.code(), second.code()], 'the oldest first');
});

test('those that only look for a server are named, but not one that waits already and goes on looking', async () => {
  forgetAsker(HOME, 'Laptop'); // (from a test before)
  answerTo(questionBytes({ asker: 'three', name: 'Garage PC' }), HOME);
  answerTo(questionBytes({ asker: 'four', name: 'Attic PC' }), OTHER);
  await waits();
  answerTo(questionBytes({ asker: 'three', name: 'Garage PC' }), HOME);
  answerTo(questionBytes({ asker: 'three', name: 'Garage PC' }), '192.168.7.5'); // by its other network card
  assert.ok(askers().some((a) => a.name === 'Garage PC'), 'it has looked again');
  const { seen } = await shown();
  assert.deepEqual(seen.map(({ name, address }) => [name, address]), [['Attic PC', OTHER]]);
  assert.ok(Math.abs(Date.parse(seen[0].at) - Date.now()) < MINUTE);
});

test('approved: the computer is stored first and then hears so, once, and its line ends', async (t) => {
  const line = await waits();
  const { id } = await requestOf(line);
  const { admin } = await people();
  const heard: [number, string][] = [];
  t.after(onWaitingChange(() => heard.push([waiting().length, standing(line.pc.publicKey)])));
  const pc = await approves(t, line);
  assert.deepEqual([pc.name, pc.paired, pc.use, pc.state, pc.report], ['Garage PC', 'approved', 'auto', 'testing', null]);
  assert.deepEqual([await line.closed(), line.heard], [[1000, 'approved'], [{ type: 'approved', workerId: pc.id, name: 'Garage PC' }]]);
  assert.deepEqual([heard, waiting()], [[[0, 'known']], []]);
  assert.deepEqual(approvedComputers().map((c) => [c.id, c.publicKey, c.approvedBy]), [[pc.id, line.pc.publicKey, admin.id]]);
  assert.deepEqual(activity('worker.approve').at(-1), ['Ana', 'Ana approved the computer Garage PC']);

  const before = activity('worker.approve').length;
  assert.deepEqual([await presses(id, 'approve'), await presses(id, 'decline'), await presses('nobody', 'approve'), await presses('nobody', 'decline')], ['409 request_approved', '409 request_approved', '404 request_unknown', '404 request_unknown']);
  assert.deepEqual([reg.listWorkers().length, activity('worker.approve').length], [1, before]);
});

test('declined: the computer hears so, and nothing is stored', async () => {
  const line = await waits();
  const { id } = await requestOf(line);
  assert.equal(await presses(id, 'decline'), '200');
  assert.deepEqual([await line.closed(), line.heard, waiting()], [[1000, 'declined'], [{ type: 'declined' }], []]);
  assert.deepEqual([standing(line.pc.publicKey), reg.listWorkers()], ['unknown', []]);
  assert.deepEqual(activity('worker.decline'), [['Ana', 'Ana declined the computer Garage PC']]);
  assert.deepEqual([await presses(id, 'approve'), await presses(id, 'decline')], ['410 request_gone', '410 request_gone']);
});

test('a computer that is gone can\'t be approved any more, not even while its line is just being closed', async () => {
  const line = await waits();
  const { id } = await requestOf(line);
  await leaves(line);
  await until('the request to be gone', () => !waiting().length);
  assert.deepEqual([await presses(id, 'approve'), await presses(id, 'decline')], ['410 request_gone', '410 request_gone']);

  const closing = await waits();
  const request = await requestOf(closing);
  const [end] = [...app.websocketServer.clients];
  end.close();
  assert.equal(waiting().length, 1, 'its end isn\'t known yet');
  const { admin } = await people();
  assert.throws(() => approve(request.id, admin), { statusCode: 410, code: 'request_gone' });
  assert.deepEqual(reg.listWorkers(), []);
});

test('two that ask by one name: the one that is meant gets in, and the other goes on waiting', async (t) => {
  const [first, second] = [await waits(HOME, { name: 'Laptop', host: 'A' }), await waits(OTHER, { name: 'Laptop', host: 'B' })];
  assert.equal((await approves(t, second)).name, 'Laptop');
  assert.equal((await second.closed())[1], 'approved');
  assert.deepEqual([standing(second.pc.publicKey), standing(first.pc.publicKey)], ['known', 'unknown']);
  assert.deepEqual([waiting().map((w) => w.code), first.heard, first.ws.readyState], [[first.code()], [], first.ws.OPEN]);
  assert.equal((await approves(t, first)).name, 'Laptop (2)');
  await until('the word', () => first.heard.length > 0);
  assert.equal(first.heard[0].name, 'Laptop (2)');
});

test('the disk is full at Approve: nobody has said yes, the request waits on, and it can be approved later', async (t) => {
  const line = await waits();
  const { id } = await requestOf(line);
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'approvedComputers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  const thereIsRoom = () => db.exec('DROP TRIGGER IF EXISTS disk_full');
  t.after(thereIsRoom);
  assert.match(await presses(id, 'approve'), /^50/);
  assert.deepEqual([line.heard, waiting().map((w) => w.id)], [[], [id]]);
  thereIsRoom();
  await approves(t, line);
});

test('Activity can\'t say that a computer was approved: it is in all the same, whoever pressed the button gets it, and the log says so', async (t) => {
  const line = await waits();
  const { id } = await requestOf(line);
  db.exec("CREATE TRIGGER no_activity BEFORE INSERT ON activity WHEN NEW.type = 'worker.approve' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  t.after(() => {
    db.exec('DROP TRIGGER IF EXISTS no_activity');
    for (const c of approvedComputers()) reg.deleteWorker(c.id);
  });
  const pc = await approves(t, line);
  assert.deepEqual([pc.name, pc.paired, standing(line.pc.publicKey)], ['Garage PC', 'approved', 'known']);
  assert.deepEqual([await line.closed(), await presses(id, 'approve')], [[1000, 'approved'], '409 request_approved']);
  assert.equal(recentLogLines(2000).filter((l) => l.includes('Garage PC was approved, and Activity could not say so: ') && l.includes('disk is full')).length, 1);
});

/* ------------------------------ one that is known already ------------------------------ */

test('a request comes about only when the computer has signed what was said on this line with the private half of its key', async (t) => {
  const line = await waits();
  const pc = await approves(t, line);
  setUse(pc.id, 'never');
  const { publicKey, keys } = line.pc;
  const others = newKeys();
  for (const [what, proof] of [
    ['nothing', () => undefined],
    ['no signature', () => 'x'.repeat(86)],
    ['that of another key', ({ talk }) => signed(openSays(talk), others.privateKey)],
    ['what was said on another line', () => signed(openSays(line.talk), keys.privateKey)],
    ['for another server', ({ talk }) => signed(openSays({ ...talk, serverId: 'another' }), keys.privateKey)],
    ['the proof of a line on which it helps', ({ talk }) => signed(workerSays(talk, ''), keys.privateKey)],
  ] as [string, (line: Awaited<ReturnType<typeof offered>>) => string | undefined][]) {
    const asks = await offered(HOME, { keys: { publicKey, privateKey: others.privateKey }, name: 'Workshop PC' });
    asks.open({ proof: proof(asks) });
    assert.deepEqual([(await asks.closed())[0], asks.heard, waiting()], [4000, [], []], what);
    ahead += 10 * MINUTE;
  }
  assert.deepEqual(reg.listWorkers().map(({ id, name, use }) => [id, name, use]), [[pc.id, 'Garage PC', 'never']]);
});

test('a computer that was approved before stays the same one, with what is chosen for it, and the request says by which name it is known', async (t) => {
  const line = await waits();
  const pc = await approves(t, line);
  reg.saveReport(pc.id, reg.normaliseReport(report([processor({ fullHd: 3 })]))!);
  for (const [chosen, then] of [['busy', 'busy'], ['auto', 'auto'], ['never', 'auto']] as [UseIt, UseIt][]) {
    setUse(pc.id, chosen);
    const again = await waits(HOME, { keys: line.pc.keys, name: 'Workshop PC' });
    assert.equal((await requestOf(again)).before, reg.workerName(pc.id));
    const { id, name, use, processor: its } = await approves(t, again);
    assert.deepEqual([id, name, use, its?.fullHd, reg.listWorkers().length], [pc.id, 'Workshop PC', then, 3, 1], chosen);
    ahead += 10 * MINUTE;
  }
});

/** What `helper` says of its computer (computers.ts), as the program there says it when it asks. */
const SAME_PC = { name: 'Shed PC', host: 'pc', platform: 'linux' };
/** Who gets the next film. */
const nextFilm = () => chooseMachine('the next film', FULL_HD)!.chain[0].workerId;

for (const [how, before, then] of [
  ['connected', 'busy', 'busy'], ['connected', 'auto', 'auto'], ['connected', undefined, 'auto'], ['away', 'busy', 'busy'], ['connected and Never', 'never', 'auto'],
] as [string, UseIt | undefined, UseIt][]) {
  test(`a PC that helps already, started by command (${how}, ${before ?? 'nothing chosen'}): after Approve only the app gets films, and what was chosen counts for it`, async (t) => {
    thisServer(t, [processor({ fullHd: 1 })]);
    const old = helper(t, 'Shed PC', [card({ fullHd: 20 })], { use: before });
    if (before === 'auto') assert.equal(nextFilm(), old.id);
    if (how === 'away') old.leaves();
    const line = await waits(HOME, SAME_PC);
    const { helpsAlready, namesake } = await requestOf(line);
    assert.deepEqual([helpsAlready, namesake], ['Shed PC', false]);
    const pc = await approves(t, line);
    assert.deepEqual([pc.name, pc.use, useOf(pc.id), useOf(old.id)], ['Shed PC (2)', then, then, 'never']);
    assert.equal(reg.workerName(old.id), 'Shed PC');

    // Both programs run there for a while.
    if (how === 'away') old.comes();
    reg.saveReport(pc.id, reg.normaliseReport(report([card({ fullHd: 10 })]))!);
    const { ws } = await connects(line.pc.keys);
    assert.equal(nextFilm(), pc.id);
    ws.close();
  });
}

test('a PC that is approved already and helps by command as well: approved again it keeps what was chosen for it, and the entry by command is never to help', async (t) => {
  const line = await waits(HOME, SAME_PC);
  const pc = await approves(t, line);
  const old = helper(t, 'By command', [processor()], { use: 'busy' });
  const again = await waits(HOME, { ...SAME_PC, keys: line.pc.keys });
  const { before, helpsAlready } = await requestOf(again);
  assert.deepEqual([before, helpsAlready, useOf(pc.id)], ['Shed PC', 'By command', 'auto']);
  const { id, use } = await approves(t, again);
  assert.deepEqual([id, use, useOf(pc.id), useOf(old.id)], [pc.id, 'auto', 'auto', 'never']);
});

test('in Advanced mode the app\'s devices get entries of their own beside those of the command, which stay on the list as they are and get no films any more', async (t) => {
  const old = helper(t, 'Shed PC', [card({ fullHd: 20 })]);
  thisServer(t, [processor({ fullHd: 1 })], {
    mode: 'advanced', targets: [{ id: 'old', enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:1', workerId: old.id, maxJobs: 2 }, { id: 'here', enabled: true, hwAccel: 'none' }],
  });
  const targets = () => getSettings().transcoding.targets!;
  const before = targets();
  assert.equal(nextFilm(), old.id);
  const line = await waits(HOME, SAME_PC);
  const pc = await approves(t, line);
  assert.deepEqual(targets(), before, 'nothing is known of its devices yet');
  const link = await connects(line.pc.keys);
  const r = await app.inject({
    method: 'POST', url: '/api/v1/workers/report', headers: { ...from(HOME), 'x-worker-ticket': giveTicket(pc.id, 'report') }, payload: { report: report([card({ fullHd: 20 }), processor()]) },
  });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(targets().slice(0, 2), before);
  assert.deepEqual(targets().slice(2).map((x) => [x.workerId, x.hwAccel, x.maxJobs]), [[pc.id, 'nvenc', undefined], [pc.id, 'none', undefined]]);
  updateSettings({ transcoding: { ...getSettings().transcoding, targets: targets().filter((x) => x.id !== 'here') } });
  assert.equal(nextFilm(), pc.id);
  link.ws.close();
});

test('approved once more in Advanced mode: a device of it that isn\'t on the list yet comes in, and one that was taken out doesn\'t', async (t) => {
  thisServer(t, [processor()], { mode: 'advanced', targets: [] });
  const line = await waits();
  const pc = await approves(t, line);
  const its = () => getSettings().transcoding.targets!.map((x) => x.hwAccel);
  reg.saveReport(pc.id, reg.normaliseReport(report([processor()]))!);
  await approves(t, await waits(HOME, { keys: line.pc.keys }));
  assert.deepEqual(its(), ['none']);
  updateSettings({ transcoding: { ...getSettings().transcoding, targets: [] } });
  reg.saveReport(pc.id, reg.normaliseReport(report([processor(), card()]))!);
  await approves(t, await waits(HOME, { keys: line.pc.keys }));
  assert.deepEqual(its(), ['nvenc']);
});

test('the disk is full when the app takes the place of the command: neither has changed', async (t) => {
  const old = helper(t, 'Shed PC', [processor()], { use: 'busy' });
  const line = await waits(HOME, SAME_PC);
  const { id } = await requestOf(line);
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'workerComputers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  // (Dropped at once: `old` is removed after the test, and that is stored in the same place.)
  const answer = await presses(id, 'approve').finally(() => db.exec('DROP TRIGGER disk_full'));
  assert.match(answer, /^50/);
  assert.deepEqual([useOf(old.id), standing(line.pc.publicKey), waiting().length], ['busy', 'unknown', 1]);
});

test('another computer of that name, or one of which nobody knows where it is, is only a namesake: it keeps what is chosen for it', async (t) => {
  const old = helper(t, 'Shed PC', [processor()], { use: 'busy' });
  const elsewhere = await waits(OTHER, SAME_PC);
  const { helpsAlready, namesake } = await requestOf(elsewhere);
  assert.deepEqual([helpsAlready, namesake], [null, true]);
  const pc = await approves(t, elsewhere);
  assert.deepEqual([pc.use, useOf(old.id)], ['auto', 'busy']);

  // From the same address, but another system or another name there; and one that says no name.
  for (const o of [{ platform: 'win32' }, { host: 'pc2' }, { host: '' }]) {
    const other = await waits(HOME, { ...SAME_PC, ...o });
    const request = await requestOf(other);
    assert.deepEqual([request.helpsAlready, request.namesake], [null, false], JSON.stringify(o));
    await leaves(other);
  }

  // Paired by the command, and not there since this server started: where it was isn't stored.
  old.isRemoved();
  const { worker: { id } } = reg.createWorker('Attic PC');
  t.after(() => void reg.deleteWorker(id));
  const row = getKv<{ id: string }[]>('transcodeWorkers', []);
  const { setKv } = await import('../src/services/settings.ts');
  setKv('transcodeWorkers', row.map((r) => (r.id === id ? { ...r, hello: { type: 'hello', version: '1.0.67', host: 'attic', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://x' } } : r)));
  setUse(id, 'busy');
  const request = await requestOf(await waits(HOME, { ...SAME_PC, host: 'attic' }));
  assert.deepEqual([request.helpsAlready, request.namesake, useOf(id)], [null, true, 'busy']);
});

/* ------------------------------ who is told ------------------------------ */

const HOUR = 60 * MINUTE;

test('administrators have one line in the bell in an hour, which names the place and never the code, and Activity one for each address', async () => {
  const { admin, viewer } = await people();
  const [profile, gone] = [await createProfile(admin, admin.id, { displayName: 'Ana at work' }), await createUser({ username: 'joins-cat', password: 'pw-123456', isAdmin: true })];
  await updateUser(gone.id, { disabled: true }, admin.id);
  const second = await createUser({ username: 'joins-dora', password: 'pw-123456', isAdmin: true });
  const off = { newEpisodes: false, newMovies: false, newShows: false, newMusic: false, newBooks: false, requests: false, issues: false };
  await updateMe(second.id, { preferences: { notifications: off } });
  ahead += HOUR;
  const bell = (id: string) => listNotifications(getUser(id)).items.filter((n) => n.kind === 'computer');
  const lines = () => [admin, second].map(({ id }) => bell(id).length);
  const [[before], asked] = [lines(), activity('worker.ask').length];
  const newLines = () => activity('worker.ask').slice(asked);

  const first = await waits(HOME, { name: 'Garage\r\nPC' });
  assert.deepEqual(lines(), [before + 1, 1]);
  const [{ title, body, link, itemId }] = bell(admin.id);
  assert.deepEqual([title, body, link, itemId], ['Garage PC wants to help convert films', 'Approve it in Admin → Overview, in a browser or in the newest app.', '/admin', null]);
  assert.ok(!JSON.stringify(db.all('SELECT * FROM notifications')).includes(first.code()));
  assert.deepEqual([profile.id, gone.id, viewer.id].map((id) => bell(id).length), [0, 0, 0]);
  assert.deepEqual(newLines(), [[null, `Garage PC asks to help convert films, from ${HOME}`]]);

  ahead += 50 * MINUTE;
  await waits(HOME);
  await waits(OTHER, { name: 'Laptop' });
  assert.deepEqual([lines(), newLines().slice(1)], [[before + 1, 1], [[null, `Laptop asks to help convert films, from ${OTHER}`]]]);
  ahead += 10 * MINUTE;
  await waits(HOME);
  assert.deepEqual([lines(), newLines().length], [[before + 2, 2], 3]);
});

test('that nobody can be told of a request doesn\'t end it: the log says so', async (t) => {
  ahead += HOUR;
  db.exec("CREATE TRIGGER no_activity BEFORE INSERT ON activity WHEN NEW.type = 'worker.ask' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  t.after(() => db.exec('DROP TRIGGER IF EXISTS no_activity'));
  await waits();
  assert.equal((await shown()).requests.length, 1);
  assert.equal(recentLogLines(2000).filter((l) => l.includes('could not be told of it: ') && l.includes('disk is full')).length, 1);
});

test('when one administrator can\'t be told, all others have their one line in the hour, and Activity has its own', async (t) => {
  const { admin } = await people();
  const [eva, finn] = [await createUser({ username: 'joins-eva', password: 'pw-123456', isAdmin: true }), await createUser({ username: 'joins-finn', password: 'pw-123456', isAdmin: true })];
  ahead += HOUR;
  const fails = (when: string) => db.exec(`CREATE TRIGGER no_bell BEFORE INSERT ON notifications WHEN ${when} BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END`);
  const thereIsRoom = () => db.exec('DROP TRIGGER IF EXISTS no_bell');
  t.after(thereIsRoom);
  const lines = () => [admin, eva, finn].map(({ id }) => listNotifications(getUser(id)).items.filter((n) => n.kind === 'computer').length);
  const [[before], asked] = [lines(), activity('worker.ask').length];
  const asks = () => activity('worker.ask').length - asked;

  fails('1');
  await waits(HOME);
  assert.deepEqual([lines(), asks()], [[before, 0, 0], 1], 'nobody has a line, so the next request tries again');
  thereIsRoom();
  fails(`NEW.user_id = '${eva.id}'`);
  await waits(OTHER);
  assert.deepEqual([lines(), asks()], [[before + 1, 0, 1], 2]);
  await waits('192.168.1.7');
  assert.deepEqual([lines(), asks()], [[before + 1, 0, 1], 3], 'no second line within the hour');
});

test('who has met a limit in the last 10 minutes is named, with how often', async () => {
  await breakOff(HOME, 5);
  assert.deepEqual((await shown()).limited, []);
  await tooMany(HOME, 'too_many_begun', 10);
  await tooMany(HOME, 'too_many_begun', 10);
  ahead += 6 * MINUTE;
  for (let i = 0; i < 3; i++) await waits(OTHER);
  await tooMany(OTHER, 'too_many_waiting', 10);
  const named = async () => (await shown()).limited.map(({ address, count }) => [address, count]);
  assert.deepEqual(await named(), [[OTHER, 1], [HOME, 2]], 'the last one first');
  assert.ok(Math.abs(Date.parse((await shown()).limited[0].at) - Date.now()) < MINUTE);
  ahead += 4 * MINUTE;
  assert.deepEqual(await named(), [[OTHER, 1]]);
  ahead += 6 * MINUTE;
  assert.deepEqual(await named(), []);
});

test('of one that goes on trying only what lies within the last 10 minutes is counted', async () => {
  const counted = async () => (await shown()).limited.map(({ address, count }) => [address, count]);
  await breakOff(HOME, 5);
  for (let i = 0; i < 2; i++) await tooMany(HOME, 'too_many_begun', 10);
  ahead += 6 * MINUTE;
  await tooMany(HOME, 'too_many_begun', 4);
  assert.deepEqual(await counted(), [[HOME, 3]]);
  ahead += 5 * MINUTE;
  assert.deepEqual(await counted(), [[HOME, 1]]);
  ahead += 5 * MINUTE;
  assert.deepEqual(await counted(), []);
});

test('one that is told on its open line that there are too many has met a limit too, and only the last ten are named', async () => {
  const [one, two] = [await lineTo(port, PAIR, from(HOME)), await lineTo(port, PAIR, from(HOME))];
  await breakOff(HOME, 4);
  for (const line of [one, two]) {
    line.say(computer().ask(line.own));
    await until('an answer', () => line.heard.length > 0);
  }
  const named = async () => (await shown()).limited.map(({ address }) => address);
  assert.deepEqual(await named(), [HOME]);
  const others = Array.from({ length: 11 }, (_, i) => `192.168.3.${i}`);
  joinLimits.begun = 0;
  for (const address of others) assert.equal(await word(address), 'too_many_begun');
  assert.deepEqual(await named(), others.slice(1).reverse());
});

test('whether new computers may ask is switched in Admin, and Activity says who has done it', async (t) => {
  const { ana } = await people();
  t.after(() => setMayAsk(true));
  const line = await waits();
  for (const wrong of [undefined, {}, { mayAsk: 'no' }]) assert.equal((await call(ana, 'PUT', '', wrong)).status, 400);
  assert.equal(line.heard.length, 0);
  const off = await call(ana, 'PUT', '', { mayAsk: false });
  assert.deepEqual([off.status, off.body.mayAsk, off.body.requests, mayAsk()], [200, false, [], false]);
  assert.deepEqual([await line.closed(), await word()], [[1000, 'off'], 'pairing_off']);
  await call(ana, 'PUT', '', { mayAsk: false });
  assert.equal((await call(ana, 'PUT', '', { mayAsk: true })).body.mayAsk, true);
  assert.deepEqual(activity('worker.asking'), [['Ana', 'Ana no longer lets new computers ask to join'], ['Ana', 'Ana lets new computers ask to join']]);
});

test('what is chosen is stored also when it is what counts anyway: it still counts should a later version do otherwise by itself', async (t) => {
  const { setKv } = await import('../src/services/settings.ts');
  t.after(() => setMayAsk(true));
  setKv('workerComputers', null);
  assert.equal(mayAsk(), true);
  await call((await people()).ana, 'PUT', '', { mayAsk: true });
  assert.equal(getKv<{ mayAsk?: boolean }>('workerComputers', {}).mayAsk, true);
});

/* ------------------------------ what an approved computer is told ------------------------------ */

/** An approved computer is there, on a line of its own. */
async function connects(keys: Keys) {
  const line = await lineTo(port, LINK, from(HOME));
  const types: string[] = [];
  line.ws.on('message', (m) => types.push(JSON.parse(String(m)).type));
  saysHello(await greets(line, keys), keys, 'start-1');
  await until('what it is told', () => line.abouts.length > 0);
  return Object.assign(line, { types });
}
/** Approved without a request. */
function approved(t: TestContext, name = 'Garage PC') {
  const keys = newKeys();
  const { id } = reg.approveComputer({ name, publicKey: keys.publicKey, approvedBy: 'admin' });
  t.after(() => void reg.deleteWorker(id));
  return { id, keys };
}

test('an approved computer is told its name, the server\'s and how many films it has, after the welcome and whenever that has changed', async (t) => {
  thisServer(t, [processor()]);
  const serverName = getBranding().serverName;
  t.after(() => updateBranding({ serverName }));
  const pc = approved(t);
  reg.saveReport(pc.id, reg.normaliseReport(report([processor()]))!);
  const line = await connects(pc.keys);
  const told = { type: 'about', name: 'Garage PC', server: serverName, version: config.version, films: 0, othersHaveCard: false, update: null };
  assert.deepEqual([line.types, line.abouts], [['server', 'welcome', 'about'], [told]]);

  /** It is told exactly this next, within 2 s. */
  const hears = async (what: string, news: object) => {
    const [at, n] = [now(), line.abouts.length];
    await until(what, () => line.abouts.length > n);
    assert.ok(now() - at <= 2000, `${what}: after ${now() - at} ms`);
    Object.assign(told, news);
    assert.deepEqual(line.abouts.slice(n), [told], what);
  };
  const [entry] = entriesOf(reg.workerReport(pc.id)!, pc.id);
  takesPlace(t, entry);
  await hears('one film', { films: 1 });
  takesPlace(t, entry);
  await hears('two films', { films: 2 });
  reg.renameWorker(pc.id, 'Workshop PC');
  await hears('its new name', { name: 'Workshop PC' });
  updateBranding({ serverName: 'Vibe upstairs' });
  await hears('the server\'s new name', { server: 'Vibe upstairs' });
  await sleep(1500);
  assert.equal(line.abouts.length, 5, 'nothing while nothing is new');
});

test('for what a computer is told at each look no stored report is read, and its name is the one that it has now', (t) => {
  const { id, keys } = approved(t);
  const name = () => aboutOf(id).name;
  assert.equal(name(), 'Garage PC');
  const reads = t.mock.method(db, 'get').mock;
  aboutOf(id);
  assert.deepEqual(reads.calls.map((call) => call.arguments[1]).filter((key) => key === 'transcodeWorkers' || key === 'approvedComputers'), []);

  reg.renameWorker(id, 'Workshop PC');
  assert.equal(name(), 'Workshop PC');
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'approvedComputers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  try {
    assert.throws(() => reg.renameWorker(id, 'Shed PC'), /disk is full/);
    assert.throws(() => reg.approveComputer({ name: 'Shed PC', publicKey: keys.publicKey, approvedBy: 'admin' }), /disk is full/);
  } finally {
    db.exec('DROP TRIGGER disk_full');
  }
  assert.equal(name(), 'Workshop PC', 'that could not be stored');
  reg.approveComputer({ name: 'Attic PC', publicKey: keys.publicKey, approvedBy: 'admin' });
  assert.equal(name(), 'Attic PC');
  reg.deleteWorker(id);
  assert.equal(reg.workerName(id), 'Worker');
});

test('whether another machine has a card that converts films is looked up once a minute', async (t) => {
  thisServer(t, [card(), processor()], { hwAccel: 'none' });
  const pc = approved(t);
  reg.saveReport(pc.id, reg.normaliseReport(report([card(), processor()]))!);
  ahead += MINUTE;
  const line = await connects(pc.keys);
  assert.equal(line.abouts[0].othersHaveCard, false, 'its own is no other one\'s, and the server\'s isn\'t used');
  const other = helper(t, 'With a card', [card()], { use: 'auto' });
  await sleep(1500);
  assert.equal(line.abouts.length, 1, 'not yet');

  /** What it hears a minute later. */
  const then = async (what: string, has: boolean) => {
    const n = line.abouts.length;
    ahead += MINUTE;
    await until(what, () => line.abouts.length > n);
    assert.deepEqual(line.abouts.slice(n).map((a) => a.othersHaveCard), [has], what);
  };
  await then('a computer with a card', true);
  setUse(other.id, 'never');
  await then('that one is never to help', false);
  setUse(other.id, 'auto');
  await then('it is to help again', true);
  other.leaves();
  await then('it is away', false);
  thisServer(t, [card(), processor()], { hwAccel: 'nvenc' });
  await then('this server\'s own card', true);
  thisServer(t, [card({ works: false, error: 'No capable devices found' }), processor()], { hwAccel: 'nvenc' });
  await then('that one doesn\'t work', false);
});

test('a worker by command is told nothing of that', async (t) => {
  const { keeps } = workerSocketTiming;
  t.after(() => void (workerSocketTiming.keeps = keeps));
  workerSocketTiming.keeps = { pingMs: 250, quietMs: 10_000 };
  const { worker: { id }, key } = reg.createWorker('By command');
  t.after(() => void reg.deleteWorker(id));
  const line = await lineTo(port, '/api/v1/workers/connect', from(HOME));
  line.say({ type: 'hello', key, version: '1.0.67', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: `http://127.0.0.1:${port}`, runs: [], port: line.own });
  // (An approved one has been told by then: at its welcome.)
  await until('several looks at its line', () => line.pings >= 3);
  assert.deepEqual([line.heard.map((m) => m.type), line.abouts], [['welcome'], []]);
});
