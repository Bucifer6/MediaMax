// The line of a computer that an administrator has approved (/workers/link): the server proves itself first, then the computer, and from its hello on it is the
// same line as that of a worker by command. The lines are real ones, and a test plays the computer at the other end. They and the requests come from this
// computer; X-Forwarded-For stands for where they come from.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { serverId } = await import('../src/services/settings.ts');
const { serverKeys, standing } = await import('../src/services/workers/computers.ts');
const { addressOf, newKeys, proves, serverSays, signed, workerSays } = await import('../src/services/workers/proof.ts');
const { WORKER_API } = await import('../src/services/workers/protocol.ts');
const reg = await import('../src/services/workers/registry.ts');
const { takeTicket } = await import('../src/services/workers/tickets.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { cleanup, inLibrary, sourceFile } = await import('./film-jobs.ts');
const { removeAll, sleep, until } = await import('./film-fake.ts');
const { processor, report } = await import('./computers.ts');
const { goBetween, runsIn } = await import('./worker-callers.ts');

type Talk = Parameters<typeof workerSays>[0];
type Keys = ReturnType<typeof newKeys>;

const [HOME, OTHER] = ['192.168.1.5', '192.168.1.6'];
const LINK = '/api/v1/workers/link';

const app = await buildApp();
/** This server doesn't know which of its addresses the next lines have reached. */
let forgetsItsAddress = false;
app.server.on('connection', (socket) => forgetsItsAddress && Object.defineProperty(socket, 'localAddress', { get: () => undefined }));
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
const server = `http://127.0.0.1:${port}`;
after(() => app.close());

/** Until the end of the test: lines come from this computer itself, and nobody says so. */
function fromHere() {
  process.env.MEDIAMAX_PAIR_THIS_COMPUTER = '1';
  cleanup.push(() => void delete process.env.MEDIAMAX_PAIR_THIS_COMPUTER);
}

/* ------------------------------- the computer's side ------------------------------- */

interface From { from?: string | null; at?: number }
/** A line that is open. `from`: where it comes from; null: nobody says. `at`: the port that it connects to. */
async function open({ from = HOME, at = port }: From = {}, way = LINK) {
  const ws = new WebSocket(`ws://127.0.0.1:${at}${way}`, { headers: from === null ? {} : { 'x-forwarded-for': from } });
  cleanup.push(() => ws.terminate());
  const heard: any[] = [];
  let end: [number, string] | null = null;
  ws.on('close', (code, why) => (end = [code, String(why)]));
  const line = {
    ws, heard, own: 0, dialled: '',
    /** It no longer answers the server's questions whether it is still there. */
    silent: false,
    say: (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    /** The code and the word that it was closed with, once it is. */
    closed: async () => {
      await until('the line to be closed', () => !!end);
      return end!;
    },
  };
  ws.on('message', (m) => {
    const said = JSON.parse(String(m));
    if (said.type !== 'ping') heard.push(said);
    else if (!line.silent) line.say({ type: 'pong' });
  });
  const [{ socket }] = await once(ws, 'upgrade');
  Object.assign(line, { own: socket.localPort, dialled: addressOf(socket.remoteAddress, socket.remotePort) });
  if (ws.readyState !== WebSocket.OPEN) await once(ws, 'open');
  return line;
}
/** What the server answers instead of a line. */
async function refusedAt(way: string, headers: Record<string, string>) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${way}`, { headers });
  ws.on('error', () => {});
  cleanup.push(() => ws.terminate());
  const answer = await new Promise<IncomingMessage | null>((resolve) => ws.once('unexpected-response', (_request, r) => resolve(r)).once('open', () => resolve(null)));
  if (!answer) return 'let in';
  let text = '';
  for await (const d of answer) text += d;
  return `${answer.statusCode} ${JSON.parse(text).error}`;
}

const nonce = () => crypto.randomBytes(32);
/** It says who it is and hears what it is to the server, which has proved itself with that. */
async function greeted(keys: Keys, o: From = {}) {
  const line = await open(o);
  const mine = nonce();
  line.say({ type: 'link', v: 1, key: keys.publicKey, nonce: mine.toString('base64url') });
  await until('the server to say who it is', () => line.heard.length > 0);
  const [said] = line.heard.splice(0);
  const bytes = (text: string) => Buffer.from(text, 'base64url');
  const talk: Talk = { serverId: said.id, server: bytes(said.key), worker: bytes(keys.publicKey), workerNonce: mine, serverNonce: bytes(said.nonce), address: said.address };
  assert.deepEqual([said.type, said.v, said.id, said.key, said.nonce.length], ['server', 1, serverId(), serverKeys().publicKey, 43]);
  assert.ok(proves(serverSays(talk, said.state), talk.server, said.proof), 'the server has signed all that');
  return Object.assign(line, { talk, state: said.state as string });
}
type Greeted = Awaited<ReturnType<typeof greeted>>;
/** Its hello. `signs`: what it signs instead of what is true; `key`: with whose key. `more`: what it says besides the usual, or without it. */
function hello(g: Greeted, keys: Keys, startId: string, more: object = {}, signs: { startId?: string; key?: Keys } & Partial<Talk> = {}) {
  const { startId: signedStart = startId, key = keys, ...talk } = signs;
  const proof = signed(workerSays({ ...g.talk, ...talk }, signedStart), key.privateKey);
  g.say({ type: 'hello', proof, version: '1.0.69', host: 'garage', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: server, runs: [], startId, oneAddress: true, port: g.own, ...more });
}

let computers = 0;
/** A computer that has been approved. */
function approved() {
  const name = `Garage PC ${++computers}`;
  const keys = newKeys();
  const { id } = reg.approveComputer({ name, publicKey: keys.publicKey, approvedBy: 'admin' });
  cleanup.push(() => void reg.deleteWorker(id));
  /** A start of its program, or the same one again: it is let in, and has its welcome. */
  const comes = async (startId: string, more?: object, o?: From) => {
    const g = await greeted(keys, o);
    assert.equal(g.state, 'known');
    hello(g, keys, startId, more);
    await until('the welcome', () => g.heard.length > 0);
    assert.deepEqual([g.heard[0].type, g.heard[0].workerId, g.heard[0].name], ['welcome', id, name]);
    return g;
  };
  return { id, name, keys, comes };
}
const isOpen = ({ ws }: Greeted) => ws.readyState === WebSocket.OPEN;

/** What the server says to a request from this address: its status, with its own word when it refuses. */
async function ask(url: string, from: string, { headers, ...o }: RequestInit = {}) {
  const answer = await fetch(url, { ...o, headers: { 'x-forwarded-for': from, ...headers } });
  const text = await answer.text();
  return answer.ok ? answer.status : `${answer.status} ${JSON.parse(text).error}`;
}

/* ------------------------------------ let in ------------------------------------ */

test('both prove who they are, and a film\'s run goes over the line', async () => {
  assert.equal(WORKER_API.link, LINK);
  const pc = approved();
  const g = await greeted(pc.keys);
  assert.deepEqual([g.state, g.talk.address, reg.workerOnline(pc.id)], ['known', g.dialled, false]);
  hello(g, pc.keys, 'start-1');
  await until('the welcome', () => g.heard.length > 0);
  assert.deepEqual(g.heard.splice(0), [{ type: 'welcome', workerId: pc.id, name: pc.name, partReports: true, runs: [] }]);
  const { online, address, paired, version, host } = reg.listWorkers().find((w) => w.id === pc.id)!;
  assert.deepEqual([online, address, paired, version, host], [true, HOME, 'approved', '1.0.69', 'garage']);

  const input = inLibrary(sourceFile());
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-link-'));
  cleanup.push(() => removeAll(outDir));
  const run = reg.startRemoteJob(pc.id, `film-${pc.id}`, ['-i', input, '-hls_segment_filename', path.join(outDir, 'seg%d.ts'), path.join(outDir, 'ff.m3u8')], {
    input, outDir, film: { complete: () => false, has: () => false, tooLate: () => null, nameFor: (file) => file, arrived: () => {} },
  });
  await until('the run to be there', () => g.heard.some((m) => m.type === 'job.start'));
  const { args }: { args: string[] } = g.heard.find((m) => m.type === 'job.start');
  const [film, part] = [args[args.indexOf('-i') + 1], args[args.indexOf('-hls_segment_filename') + 1].replace('%d', '0')];
  const upload = { method: 'PUT', body: 'a part', headers: { 'content-type': 'application/octet-stream' } };
  assert.deepEqual([await ask(film, HOME), await ask(part, HOME, upload), await ask(film, OTHER)], [200, 200, '503 not_now']);
  assert.deepEqual(fs.readdirSync(outDir), ['seg0.ts']);

  // The line breaks and comes back, and the run goes on.
  g.ws.terminate();
  await until('the line to be gone', () => run.away === 'line');
  const { heard } = await pc.comes('start-1', { runs: [run.jobId] });
  assert.deepEqual(heard[0].runs, [{ jobId: run.jobId, do: 'keep' }]);
  assert.equal(run.exited, false);
});

test('only from the home network, and only so many at a time that haven\'t said who they are', async () => {
  assert.equal(await refusedAt(LINK, { 'x-forwarded-for': '203.0.113.7' }), '403 not_home');
  assert.equal(await refusedAt(LINK, { 'x-forwarded-for': HOME, origin: 'http://192.168.1.20:8484' }), '403 web_page');
  assert.equal(await refusedAt(LINK, {}), '403 this_computer');
  assert.equal(recentLogLines(2000).filter((l) => l.includes('refused at 203.0.113.7: ')).length, 1);
  const pc = approved();
  const lines = await Promise.all(Array.from({ length: 5 }, () => greeted(pc.keys)));
  assert.equal(await refusedAt(LINK, { 'x-forwarded-for': HOME }), '429 too_many_lines');
  // Who has proved it takes none of these places.
  hello(lines[0], pc.keys, 'start-1');
  await until('the welcome', () => lines[0].heard.length > 0);
  await open();
  assert.equal(await refusedAt(LINK, { 'x-forwarded-for': HOME }), '429 too_many_lines');
});

/* --------------------------------- not let in ----------------------------------- */

test('a proof that isn\'t right: the line is closed, and the present one isn\'t touched', async () => {
  const pc = approved();
  const present = await pc.comes('start-1');
  for (const [what, signs] of [
    ['with another key', { key: newKeys() }],
    ['for another start', { startId: 'start-1' }],
    ['for another address', { address: '192.168.1.77:8484' }],
    ['for another line', { serverNonce: nonce() }],
  ] as const) {
    const g = await greeted(pc.keys);
    hello(g, pc.keys, 'start-2', {}, signs);
    assert.deepEqual([(await g.closed())[0], g.heard], [4000, []], what);
  }
  for (const proof of [undefined, null, 5, '', 'x']) {
    const g = await greeted(pc.keys);
    hello(g, pc.keys, 'start-2', { proof });
    assert.equal((await g.closed())[0], 4000, `proof: ${proof}`);
  }
  assert.deepEqual([isOpen(present), reg.workerOnline(pc.id), present.heard.length], [true, true, 1]);
});

test('what isn\'t understood ends the line', async () => {
  const pc = approved();
  const link = (more: object = {}) => ({ type: 'link', v: 1, key: pc.keys.publicKey, nonce: nonce().toString('base64url'), ...more });
  for (const [first, code] of [
    ['no JSON', 4000], ['null', 4000], [{ type: 'pong' }, 4000], [{ type: 'hello', key: 'vw_x', serverUrl: server }, 4000],
    [link({ key: undefined }), 4000], [link({ key: pc.keys.publicKey.slice(1) }), 4000], [link({ nonce: 'short' }), 4000], [link({ v: undefined }), 4000],
    [link({ v: 2 }), 4011], [{ type: 'link', v: 2, something: 'else' }, 4011],
  ] as const) {
    const line = await open();
    line.say(first);
    assert.deepEqual([(await line.closed())[0], line.heard], [code, []], JSON.stringify(first));
  }
  const twice = await greeted(pc.keys);
  twice.say(link());
  assert.deepEqual([(await twice.closed())[0], twice.heard], [4000, []], 'a second link');

  // What a computer has to say with its proof.
  for (const [what, startId, more, code] of [
    ['no startId', '', {}, 4000], ['a startId that is no text', '', { startId: 5 }, 4000], ['no oneAddress', 'start-1', { oneAddress: undefined }, 4000], ['no address of the server', 'start-1', { serverUrl: 'x' }, 4002],
  ] as const) {
    const g = await greeted(pc.keys);
    hello(g, pc.keys, startId, more);
    assert.equal((await g.closed())[0], code, what);
  }
  assert.equal(reg.workerOnline(pc.id), false);
});

test('after a refusal nothing more is taken on that line', async () => {
  const pc = approved();
  const g = await greeted(pc.keys);
  hello(g, pc.keys, 'start-1', { proof: 'x' });
  hello(g, pc.keys, 'start-1');
  assert.equal((await g.closed())[0], 4000);
  const { online, lastSeenAt } = reg.listWorkers().find((w) => w.id === pc.id)!;
  assert.deepEqual([g.heard, online, lastSeenAt], [[], false, null], 'it was never there');
});

test('a server that doesn\'t know at which address it was reached proves nothing', async () => {
  const pc = approved();
  forgetsItsAddress = true;
  const line = await open().finally(() => (forgetsItsAddress = false));
  line.say({ type: 'link', v: 1, key: pc.keys.publicKey, nonce: nonce().toString('base64url') });
  assert.deepEqual([(await line.closed())[0], line.heard], [4000, []]);
});

test('a computer that was removed hears so, and one that isn\'t known as well: the server has signed it', async () => {
  const [sold, stranger] = [approved(), newKeys()];
  reg.deleteWorker(sold.id);
  for (const [keys, state] of [[sold.keys, 'removed'], [stranger, 'unknown']] as const) {
    // (That the proof is one for this very state, `greeted` has checked.)
    const g = await greeted(keys);
    assert.deepEqual([g.state, await g.closed()], [state, [4001, state]]);
  }

  // Removed before it has said hello.
  const pc = approved();
  const g = await greeted(pc.keys);
  reg.deleteWorker(pc.id);
  hello(g, pc.keys, 'start-1');
  assert.deepEqual([await g.closed(), g.heard], [[4001, 'removed'], []]);
});

/* ------------------------------ two starts, one computer ------------------------------ */

test('another start with the same key is refused while the first is there, and let in after its goodbye', async () => {
  const pc = approved();
  const first = await pc.comes('start-1');
  for (let i = 0; i < 2; i++) {
    const second = await greeted(pc.keys, { from: OTHER });
    hello(second, pc.keys, 'start-2');
    assert.deepEqual([await second.closed(), second.heard], [[4009, 'taken'], []]);
  }
  assert.deepEqual([isOpen(first), first.heard.length], [true, 1]);
  assert.equal(recentLogLines(2000).filter((l) => l.includes(`refused at ${OTHER}: `)).length, 1);
  first.say({ type: 'goodbye', why: 'stop' });
  await until('the goodbye', () => !reg.workerOnline(pc.id));
  await pc.comes('start-2', {}, { from: OTHER });
});

test('another start is let in as soon as the first has said nothing for 10 s', async (t) => {
  const usual = { ...workerSocketTiming.keeps };
  t.after(() => void Object.assign(workerSocketTiming.keeps, usual));
  assert.equal(usual.quietMs, 10_000);
  workerSocketTiming.keeps = { pingMs: 250, quietMs: 1500 };
  const pc = approved();
  const first = await pc.comes('start-1');
  // It lives by its answers alone.
  await sleep(2500);
  assert.ok(isOpen(first));
  first.silent = true;
  const second = await greeted(pc.keys);
  hello(second, pc.keys, 'start-2');
  assert.equal((await second.closed())[0], 4009);
  assert.equal((await first.closed())[0], 1006, 'cut');
  await until('the line to be gone', () => !reg.workerOnline(pc.id));
  await pc.comes('start-2');
});

test('the same start takes the place of its own line', async () => {
  const pc = approved();
  const first = await pc.comes('start-1');
  const second = await pc.comes('start-1');
  assert.deepEqual([await first.closed(), isOpen(second), reg.workerOnline(pc.id)], [[4003, 'replaced'], true, true]);
});

test('the name of a start has 300 characters at most, and one as long as that takes the place of its own line', async () => {
  const pc = approved();
  const [longest, tooLong] = ['s'.repeat(300), 's'.repeat(301)];
  const first = await pc.comes(longest);
  const second = await pc.comes(longest);
  assert.deepEqual(await first.closed(), [4003, 'replaced']);
  const third = await greeted(pc.keys);
  hello(third, pc.keys, tooLong);
  assert.deepEqual([await third.closed(), third.heard, isOpen(second)], [[4000, 'not understood'], [], true]);

  // A worker by command may say what it likes.
  const { worker: { id }, key } = reg.createWorker('By command, with a long name');
  cleanup.push(() => void reg.deleteWorker(id));
  for (let i = 0; i < 2; i++) {
    const line = await open({}, '/api/v1/workers/connect');
    line.say({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: server, startId: tooLong, port: line.own });
    await until('the welcome', () => line.heard.length > 0);
    assert.equal(line.heard[0].type, 'welcome');
  }
});

test('a line without its hello is cut after 10 s, also when it has said who it is', async (t) => {
  assert.equal(workerSocketTiming.identifyMs, 10_000);
  t.after(() => void (workerSocketTiming.identifyMs = 10_000));
  workerSocketTiming.identifyMs = 1500;
  const pc = approved();
  const at = performance.now();
  const [quiet, g] = [await open(), await greeted(pc.keys)];
  assert.deepEqual([(await quiet.closed())[0], (await g.closed())[0]], [1006, 1006]);
  assert.ok(performance.now() - at >= 1500);
  assert.deepEqual([quiet.heard, g.heard], [[], []], 'no question before the hello');
});

/* ------------------------------ somebody in between ------------------------------ */

test('a line that has another port here than at its computer has come through somebody, and is refused', async () => {
  fromHere();
  const pc = approved();
  const knocks = async (o: From, more?: object) => {
    const g = await greeted(pc.keys, o);
    hello(g, pc.keys, 'start-1', more);
    return g;
  };
  const between = await goBetween(port);
  for (const [what, g] of [
    ['it says another port', await knocks({ from: null }, { port: 1 })], ['it says none', await knocks({ from: null }, { port: undefined })], ['a real go-between', await knocks({ from: null, at: between })],
  ] as const) assert.deepEqual([await g.closed(), g.heard], [[4010, 'proxied'], []], what);
  // Straight it is let in.
  (await pc.comes('start-1', {}, { from: null })).ws.close();
  await until('the line to be gone', () => !reg.workerOnline(pc.id));

  runsIn.container = true;
  const g = await pc.comes('start-1', {}, { from: null, at: between });
  assert.notEqual(g.talk.address, g.dialled, 'the computer can see that by the address');
});

test('a go-between that is trusted and names the computer lets it in, from where that one is', async () => {
  const pc = approved();
  await pc.comes('start-1', {}, { from: null, at: await goBetween(port, HOME) });
  assert.equal(reg.listWorkers().find((w) => w.id === pc.id)!.address, HOME);
});

/* --------------------------------- the report --------------------------------- */

/** Sends a hardware report. */
const sends = (from: string, headers: Record<string, string>) => ask(`${server}${WORKER_API.report}`, from, { method: 'POST', body: JSON.stringify({ report: report([processor()]) }), headers: { 'content-type': 'application/json', ...headers } });
/** A ticket that it gets on its line. */
async function ticketFor(g: Greeted, purpose: 'network' | 'report'): Promise<string> {
  g.heard.length = 0;
  g.say({ type: 'ticket', for: purpose });
  await until('the ticket', () => g.heard.some((m) => m.type === 'ticket'));
  const m = g.heard.find((x) => x.type === 'ticket');
  assert.equal(m.for, purpose);
  return m.ticket;
}

test('a hardware report comes with a ticket for that: once, from its own address', async () => {
  const pc = approved();
  const g = await pc.comes('start-1');
  const ticket = await ticketFor(g, 'report');
  const no = '401 unauthorized';
  assert.equal(await sends(OTHER, { 'x-worker-ticket': ticket }), no, 'from another address');
  assert.equal(await ask(`${server}${WORKER_API.line}`, HOME, { headers: { 'x-worker-ticket': ticket } }), no, 'for a test of the line');
  assert.equal(await sends(HOME, { 'x-worker-ticket': await ticketFor(g, 'network') }), no, 'with a ticket for a test of the line');
  assert.equal(await sends(HOME, { 'x-worker-key': pc.keys.publicKey }), no, 'with its key');
  assert.equal(reg.workerReport(pc.id), null);
  assert.equal(await sends(HOME, { 'x-worker-ticket': ticket }), 200);
  assert.deepEqual(reg.workerReport(pc.id)!.methods.map((m) => m.hwAccel), ['none']);
  assert.equal(await sends(HOME, { 'x-worker-ticket': ticket }), no, 'a second time');
});

test('a ticket for the report is good for 30 s', async (t) => {
  const pc = approved();
  const g = await pc.comes('start-1');
  const tickets = [await ticketFor(g, 'report'), await ticketFor(g, 'report')];
  const now = performance.now();
  const clock = t.mock.method(performance, 'now', () => now + 29_000);
  assert.equal(takeTicket(tickets[0], 'report', HOME), pc.id);
  clock.mock.mockImplementation(() => now + 31_000);
  assert.equal(takeTicket(tickets[1], 'report', HOME), null);
});

test('a worker by command gets no ticket for the report, which comes with its key as ever', async () => {
  const { worker: { id }, key } = reg.createWorker('By command');
  cleanup.push(() => void reg.deleteWorker(id));
  const line = await open({}, '/api/v1/workers/connect');
  line.say({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: server, startId: 'start-1', oneAddress: true, port: line.own });
  for (const purpose of ['report', 'something else', 'network']) line.say({ type: 'ticket', for: purpose });
  await until('a ticket', () => line.heard.some((m) => m.type === 'ticket'));
  assert.deepEqual(line.heard.filter((m) => m.type === 'ticket').map((m) => m.for), ['network']);
  assert.equal(await sends(HOME, { 'x-worker-key': key }), 200);
  assert.equal(reg.workerReport(id)!.methods.length, 1);
});

/* ------------------------------------ the end ------------------------------------ */

test('a computer that is removed is told so before its line is cut, and hears it signed when it comes again', async () => {
  const pc = approved();
  const before = new Set(app.websocketServer.clients);
  const g = await pc.comes('start-1');
  const [here] = [...app.websocketServer.clients].filter((c) => !before.has(c));
  const does: string[] = [];
  const { send, terminate } = here;
  here.send = ((m: string, ...more: []) => {
    does.push(JSON.parse(m).type);
    return send.call(here, m, ...more);
  }) as typeof here.send;
  here.terminate = () => {
    does.push('cut');
    terminate.call(here);
  };
  g.heard.length = 0;
  reg.deleteWorker(pc.id);
  assert.deepEqual(does, ['removed', 'cut']);
  assert.equal((await g.closed())[0], 1006);
  // (The word can be lost with the line.)
  assert.deepEqual(g.heard.filter((m) => m.type !== 'removed'), []);
  assert.equal((await greeted(pc.keys)).state, 'removed');
});

const goodbyes = () => db.all<{ user_id: string | null; message: string }>("SELECT * FROM activity WHERE type = 'worker.leave' ORDER BY id").map((l) => [l.user_id, l.message]);

test('a computer that leaves for good is forgotten, and Activity says so', async () => {
  const pc = approved();
  const [replaced, g] = [await pc.comes('start-1'), await pc.comes('start-1')];
  await replaced.closed();
  g.say({ type: 'leaves' });
  await g.closed();
  assert.deepEqual([reg.workerPaired(pc.id), standing(pc.keys.publicKey), goodbyes()], [false, 'removed', [[null, `${pc.name} has left`]]]);
});

test('a computer leaves for good and Activity can\'t say so: it is forgotten all the same, and the log says which of the two failed', async () => {
  const pc = approved();
  const g = await pc.comes('start-1');
  const before = goodbyes();
  db.exec("CREATE TRIGGER no_activity BEFORE INSERT ON activity WHEN NEW.type = 'worker.leave' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  cleanup.push(() => db.exec('DROP TRIGGER IF EXISTS no_activity'));
  g.say({ type: 'leaves' });
  await g.closed();
  assert.deepEqual([reg.workerPaired(pc.id), standing(pc.keys.publicKey), goodbyes()], [false, 'removed', before]);
  const said = recentLogLines(1000).filter((l) => l.includes(pc.name) && l.includes('disk is full'));
  assert.equal(said.length, 1);
  assert.match(said[0], /has left for good, and Activity could not say so/);
});

test('a worker by command can\'t be made to leave by that word', async () => {
  const { worker: { id }, key } = reg.createWorker('By command, and stays');
  cleanup.push(() => void reg.deleteWorker(id));
  const before = goodbyes();
  const line = await open({}, '/api/v1/workers/connect');
  line.say({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: server, port: line.own });
  line.say({ type: 'leaves' });
  // (The answer to this shows that the server has read that.)
  line.say({ type: 'ticket', for: 'network' });
  await until('the ticket', () => line.heard.some((m) => m.type === 'ticket'));
  assert.deepEqual([reg.workerOnline(id), goodbyes()], [true, before]);
});

test('the disk is full when a computer wants to leave: it is still there, its line goes on, and the log says why', async () => {
  const pc = approved();
  const g = await pc.comes('start-1');
  const before = goodbyes();
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'approvedComputers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  const thereIsRoom = () => db.exec('DROP TRIGGER IF EXISTS disk_full');
  cleanup.push(thereIsRoom);
  g.say({ type: 'leaves' });
  await ticketFor(g, 'network');
  assert.deepEqual([reg.workerOnline(pc.id), goodbyes()], [true, before]);
  assert.equal(recentLogLines(1000).filter((l) => l.includes(pc.name) && l.includes('disk is full')).length, 1);
  thereIsRoom();
  g.say({ type: 'leaves' });
  await g.closed();
  assert.deepEqual([reg.workerPaired(pc.id), goodbyes()], [false, [...before, [null, `${pc.name} has left`]]]);
});
