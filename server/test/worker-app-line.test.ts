// Vibe Worker's side of asking to join: what a person is told at each step and at each end, and what that computer has stored of its server then. The server is a
// real one, here; the worker's side runs in a process of its own, with its own folder, as on another computer.
import { after, afterEach, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
type Joining = import('../src/worker/joining.ts').Joining;
type JoiningLimits = (typeof import('../src/worker/joining.ts'))['joiningLimits'];
type PairedServer = import('../src/worker/identity.ts').PairedServer;
type AskedServer = import('../src/worker/identity.ts').AskedServer;
type ServerAddress = import('../src/worker/main.ts').ServerAddress;

process.env.VIBE_PAIR_THIS_COMPUTER = '1'; // both are on this computer
const { buildApp } = await import('../src/app.ts');
const { createUser } = await import('../src/services/auth.ts');
const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { serverId } = await import('../src/services/settings.ts');
const { approve, decline, joinLimits, onWaitingChange, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { computerWithKey, serverKeys } = await import('../src/services/workers/computers.ts');
const { gateLimits } = await import('../src/services/workers/gate.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');
const { certificateFor } = await import('./certificate.ts');
const { removeAll, sleep, until } = await import('./film-fake.ts');
const { between, goBetween } = await import('./worker-callers.ts');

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

/* ----------------------------- the computer that asks ----------------------------- */

const COMPUTER = `
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  // The names of the home network, which has none here.
  const { default: dns } = await import('node:dns');
  const { lookup } = dns;
  const names = { nas: '127.0.0.1' };
  dns.lookup = (name, o, found) => (name in names ? process.nextTick(() => (o.all ? found(null, [{ address: names[name], family: 4 }]) : found(null, names[name], 4))) : lookup(name, o, found));
  const { db } = await import('./src/db.ts');
  const { askedServer, forgetAsked, identity, keepServer, noteAsked, pairedServer, renewIdentity } = await import('./src/worker/identity.ts');
  const { join, joiningLimits } = await import('./src/worker/joining.ts');
  const usual = { ...joiningLimits };
  const stored = () => ({ now: Date.now(), key: identity().publicKey, paired: pairedServer(), asked: askedServer() });
  let pairing;
  process.on('message', ({ join: o, stop, sleptMs = 0, keeps, notes, forgets, renews, limits, fullDisk, tell }) => {
    ahead += sleptMs;
    if (limits) Object.assign(joiningLimits, usual, limits);
    if (fullDisk === false) db.exec('DROP TRIGGER IF EXISTS disk_full');
    if (keeps !== undefined) keepServer(keeps);
    if (notes) noteAsked(notes);
    if (forgets) forgetAsked();
    if (renews) renewIdentity();
    if (fullDisk) db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'workerServer' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
    if (o) pairing = join(o, (said) => process.send({ said, stored: stored() }));
    if (stop) pairing?.stop();
    if (tell) process.send({ stored: stored() });
  });
  process.on('disconnect', () => process.exit());
  process.send({ stored: stored() });
`;

/** `now`: its clock. */
interface Stored { now: number; key: string; paired: PairedServer | null; asked: AskedServer | null }
interface Told { join?: { at: ServerAddress; name: string; serverId?: string }; stop?: true; sleptMs?: number; keeps?: PairedServer | null; notes?: AskedServer; forgets?: true; renews?: true; limits?: Partial<JoiningLimits>; fullDisk?: boolean; tell?: true }

const folders = new Set<string>();
const programs = new Set<{ end: () => Promise<unknown> }>();
after(async () => {
  for (const { end } of programs) await end();
  for (const folder of folders) await removeAll(folder);
});
/** Those that are there. */
const computers = new Set<{ tell: (word: Told) => void }>();

/** The program on a computer that is to help. `folder`: that of a program before it, as after a restart. */
async function computer(folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-joins-'))) {
  folders.add(folder);
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', COMPUTER], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, MEDIAMAX_DATA: folder },
  });
  let log = '';
  p.stdout!.on('data', (d) => (log += d));
  p.stderr!.on('data', (d) => (log += d));
  const over = once(p, 'exit');
  /** What a person was told, and what was stored then. */
  const said: (Joining & { stored: Stored })[] = [];
  const answers: Stored[] = [];
  p.on('message', (m: { said?: Joining; stored: Stored }) => void (m.said ? said.push({ ...m.said, stored: m.stored }) : answers.push(m.stored)));
  const tell = (word: Told) => void (p.connected && p.send(word));
  const answer = async () => {
    await until('the program to answer', () => {
      if (p.exitCode !== null) assert.fail(`It has ended: ${log}`);
      return answers.length > 0;
    }, 30_000);
    return answers.shift()!;
  };
  const pc = {
    folder, said, tell,
    /** What is stored there now, once it has done what it is told. */
    stored: (word: Told = {}) => {
      tell({ ...word, tell: true });
      return answer();
    },
    /** Somebody presses, and nothing was said before that. */
    asks: (to: ServerAddress, more: { serverId?: string } = {}) => {
      said.length = 0;
      pc.asksAgain(to, more);
    },
    /** The same, and what was said before is still there. */
    asksAgain: (to: ServerAddress, more: { serverId?: string } = {}) => tell({ join: { at: to, name: 'Garage PC', ...more } }),
    /** What was said last, once it is this. */
    hears: async <S extends Joining['state']>(state: S) => {
      await until(`it to say ${state}`, () => said.at(-1)?.state === state).catch((e: Error) => assert.fail(`${e.message}. It has said ${JSON.stringify(said)}\n${log}`));
      return said.at(-1) as Joining & { state: S; stored: Stored };
    },
    states: () => said.map(({ state }) => state),
    log: () => log,
    /** It is ended hard, at once. */
    end: () => {
      computers.delete(pc);
      p.kill('SIGKILL');
      return over;
    },
  };
  computers.add(pc);
  programs.add(pc);
  await answer();
  return pc;
}
type Computer = Awaited<ReturnType<typeof computer>>;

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
  // Only when it is told so it becomes another one.
  const { key: another } = await second.stored({ renews: true });
  assert.notEqual(another, key);
  await second.end();
  assert.equal((await (await computer(first.folder)).stored()).key, another);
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

/** A server at an address of its own that answers a request like this, and a line like this. */
async function pretends(t: TestContext, answers: http.RequestListener, line?: (ws: WebSocket, says: (m: object) => void) => void): Promise<number> {
  const server = http.createServer(answers);
  const wss = new WebSocketServer(line ? { server } : { noServer: true });
  wss.on('connection', (ws) => line!(ws.on('error', () => {}), (m) => ws.send(JSON.stringify(m))));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const ws of wss.clients) ws.terminate();
    server.close();
    server.closeAllConnections();
  });
  return (server.address() as AddressInfo).port;
}
const json = (res: http.ServerResponse, status: number, body: object) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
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
