// Vibe Worker's side of asking to join: what a person is told at each step and at each end, and what that computer has stored of its server then. And of each later
// line, on which both prove who they are: how it comes back, what a refusal means, and what becomes of its films meanwhile. The server is a
// real one, here; the worker's side runs in a process of its own, with its own folder, as on another computer.
import { after, afterEach, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import net, { type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import os from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
type PairedServer = import('../src/worker/identity.ts').PairedServer;
type AskedServer = import('../src/worker/identity.ts').AskedServer;
type ServerAddress = import('../src/worker/main.ts').ServerAddress;

process.env.VIBE_PAIR_THIS_COMPUTER = '1'; // both are on this computer
const { buildApp } = await import('../src/app.ts');
const { createUser } = await import('../src/services/auth.ts');
const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { serverId } = await import('../src/services/settings.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { approve, decline, joinLimits, onWaitingChange, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { approvedComputers, computerWithKey, saveApproved, serverKeys, standing } = await import('../src/services/workers/computers.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { gateLimits } = await import('../src/services/workers/gate.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');
const { createWorker, deleteWorker, requestLineTest, workerOnline } = await import('../src/services/workers/registry.ts');
const { certificateFor } = await import('./certificate.ts');
const { FAKE, removeAll, sleep, until } = await import('./film-fake.ts');
const { ask, body, filmJob, inLibrary, sourceFile } = await import('./film-jobs.ts');
const { between, goBetween } = await import('./worker-callers.ts');
const { computer, computers, json, newFolder, pretends, saysWhoItIs } = await import('./worker-computer.ts');
const { upToDate, workerProgram } = await import('./worker-program.ts');
type Computer = import('./worker-computer.ts').Computer;

const MINUTE = 60_000;

/* ---------------------------------- the server ---------------------------------- */

/** The server's clock is so much ahead. */
let ahead = 0;
const now = performance.now.bind(performance);
mock.method(performance, 'now', () => now() + ahead);

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
const at = (to: number, more: Partial<ServerAddress> = {}): ServerAddress => ({ url: `http://127.0.0.1:${to}`, found: true, ...more });
const typed = (to: number, more: Partial<ServerAddress> = {}) => at(to, { found: false, ...more });
/** What is stored of this server, once it was asked at this address. */
const thisServer = (its: ServerAddress = at(port)): PairedServer => ({ id: serverId(), name: getBranding().serverName, key: serverKeys().publicKey, at: its });
/** The server of before. */
const BEFORE: PairedServer = { id: 'before', name: 'The old one', key: newKeys().publicKey, at: { url: 'http://192.168.1.20:8484', found: true } };

let admin: Awaited<ReturnType<typeof createUser>>;
const theRequest = () => waiting()[0];

const usual = { join: { ...joinLimits }, gate: { ...gateLimits } };
afterEach(async () => {
  for (const c of computers) c.tell({ stop: true });
  await until('all lines to be gone', () => app.websocketServer.clients.size === 0 && !waiting().length);
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
  Object.assign(joinLimits, usual.join);
  Object.assign(gateLimits, usual.gate);
  // Nothing has begun before the next test, and no computer has had a code.
  ahead += joinLimits.begunMs;
  for (const c of computers) c.tell({ sleptMs: 10 * MINUTE });
});
after(() => app.close());

/** One that has no server and has asked for none. */
let garage: Computer;
async function fresh() {
  garage ??= await computer();
  await garage.stored({ keeps: null, limits: {}, fullDisk: false });
  return garage;
}
/** It has asked there, and a person sees the code. */
async function shows(pc: Computer, to: ServerAddress = at(port)) {
  pc.asks(to);
  return pc.hears('waiting');
}
/** What it is refused with, before or after it has said something. */
async function refusedWith(pc: Computer, to: ServerAddress) {
  pc.asks(to);
  const { why, againMs } = await pc.hears('refused');
  return [why, againMs];
}
/** A time that was told in whole seconds, of which hardly any have passed. */
const about = (ms: unknown, expected: number) => assert.ok(typeof ms === 'number' && ms <= expected && ms > expected - 20_000, `${ms} is about ${expected}`);

/** This server in a container, until the end of the test. */
function inContainer(t: TestContext) {
  process.env.KUBERNETES_SERVICE_HOST = '10.96.0.1';
  t.after(() => void delete process.env.KUBERNETES_SERVICE_HOST);
}

/* ---------------------------------- an answer ---------------------------------- */

test('a server without an account: nobody could approve there', async () => {
  assert.deepEqual(await refusedWith(await fresh(), at(port)), ['not_set_up', null]);
  admin = await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
  setMayAsk(true); // for all tests from here on
});

test('both show one code, and after Approve the server is the paired one', async () => {
  const pc = await fresh();
  const { key, now: before } = await pc.stored();
  const { code, until: ends, stored: { now: after, asked, paired } } = await shows(pc);
  const request = theRequest();
  assert.equal(code, request.code);
  assert.match(code, /^\d{6}$/);
  assert.deepEqual([request.name, request.host, request.version, request.platform, request.arch, request.publicKey], ['Garage PC', os.hostname(), config.version, process.platform, process.arch, key]);
  assert.ok(ends >= before + joinLimits.waitingMs && ends <= after + joinLimits.waitingMs);
  assert.deepEqual([asked, paired], [{ ...thisServer(), until: asked!.until }, null]);
  assert.ok(Math.abs(asked!.until - ends) < 5000);
  approve(request.id, admin);
  const { stored } = await pc.hears('approved');
  assert.deepEqual([stored.key, stored.paired, stored.asked], [key, thisServer(), null]);
  assert.equal(computerWithKey(key)?.name, 'Garage PC');
  assert.deepEqual(pc.states(), ['asking', 'waiting', 'approved']);
});

/** Each way to hear no, and what makes it so. */
const NO: Record<string, () => void> = {
  declined: () => void decline(theRequest().id),
  expired: () => {},
  off: () => {
    setMayAsk(false);
    setMayAsk(true);
  },
};
for (const [state, comes] of Object.entries(NO)) {
  test(`${state}: nothing is left of what was asked, and the paired server of before stays`, async () => {
    if (state === 'expired') joinLimits.waitingMs = 1500;
    const pc = await fresh();
    for (const paired of [null, BEFORE]) {
      await pc.stored({ keeps: paired });
      const { stored: { asked, paired: meanwhile } } = await shows(pc);
      assert.deepEqual([asked!.id, meanwhile], [serverId(), paired]);
      comes();
      const { stored } = await pc.hears(state as 'declined');
      assert.deepEqual([stored.paired, stored.asked], [paired, null]);
      assert.deepEqual(pc.states(), ['asking', 'waiting', state]);
    }
  });
}

test('the paired server of before stays until another one has approved', async () => {
  const pc = await fresh();
  await pc.stored({ keeps: BEFORE });
  assert.deepEqual((await shows(pc)).stored.paired, BEFORE);
  approve(theRequest().id, admin);
  const { stored } = await pc.hears('approved');
  assert.deepEqual([stored.paired, stored.asked], [thisServer(), null]);
});

test('stopped by the person: the request is gone, nothing is left of it, and nothing more is said', async () => {
  const pc = await fresh();
  await pc.stored({ keeps: BEFORE });
  await shows(pc);
  const stored = await pc.stored({ stop: true });
  assert.deepEqual([stored.paired, stored.asked], [BEFORE, null]);
  await until('the request to be gone', () => !waiting().length);
  await sleep(300);
  assert.deepEqual(pc.states(), ['asking', 'waiting']);
});

test('a second press while the first pairing still runs: that one ends first, nothing more is heard of it, and only the second one can be approved', async (t) => {
  const pc = await fresh();
  const lines: string[] = [];
  const seen = (_request: http.IncomingMessage, socket: Duplex) => {
    const n = lines.filter((line) => line.startsWith('begins')).length + 1;
    lines.push(`begins ${n}`);
    for (const how of ['end', 'error']) socket.once(how, () => lines.includes(`ends ${n}`) || lines.push(`ends ${n}`));
  };
  app.server.prependListener('upgrade', seen);
  t.after(() => app.server.off('upgrade', seen));
  const first = await shows(pc);
  pc.asksAgain(at(port));
  await until('the second code', () => pc.states().length === 4);
  await until('the first request to be gone', () => waiting().length === 1);
  const second = await pc.hears('waiting');
  assert.deepEqual([lines, second.code], [['begins 1', 'ends 1', 'begins 2'], theRequest().code]);
  assert.ok(second.stored.asked!.until >= first.stored.asked!.until);
  approve(theRequest().id, admin);
  assert.deepEqual((await pc.hears('approved')).stored.paired, thisServer());
  assert.deepEqual(pc.states(), ['asking', 'waiting', 'asking', 'waiting', 'approved']);
});

test('a second press while the first pairing still runs, and that one can\'t be taken off what is stored: the new one goes on, and says itself what becomes of it', async () => {
  const pc = await fresh();
  const first = await shows(pc);
  await pc.stored({ fullDisk: true });
  pc.asksAgain(at(port));
  await pc.hears('brokenOff');
  assert.deepEqual(pc.states(), ['asking', 'waiting', 'asking', 'brokenOff']);
  await until('both requests to be gone', () => !waiting().length);
  assert.match(pc.log(), /can't be taken off what is stored: database or disk is full/);
  // As soon as there is room again, so is a code.
  await pc.stored({ fullDisk: false });
  pc.asksAgain(at(port));
  assert.notEqual((await pc.hears('waiting')).code, first.code);
});

test('a no, or a stop, forgets only what this pairing has written down itself', async () => {
  const pc = await fresh();
  for (const ends of ['no', 'stop']) {
    await shows(pc);
    const another: AskedServer = { ...BEFORE, until: (await pc.stored()).now + MINUTE };
    await pc.stored({ notes: another });
    if (ends === 'stop') await pc.stored({ stop: true });
    else {
      decline(theRequest().id);
      await pc.hears('declined');
    }
    assert.deepEqual((await pc.stored()).asked, another, ends);
  }
});

/* ------------------------------ nobody knows the answer ------------------------------ */

test('the server ends while it waits: the connection broke off, the server that was asked is known for 10 minutes, and nothing begins by itself', async (t) => {
  const other = await buildApp();
  t.after(() => other.close());
  await other.listen({ port: 0, host: '127.0.0.1' });
  const its = (other.server.address() as AddressInfo).port;
  const pc = await fresh();
  await pc.stored({ keeps: BEFORE });
  await shows(pc, at(its));
  await other.close();
  const { stored } = await pc.hears('brokenOff');
  assert.deepEqual([stored.paired, stored.asked], [BEFORE, { ...thisServer(at(its)), until: stored.asked!.until }]);

  let lines = 0;
  const there = net.createServer((s) => {
    lines++;
    s.destroy();
  }).listen(its, '127.0.0.1');
  await once(there, 'listening');
  await sleep(1500);
  assert.equal(lines, 0);
  assert.deepEqual(pc.states(), ['asking', 'waiting', 'brokenOff']);
  pc.asks(at(its)); // (what would have been seen)
  await pc.hears('brokenOff');
  assert.equal(lines, 1);
  there.close();

  // Neither has this second one been answered, so the first may still be: it stays until its time is over.
  assert.deepEqual((await pc.stored({ sleptMs: 9 * MINUTE })).asked, stored.asked);
  const later = await pc.stored({ sleptMs: MINUTE });
  assert.deepEqual([later.paired, later.asked], [BEFORE, null]);
});

test('it is ended hard as soon as an administrator can see the request: the next start knows the server that was asked, and is the same computer', async () => {
  const first = await computer();
  const { key } = await first.stored();
  const seen = new Promise<string>((resolve) => {
    const heard = onWaitingChange(() => {
      heard();
      void first.end();
      resolve(theRequest().publicKey);
    });
  });
  first.asks(at(port));
  assert.equal(await seen, key);
  await first.end();
  const second = await computer(first.folder);
  const { key: same, asked, paired } = await second.stored();
  assert.deepEqual([same, paired, asked], [key, null, { ...thisServer(), until: asked!.until }]);
  about(asked!.until - Date.now(), joinLimits.waitingMs);
  assert.equal((await second.stored({ forgets: true })).asked, null);
});

test('a request under new keys: they are its own, also after a restart, and take the place of the old ones only together with its yes', async () => {
  let pc = await computer();
  const again = async () => {
    await pc.end();
    pc = await computer(pc.folder);
    return pc.stored();
  };
  const { key } = await pc.stored();
  const asks = async () => {
    const { key: another } = await pc.stored({ renews: true });
    await pc.stored({ notes: { ...thisServer(), until: Date.now() + MINUTE } });
    assert.equal((await again()).key, another);
    return another;
  };
  const first = await asks();
  assert.notEqual(first, key);
  // Its yes comes, and only a part of it can be stored: then nothing is.
  const { key: still, paired, asked } = await pc.stored({ fullDisk: true, keeps: thisServer() });
  assert.deepEqual([still, paired, asked?.id], [first, null, serverId()]);
  await again();
  assert.equal((await pc.stored({ fullDisk: false, forgets: true })).key, key, 'there is no yes');
  assert.equal((await again()).key, key);

  const second = await asks();
  assert.ok(![key, first].includes(second));
  await pc.stored({ keeps: thisServer() });
  const last = await again();
  assert.deepEqual([last.key, last.paired, last.asked], [second, thisServer(), null]);
});

test('what was approved can\'t be stored: nobody is told of it, and the server that was asked is still known', async () => {
  const pc = await fresh();
  await shows(pc);
  await pc.stored({ fullDisk: true });
  approve(theRequest().id, admin);
  const { stored } = await pc.hears('brokenOff');
  assert.deepEqual([stored.paired, stored.asked?.id], [null, serverId()]);
  assert.match(pc.log(), /database or disk is full/);
});

test('that it asks can\'t be stored: then it doesn\'t', async () => {
  const pc = await fresh();
  await pc.stored({ fullDisk: true });
  let seen = 0;
  const heard = onWaitingChange(() => void seen++);
  pc.asks(at(port));
  const { stored } = await pc.hears('brokenOff');
  await until('its line to be gone', () => app.websocketServer.clients.size === 0);
  heard();
  assert.deepEqual([seen, stored.asked, pc.states()], [0, null, ['asking', 'brokenOff']]);
});

/* ---------------------------------- the address ---------------------------------- */

test('a server that names another address than the one that was reached: refused when it was found, whatever is agreed, a question when it was typed, and a code once that is agreed', async (t) => {
  inContainer(t);
  const pc = await fresh();
  const there = await goBetween(port);
  let seen = 0;
  t.after(onWaitingChange(() => void seen++));
  for (const to of [at(there), at(there, { agreed: true }), typed(there)]) {
    pc.asks(to);
    const { says, dialled, stored } = await pc.hears('otherAddress');
    assert.deepEqual([says, dialled, stored.asked], [`127.0.0.1:${port}`, `127.0.0.1:${there}`, null]);
    assert.deepEqual(pc.states(), ['asking', 'otherAddress']);
  }
  await until('its lines to be gone', () => app.websocketServer.clients.size === 0);
  assert.equal(seen, 0, 'no administrator has seen anything');

  const agreed = typed(there, { agreed: true });
  assert.equal((await shows(pc, agreed)).code, theRequest().code);
  approve(theRequest().id, admin);
  // It is stored with the address that was typed. The other one isn't kept.
  assert.deepEqual((await pc.hears('approved')).stored.paired, thisServer(agreed));
});

test('somebody in between who says nothing, before a server that isn\'t in a container: that one refuses', async () => {
  assert.deepEqual(await refusedWith(await fresh(), typed(await goBetween(port), { agreed: true })), ['proxied', null]);
});

test('another server than the one that was found is at that address by now: it hears no random number', async (t) => {
  const pc = await fresh();
  let seen = 0;
  t.after(onWaitingChange(() => void seen++));
  pc.asks(at(port), { serverId: 'another' });
  const { why, againMs, stored } = await pc.hears('refused');
  assert.deepEqual([why, againMs, stored.asked], ['another', null, null]);
  await until('its line to be gone', () => app.websocketServer.clients.size === 0);
  assert.equal(seen, 0);
  pc.asks(at(port), { serverId: serverId() });
  await pc.hears('waiting');
});

test('a name that leads to no address on the home network is dialled nowhere', async () => {
  // (That one is this computer, which has a server at this port.)
  assert.deepEqual(await refusedWith(await fresh(), { url: `http://nas:${port}`, found: false }), ['not_home', null]);
});

test('a certificate that isn\'t accepted', async (t) => {
  const server = https.createServer(certificateFor('vibe.invalid')).listen(0, '127.0.0.1');
  t.after(() => void server.close());
  await once(server, 'listening');
  assert.deepEqual(await refusedWith(await fresh(), { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, found: false }), ['certificate', null]);
});

test('nobody is there', async () => {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port: free } = server.address() as AddressInfo;
  await new Promise((closed) => server.close(closed));
  const pc = await fresh();
  pc.asks(at(free));
  assert.equal((await pc.hears('brokenOff')).stored.asked, null);
});

/* ---------------------------------- refusals ---------------------------------- */

test('what the server refuses before the line is open arrives with its word', async () => {
  const pc = await fresh();
  const through = async (header: string) => refusedWith(pc, at((await between(port, { header })).port));
  assert.deepEqual(await through('Origin: http://192.168.1.20:8484'), ['web_page', null]);
  assert.deepEqual(await through('X-Real-IP: 192.168.1.5'), ['proxied', null]);
  assert.deepEqual(await through('X-Forwarded-For: 203.0.113.7'), ['not_home', null]);
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '0';
  assert.deepEqual(await refusedWith(pc, at(port)), ['this_computer', null]);
  setMayAsk(false);
  assert.deepEqual(await refusedWith(pc, at(port)), ['pairing_off', null]);
  setMayAsk(true);
});

test('one that is refused because there are too many hears when it is worth another try, before its line is open', async () => {
  const [pc, cellar] = [await fresh(), await computer()];
  gateLimits.lines = 0;
  assert.deepEqual(await refusedWith(pc, at(port)), ['too_many_lines', 10_000]);
  Object.assign(gateLimits, usual.gate);

  await shows(cellar);
  joinLimits.waitingPerAddress = 1;
  const [waits, waitsMs] = await refusedWith(pc, at(port));
  assert.equal(waits, 'too_many_waiting');
  about(waitsMs, joinLimits.waitingMs);
  joinLimits.waitingPerAddress = usual.join.waitingPerAddress;
  joinLimits.begunPerAddress = 1;
  const [begun, begunMs] = await refusedWith(pc, at(port));
  assert.equal(begun, 'too_many_begun');
  about(begunMs, joinLimits.begunMs);
  await cellar.end();
});

test('one that is refused because there are too many hears it on its open line as well, and nothing is left of what it asked', async (t) => {
  inContainer(t);
  const [pc, cellar] = [await fresh(), await computer()];
  // Its line is open, and it has said `ask`. Meanwhile another one has begun.
  const asking = await between(port, { holds: 1 });
  pc.asks(typed(asking.port, { agreed: true }));
  await until('its line', () => app.websocketServer.clients.size === 1);
  await shows(cellar);
  joinLimits.begunPerAddress = 1;
  asking.goesOn();
  const begun = await pc.hears('refused');
  assert.equal(begun.why, 'too_many_begun');
  about(begun.againMs, joinLimits.begunMs);
  joinLimits.begunPerAddress = usual.join.begunPerAddress;

  // It has said `open`. Meanwhile there is no room to wait any more.
  await pc.stored({ keeps: BEFORE });
  const opening = await between(port, { holds: 2 });
  pc.asks(typed(opening.port, { agreed: true }));
  let asked: AskedServer | null = null;
  for (const begins = Date.now(); !asked && Date.now() - begins < 10_000; ) ({ asked } = await pc.stored());
  assert.equal(asked?.id, serverId());
  joinLimits.waitingPerAddress = 1;
  opening.goesOn();
  const waits = await pc.hears('refused');
  assert.equal(waits.why, 'too_many_waiting');
  about(waits.againMs, joinLimits.waitingMs);
  assert.deepEqual([waits.stored.paired, waits.stored.asked], [BEFORE, null]);
  assert.deepEqual(pc.states(), ['asking', 'refused']);
  await cellar.end();
});

test('five codes in 10 minutes: the sixth press goes nowhere and hears for how long, and after that time there is one again', async () => {
  const pc = await fresh();
  joinLimits.begunPerAddress = 20; // (the server would say no as well)
  for (let i = 0; i < 5; i++) {
    await shows(pc);
    decline(theRequest().id);
    await pc.hears('declined');
    await pc.stored({ sleptMs: MINUTE });
  }
  let lines = 0;
  const count = () => void lines++;
  app.server.on('upgrade', count);
  const [why, againMs] = await refusedWith(pc, at(port));
  app.server.off('upgrade', count);
  assert.deepEqual([why, lines, pc.states()], ['too_many_codes', 0, ['refused']]);
  about(againMs, 5 * MINUTE);
  await pc.stored({ sleptMs: againMs as number });
  await shows(pc);
  decline(theRequest().id);
  await pc.hears('declined');
  // The second one of before still counts.
  assert.equal((await refusedWith(pc, at(port)))[0], 'too_many_codes');
});

test('what ends before this computer has given its random number away doesn\'t count as a code', async (t) => {
  inContainer(t);
  const pc = await fresh();
  joinLimits.begunPerAddress = 20;
  const there = await goBetween(port);
  for (let i = 0; i < 5; i++) {
    pc.asks(typed(there));
    await pc.hears('otherAddress');
    pc.asks(at(port), { serverId: 'another' });
    assert.equal((await pc.hears('refused')).why, 'another');
    setMayAsk(false);
    assert.deepEqual(await refusedWith(pc, at(port)), ['pairing_off', null]);
    setMayAsk(true);
  }
  await shows(pc, typed(there, { agreed: true }));
});

/* ------------------------------ other versions, and no Vibe ------------------------------ */

/** An older one: it has no such route, and says of itself what every server does. */
const older: http.RequestListener = (req, res) =>
  (req.url === '/api/v1/system/info' ? json(res, 200, { id: 'old', name: 'Vibe', version: '1.0.67', setupRequired: false }) : json(res, 404, { error: 'not_found', message: 'Not found', statusCode: 404 }));

test('a server that knows nothing of this, or another version of it: which one it is', async (t) => {
  const pc = await fresh();
  const hears = async (to: number) => {
    pc.asks(at(to));
    const { server, stored } = await pc.hears('version');
    assert.deepEqual([pc.states(), stored.asked], [['asking', 'version'], null]);
    return server;
  };
  assert.equal(await hears(await pretends(t, older)), '1.0.67');
  assert.equal(await hears(await pretends(t, older, (ws) => ws.on('message', () => ws.close(4011, 'another version')))), '1.0.67');
  assert.equal(await hears(await pretends(t, (_req, res) => json(res, 404, {}))), null);
});

test('stopped while the server\'s version is asked for: nothing more is said', async (t) => {
  const pc = await fresh();
  let answer: (() => void) | undefined;
  const there = await pretends(t, (req, res) => (req.url === '/api/v1/system/info' ? void (answer = () => older(req, res)) : older(req, res)));
  pc.asks(at(there));
  await until('the question', () => !!answer);
  await pc.stored({ stop: true });
  answer!();
  await sleep(300);
  assert.deepEqual(pc.states(), ['asking']);

  // The same when another press has ended it.
  answer = undefined;
  pc.asks(at(there));
  await until('the question', () => !!answer);
  pc.asksAgain(at(port));
  await pc.hears('waiting');
  answer!();
  await sleep(300);
  assert.deepEqual(pc.states(), ['asking', 'asking', 'waiting']);
});

test('an answer that isn\'t one of Vibe\'s: the connection broke off', async (t) => {
  const pc = await fresh();
  for (const answers of [(_req, res) => void res.writeHead(502).end('<html>'), (_req, res) => json(res, 403, { error: 'no word\nof Vibe\'s' }), (_req, res) => void res.writeHead(302, { location: at(port).url }).end()] as http.RequestListener[]) {
    pc.asks(at(await pretends(t, answers)));
    await pc.hears('brokenOff');
    assert.deepEqual(pc.states(), ['asking', 'brokenOff']);
  }
});

/** What a server says that is as it should be, on a line to this port. */
const offerOf = (to: number) => ({ type: 'offer', v: 1, id: 'pretended', name: 'Shed', version: '1.0.69', key: newKeys().publicKey, nonce: newKeys().publicKey, address: `127.0.0.1:${to}` });

test('an offer in which something is missing or isn\'t what it should be gets no answer', async (t) => {
  const pc = await fresh();
  const wrong: object[] = [{ id: '' }, { id: 7 }, { id: 'x'.repeat(65) }, { name: 7 }, { key: 'short' }, { key: undefined }, { nonce: 7 }, { address: '' }, { address: 'no\nline' }, { address: undefined }];
  for (const more of [{}, ...wrong]) {
    const heard: string[] = [];
    const its = await pretends(t, older, (ws, says) => ws.on('message', (m) => {
      heard.push(JSON.parse(String(m)).type);
      if (heard.length === 1) says({ ...offerOf(its), ...more });
      else says({ type: 'waiting', forMs: 1000 });
    }));
    pc.asks(at(its));
    const right = !Object.keys(more).length;
    const { stored } = await pc.hears(right ? 'waiting' : 'brokenOff');
    assert.deepEqual([heard, stored.asked?.name], right ? [['ask', 'open'], 'Shed'] : [['ask'], undefined], JSON.stringify(more));
    await pc.stored({ stop: true });
  }
});

test('each random number that this computer has given away counts as a code, also when the line ends right after it: the sixth press goes nowhere', async (t) => {
  const pc = await fresh();
  let [lines, opened] = [0, 0];
  const its = await pretends(t, older, (ws, says) => {
    lines++;
    ws.on('message', (m) => {
      if (JSON.parse(String(m)).type === 'ask') return says(offerOf(its));
      opened++;
      ws.close();
    });
  });
  for (let i = 0; i < 5; i++) {
    pc.asks(at(its));
    await pc.hears('brokenOff');
    await pc.stored({ sleptMs: MINUTE });
  }
  assert.deepEqual([lines, opened], [5, 5]);
  const [why, againMs] = await refusedWith(pc, at(its));
  assert.deepEqual([why, lines, opened, pc.states()], ['too_many_codes', 5, 5, ['refused']]);
  about(againMs, 5 * MINUTE);
  await pc.stored({ sleptMs: againMs as number });
  pc.asks(at(its));
  await pc.hears('brokenOff');
  assert.equal(opened, 6);
});

test('two presses, one right after the other, with room for one code: only the second pairing gives its random number away', async (t) => {
  const pc = await fresh();
  /** Those whose line has opened, and who have had no offer yet. */
  const held: (() => void)[] = [];
  let opened = 0;
  const its = await pretends(t, older, (ws, says) => ws.on('message', (m) => {
    if (JSON.parse(String(m)).type === 'ask') return void held.push(() => says(offerOf(its)));
    opened++;
    ws.close();
  }));
  for (let i = 0; i < 4; i++) {
    pc.asks(at(its));
    await until('its line', () => held.length === 1);
    held.pop()!();
    await pc.hears('brokenOff');
  }
  pc.asks(at(its));
  await until('the first line', () => held.length === 1);
  pc.asksAgain(at(its));
  await until('the second line', () => held.length === 2);
  for (const goesOn of held) goesOn();
  await pc.hears('brokenOff');
  assert.deepEqual([pc.states(), opened], [['asking', 'asking', 'brokenOff'], 5]);
  // Its request can still have been approved.
  assert.equal((await pc.stored()).asked?.id, 'pretended');
  const [why, againMs] = await refusedWith(pc, at(its));
  assert.equal(why, 'too_many_codes');
  about(againMs, 10 * MINUTE);
});

test('approved before a person has seen a code: that isn\'t believed', async (t) => {
  const pc = await fresh();
  await pc.stored({ keeps: BEFORE });
  for (const after of ['ask', 'open']) {
    const its = await pretends(t, older, (ws, says) => ws.on('message', (m) => {
      const { type } = JSON.parse(String(m));
      says(type === after ? { type: 'approved', workerId: 'x', name: 'Garage PC' } : offerOf(its));
    }));
    pc.asks(at(its));
    const { stored } = await pc.hears('brokenOff');
    assert.deepEqual([stored.paired, stored.asked, pc.states()], [BEFORE, null, ['asking', 'brokenOff']]);
  }
});

test('a server that says nothing more is gone after a while, one that asks whether the computer is there is not', async (t) => {
  // (The server as well: it hears that the computer is there.)
  Object.assign(joinLimits, { pingMs: 100, silentMs: 2000 });
  const pc = await fresh();
  await pc.stored({ limits: { silentMs: 2000 } });
  await shows(pc);
  const its = await pretends(t, older, (ws, says) => ws.on('message', (m) => says(JSON.parse(String(m)).type === 'ask' ? offerOf(its) : { type: 'waiting', forMs: 600_000 })));
  await sleep(3500);
  assert.deepEqual(pc.states(), ['asking', 'waiting']);
  await pc.stored({ stop: true });
  await shows(pc, at(its));
  assert.equal((await pc.hears('brokenOff')).stored.asked?.id, 'pretended');
  // Nor one that takes the connection and never answers.
  await pc.stored({ limits: { openMs: 500 } });
  pc.asks(at(await pretends(t, () => {})));
  await pc.hears('brokenOff');
});

/* ------------------------------ later lines ------------------------------ */

/** It asks there, and is approved. Answers its id. */
async function joins(pc: Computer, to: ServerAddress): Promise<string> {
  admin ??= await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
  setMayAsk(true);
  await shows(pc, to);
  approve(theRequest().id, admin);
  const { stored } = await pc.hears('approved');
  return computerWithKey(stored.key)!.id;
}

/** What is asked for under /workers/: link, media, out … */
const kindOf = (url = '') => /\/workers\/(\w+)/.exec(url)?.[1] ?? url;
/** Of a run, not of the worker itself. */
const isRuns = ({ kind }: { kind: string }) => kind === 'media' || kind === 'out';

/** This server at a port of its own, where it can be closed and opened again, as when it is started again. All that it is asked for there is noted. */
async function another(t: TestContext) {
  let one: Awaited<ReturnType<typeof buildApp>> | undefined;
  const lines = new Set<Socket>();
  const its = {
    port: 0,
    /** Everything that it was asked for, and the address where that came from. */
    asked: [] as { kind: string; from?: string }[],
    opens: async () => {
      one = await buildApp();
      const note = (req: IncomingMessage) => void its.asked.push({ kind: kindOf(req.url), from: req.socket.remoteAddress });
      one.server.prependListener('request', note).prependListener('upgrade', note);
      one.server.on('connection', (s: Socket) => lines.add(s.on('close', () => lines.delete(s))));
      await one.listen({ port: its.port, host: '127.0.0.1' });
      its.port = (one.server.address() as AddressInfo).port;
    },
    closes: async () => {
      const was = one;
      one = undefined;
      await was?.close();
    },
    /** The lines of its workers break, and it hears nothing more on them. */
    cut: () => one!.websocketServer.clients.forEach((ws) => ws.terminate()),
    /** All that has come from this address breaks. */
    loses: (address: string) => lines.forEach((s) => s.remoteAddress === address && s.destroy()),
    says: (m: object) => one!.websocketServer.clients.forEach((ws) => ws.send(JSON.stringify(m))),
  };
  t.after(its.closes);
  await its.opens();
  return its;
}
/** Somebody else has that address now, until the end of the test at most: takes every line, and says nothing on it, or what `line` does. `asked`: what for, besides the lines. */
async function somebodyElse(t: TestContext, port: number, line?: (ws: WebSocket) => void) {
  const asked: string[] = [];
  let lines = 0;
  const server = http.createServer((req, res) => {
    asked.push(kindOf(req.url));
    json(res, 503, { error: 'not_now', message: 'Not now', statusCode: 503 });
  });
  const taken = new Set<Socket>();
  const wss = new WebSocketServer({ noServer: true });
  server.on('connection', (s) => taken.add(s)).on('upgrade', (req, s, head) => {
    lines++;
    s.on('error', () => {});
    if (line) wss.handleUpgrade(req, s, head, (ws) => line(ws.on('error', () => {})));
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const closes = async () => {
    for (const s of taken) s.destroy();
    await new Promise((closed) => server.close(closed));
  };
  t.after(closes);
  return { asked, lines: () => lines, closes };
}

/** A film that is converted at this computer. Its parts say which run has made them. */
function filmAt(id: string) {
  const job = filmJob({ input: inLibrary(sourceFile()) });
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'garage', label: 'Garage PC', workerId: id, physicalKey: `worker:${id}:cpu` }] });
  job.start(0);
  const runs = new Set<string>();
  let n = 0;
  return {
    job, runs,
    /** A player gets the next parts, one after the other. */
    plays: async (parts: number) => {
      for (const end = n + parts; n < end; n++) {
        await ask(job, n);
        runs.add(/the run from .* by \d+/.exec(body(job, n))![0]);
      }
    },
  };
}

test('its line is back after a restart of either side, without a question, and what it converts goes on while its server is away', async (t) => {
  const there = await another(t);
  const pc = await computer();
  const id = await joins(pc, at(there.port));
  await pc.helps();
  await pc.is('connected');
  const film = filmAt(id);
  await film.plays(2);
  await there.closes();
  await pc.is('lost');
  await there.opens();
  await pc.is('connected');
  await film.plays(5);
  assert.equal(film.runs.size, 1);
  film.job.stop();

  pc.tell({ stop: true });
  await pc.is('left');
  await pc.end();
  const again = await computer(pc.folder);
  await again.helps();
  await again.is('connected');
  await filmAt(id).plays(2);
  assert.deepEqual([waiting().length, (await again.stored()).paired], [0, thisServer(at(there.port))]);
});

test('a server whose name has a public address as well as one on the home network: it is reached at the second one only, for asking and for each later line', async () => {
  const to: ServerAddress = { url: `http://both:${port}`, found: false };
  const pc = await computer();
  await joins(pc, to);
  await pc.helps();
  await pc.is('connected');
  pc.tell({ stop: true });
  await pc.is('left');
  await pc.end();
  const again = await computer(pc.folder);
  await again.helps();
  await again.is('connected');
  assert.deepEqual([pc.dials, again.dials], [['192.168.1.20', '192.168.1.20'], ['192.168.1.20']]);
  assert.deepEqual((await again.stored()).paired, thisServer(to));
});

test('a computer with two addresses on the home network: all that it sends goes out from that of its line, and when it has lost that one the film goes on with a new line', async (t) => {
  const there = await another(t);
  const pc = await computer();
  const id = await joins(pc, at(there.port));
  there.asked.length = 0;
  await pc.stored({ comesFrom: '127.0.0.2' });
  await pc.helps({ fake: { FAKE_READS: '1' } });
  await pc.is('connected');
  await until('its hardware report', () => there.asked.some(({ kind }) => kind === 'report'));
  requestLineTest(id);
  await until('a figure for its line', () => !!pc.line(), 20_000);
  const film = filmAt(id);
  await film.plays(3);
  const from = (its: typeof there.asked) => [...new Set(its.map((a) => `${a.kind} ${a.from}`))].sort();
  assert.deepEqual(from(there.asked), ['line', 'link', 'media', 'out', 'report'].map((kind) => `${kind} 127.0.0.2`));

  pc.tell({ comesFrom: '127.0.0.1' });
  await sleep(100);
  there.asked.length = 0;
  there.loses('127.0.0.2');
  await until('a new line', () => there.asked.some(({ kind }) => kind === 'link'));
  const since = there.asked.findIndex(({ kind }) => kind === 'link');
  await film.plays(5);
  await until('its hardware report once more', () => there.asked.slice(since).some(({ kind }) => kind === 'report'));
  const sent = there.asked.slice(since);
  assert.deepEqual([film.runs.size, [...new Set(sent.map((a) => a.from))]], [1, ['127.0.0.1']], JSON.stringify(from(sent)));
  for (const kind of ['link', 'out']) assert.ok(sent.some((a) => a.kind === kind), `${kind}: ${JSON.stringify(from(sent))}`);
});

for (const [who, asks] of [['a computer that was approved: nobody is asked for anything', false], ['a worker by command: it goes on asking', true]] as const) {
  test(`between two lines of ${who}, neither its server nor whoever has that address meanwhile, and the film loses nothing`, async (t) => {
    const there = await another(t);
    // (Parts come so often that there is always one to be sent.)
    const fake = { FAKE_PART_MS: '100', FAKE_READS: '1' };
    let id: string;
    let pc: Computer | null = null;
    if (asks) {
      const { worker, key } = createWorker('By command');
      ({ id } = worker);
      const folder = newFolder();
      const w = workerProgram(folder, `http://127.0.0.1:${there.port}`, key, { ...upToDate(), converter: FAKE, fake });
      t.after(async () => {
        await w.killAll();
        await removeAll(folder);
        deleteWorker(id);
      });
    } else {
      pc = await computer();
      id = await joins(pc, at(there.port));
      await pc.helps({ fake, timing: { nextMs: 500 } });
    }
    /** What it has asked for in spite of knowing that it had no line. (What it had sent before is on its way.) */
    const inSpite = (asked: Computer['asked']) => asked.map(({ url, knows }) => ({ kind: kindOf(url), knows })).filter(({ kind, knows }) => knows && kind !== 'link');
    const isThere = () => until('its line', () => workerOnline(id), 30_000);
    await isThere();
    const film = filmAt(id);
    await film.plays(3);

    pc?.asked.splice(0);
    there.cut();
    // (What was on its way just then can still arrive.)
    await sleep(300);
    const cutAt = there.asked.length;
    await isThere();
    const next = there.asked.slice(cutAt);
    const line = next.findIndex(({ kind }) => kind === (asks ? 'connect' : 'link'));
    assert.ok(line >= 0, JSON.stringify(next));
    const meanwhile = next.slice(0, line);
    if (pc) {
      const { asked } = pc;
      const tries = () => asked.findIndex(({ url }) => kindOf(url) === 'link');
      await until('its word about that line', () => tries() >= 0);
      assert.deepEqual(inSpite(asked.slice(0, tries())), []);
    } else assert.ok(meanwhile.some(isRuns), JSON.stringify(meanwhile));
    await film.plays(3);

    if (pc) {
      await pc.is('connected');
      pc.asked.splice(0);
      await pc.stored({ holdsEnds: true });
    }
    await there.closes();
    const other = await somebodyElse(t, there.port);
    if (pc) {
      // Here it is held up until it has asked for something.
      await until('what it asks for until it knows', () => other.asked.length > 0);
      await pc.stored({ holdsEnds: false });
    }
    await until('its next try, there', () => other.lines() > 0);
    await sleep(2000);
    if (pc) assert.deepEqual([inSpite(pc.asked), pc.asked.some(({ url }) => isRuns({ kind: kindOf(url) }))], [[], true]);
    else assert.ok(other.asked.length > 0);
    await other.closes();
    const openedAt = there.asked.length;
    await there.opens();
    await isThere();
    await film.plays(5);
    if (!asks) assert.equal(there.asked.slice(openedAt).find((a) => isRuns(a) || a.kind === 'link')!.kind, 'link');
    assert.equal(film.runs.size, 1);
    film.job.stop();
  });
}

/** What a computer says on its lines there, each one with these answers of whoever is at that address: the first is that to its `link`. */
const linesOf = (heard: string[], says: (link: any) => object | null) => (ws: WebSocket) => void ws.on('message', (m) => {
  const said = JSON.parse(String(m));
  heard.push(said.type);
  const answer = said.type === 'link' && says(said);
  if (answer) ws.send(JSON.stringify(answer));
});

test('a film is under way, and somebody with other keys answers at the server\'s address: that one is asked for nothing, and the film goes on once the server is back', async (t) => {
  const there = await another(t);
  const pc = await computer();
  const id = await joins(pc, at(there.port));
  // (Parts come so often that there is always one to be sent.)
  await pc.helps({ fake: { FAKE_PART_MS: '100', FAKE_READS: '1' }, again: { otherMs: 300 } });
  await pc.is('connected');
  const film = filmAt(id);
  await film.plays(3);
  await there.closes();
  const heard: string[] = [];
  const other = await somebodyElse(t, there.port, linesOf(heard, (link) => saysWhoItIs(link, { id: serverId(), keys: newKeys(), address: `127.0.0.1:${there.port}` })));
  await pc.is('refused', 'changed');
  await until('four tries more', () => heard.length >= 5);
  await other.closes();
  assert.deepEqual([[...new Set(heard)], other.asked], [['link'], []]);
  const openedAt = there.asked.length;
  await there.opens();
  await pc.is('connected');
  await film.plays(5);
  assert.deepEqual([there.asked[openedAt].kind, film.runs.size], ['link', 1]);
  film.job.stop();
});

test('somebody else is at the server\'s address, or it isn\'t the same any more: only who this computer is was said, no hello, and what is stored stays', async (t) => {
  const [mine, others] = [serverKeys(), newKeys()];
  const wrong: Record<string, object> = {
    'another key': { keys: others },
    'another id': { id: 'another' },
    'its id and key, but not the other half of that': { signs: others },
  };
  for (const [what, more] of Object.entries(wrong)) {
    const heard: string[] = [];
    const its: number = await pretends(t, older, linesOf(heard, (link) => saysWhoItIs(link, { id: serverId(), keys: mine, address: `127.0.0.1:${its}`, ...more })));
    const pc = await fresh();
    await pc.stored({ keeps: thisServer(at(its)) });
    await pc.helps({ again: { otherMs: 300 } });
    await pc.is('refused', 'changed');
    await until('two tries more', () => heard.length >= 3);
    assert.deepEqual([[...new Set(heard)], (await pc.stored({ stop: true })).paired], [['link'], thisServer(at(its))], what);
    await pc.is('left');
  }
});

test('a server that names another address than the one that was reached: refused, unless somebody has typed that one and agreed to it', async (t) => {
  const heard: string[] = [];
  const says = '192.168.1.20:8484';
  // (`removed` counts only from a server that is reached as it says.)
  const its = await pretends(t, older, linesOf(heard, (link) => saysWhoItIs(link, { id: serverId(), keys: serverKeys(), address: says, state: heard.length > 3 ? 'known' : 'removed' })));
  const pc = await fresh();
  for (const to of [at(its), at(its, { agreed: true }), typed(its)]) {
    await pc.stored({ keeps: thisServer(to) });
    await pc.helps();
    assert.deepEqual(await pc.is('refused', 'otherAddress'), { state: 'refused', why: 'otherAddress', says });
    await pc.stored({ stop: true });
    await pc.is('left');
  }
  assert.deepEqual(heard, ['link', 'link', 'link']);
  await pc.stored({ keeps: thisServer(typed(its, { agreed: true })) });
  await pc.helps();
  await until('its hello', () => heard.at(-1) === 'hello');
});

test('removed by an administrator: it hears that once, signed, and doesn\'t come again by itself; the word alone only makes it ask', async (t) => {
  const there = await another(t);
  const pc = await computer();
  const id = await joins(pc, at(there.port));
  await pc.helps();
  await pc.is('connected');
  await sleep(1000);
  there.asked.length = 0;
  there.says({ type: 'removed' });
  const saidAt = Date.now();
  await until('its question', () => there.asked.some(({ kind }) => kind === 'link'));
  assert.ok(Date.now() - saidAt < 700, `after ${Date.now() - saidAt} ms`);
  await pc.is('connected');
  assert.deepEqual((await pc.stored()).paired, thisServer(at(there.port)));
  assert.ok(!pc.links.some(({ state }) => state === 'refused'), JSON.stringify(pc.links));

  deleteWorker(id);
  await pc.is('refused', 'removed');
  there.asked.length = 0;
  await sleep(2500);
  assert.deepEqual([there.asked, (await pc.stored()).paired], [[], thisServer(at(there.port))]);
  assert.match(pc.log(), /not let in: removed/);
});

test('a server that doesn\'t know it, as with a backup from before it was approved: it comes again after a while, and is let in once it is known', async (t) => {
  const there = await another(t);
  const pc = await computer();
  await joins(pc, at(there.port));
  const now = approvedComputers();
  await pc.stored();
  saveApproved([]);
  assert.equal(standing((await pc.stored()).key), 'unknown');
  await pc.helps({ again: { unknownMs: 1500 } });
  await pc.is('refused', 'unknown');
  const before = there.asked.length;
  await sleep(1000);
  assert.equal(there.asked.length, before);
  saveApproved(now);
  await pc.is('connected');
});

test('a copy of its folder on another computer: that one says so after a while, and the first goes on; when that one leaves, it is let in', async (t) => {
  const there = await another(t);
  const first = await computer();
  const id = await joins(first, at(there.port));
  await first.end();
  const folder = newFolder();
  fs.cpSync(first.folder, folder, { recursive: true });
  const [pc, copy] = [await computer(first.folder), await computer(folder)];
  await pc.helps();
  await pc.is('connected');
  const film = filmAt(id);
  await film.plays(1);
  const begun = Date.now();
  await copy.helps({ again: { takenMs: 200, saysTakenMs: 1500 } });
  await copy.is('refused', 'taken');
  assert.ok(Date.now() - begun >= 1500, `after ${Date.now() - begun} ms`);
  await film.plays(3);
  assert.deepEqual([film.runs.size, pc.links.map(({ state }) => state).filter((state) => state !== 'connecting')], [1, ['connected']]);
  film.job.stop();
  // Whoever starts again a moment after it was cut off meets its own line there: nobody is told.
  await copy.stored({ stop: true });
  await copy.is('left');
  await copy.helps({ again: { takenMs: 200, saysTakenMs: 20_000 } });
  await copy.is('lost');
  pc.tell({ stop: true });
  await copy.is('connected');
  assert.ok(!copy.links.some(({ state }) => state === 'refused'), JSON.stringify(copy.links));
});

test('it leaves its server for good: that has forgotten it, and it has forgotten the server, but is the same computer; also when the server isn\'t there', async (t) => {
  const there = await another(t);
  const pc = await computer();
  for (const isThere of [true, false]) {
    await joins(pc, at(there.port));
    await pc.helps();
    await pc.is('connected');
    const { key } = await pc.stored();
    if (!isThere) {
      await there.closes();
      await pc.is('lost');
    }
    // (As in ordinary use: the end of a line that is older than a second is followed by a new try at once.)
    await sleep(1200);
    there.asked.length = 0;
    const begun = Date.now();
    const stored = await pc.stored({ leaves: true });
    assert.ok(Date.now() - begun < 4000, `after ${Date.now() - begun} ms`);
    await pc.is('left');
    assert.deepEqual([stored.key, stored.paired, stored.asked, !!computerWithKey(key)], [key, null, null, !isThere]);
    // Nobody is told that an administrator has removed it.
    await sleep(300);
    assert.deepEqual(there.asked.filter(({ kind }) => kind === 'link'), [], 'it doesn\'t ask there again');
    assert.ok(!pc.links.some(({ state }) => state === 'refused'), JSON.stringify(pc.links));
    assert.doesNotMatch(pc.log(), /not let in/);
  }
});

test('it leaves for good and its line ends without a word: whether the server has forgotten it isn\'t known, and the log says what is left to do there', async (t) => {
  const there = await another(t);
  const pc = await computer();
  await joins(pc, at(there.port));
  await pc.helps({ again: { leavesMs: 20_000 } });
  await pc.is('connected');
  const { key } = await pc.stored();
  db.exec("CREATE TRIGGER cannot_forget BEFORE INSERT ON settings WHEN NEW.key = 'approvedComputers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  try {
    const left = pc.stored({ leaves: true });
    await until('the server to try', () => recentLogLines(1000).some((l) => l.includes('Garage PC') && l.includes('disk is full')));
    await there.closes();
    assert.equal((await left).paired, null);
  } finally {
    db.exec('DROP TRIGGER cannot_forget');
  }
  await pc.is('left');
  assert.ok(computerWithKey(key));
  assert.match(pc.log(), /could not be told that this computer leaves it.* has to remove it there/);
});

test('what a refusal without a line means: an older server, one that sees somebody in between, a name that leads elsewhere, a certificate, and else an ordinary loss', async (t) => {
  const pc = await fresh();
  const secure = https.createServer(certificateFor('vibe.invalid')).listen(0, '127.0.0.1');
  t.after(() => void secure.close());
  await once(secure, 'listening');
  const through = async (header: string) => at((await between(port, { header })).port);
  const all: [ServerAddress, string | undefined][] = [
    [at(await pretends(t, older)), 'version'],
    [at(await pretends(t, older, (ws) => ws.on('message', () => ws.close(4011, 'another version')))), 'version'],
    [await through('X-Real-IP: 192.168.1.5'), 'proxied'],
    [await through('X-Forwarded-For: 203.0.113.7'), 'not_home'],
    [{ url: `http://nas:${port}`, found: false }, 'not_home'],
    [{ url: `https://127.0.0.1:${(secure.address() as AddressInfo).port}`, found: false }, 'certificate'],
    [at(await pretends(t, (_req, res) => json(res, 429, { error: 'too_many_lines' }))), undefined],
    [at(await pretends(t, (_req, res) => void res.writeHead(502).end('<html>'))), undefined],
  ];
  for (const [to, why] of all) {
    await pc.stored({ keeps: thisServer(to) });
    await pc.helps();
    await pc.is(why ? 'refused' : 'lost', why);
    await pc.stored({ stop: true });
    await pc.is('left');
  }
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '0';
  await pc.stored({ keeps: thisServer() });
  await pc.helps();
  await pc.is('refused', 'this_computer');
});
