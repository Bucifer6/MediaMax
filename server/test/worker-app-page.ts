// Vibe Worker's page for the tests: the real program, pressed through its own page as a browser does it, and a real server here that it helps. Its search is made up, for a
// computer has only one network, and what its hardware can do is found out by the real FFmpeg, but for how fast that is. For the tests
// worker-app-setup, worker-app-lost, worker-app-ended, worker-app-status and worker-app-beside.
import { after, afterEach, mock, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { HwDetectReport } from '@mediamax/shared';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
type WorkerPage = import('../src/worker/workerPage.ts').WorkerPage;
type PageAction = import('../src/worker/workerPage.ts').PageAction;
type SessionAnswer = import('../src/worker/pageData.ts').SessionAnswer;
type PairedServer = import('../src/worker/identity.ts').PairedServer;
type AskedServer = import('../src/worker/identity.ts').AskedServer;

process.env.VIBE_PAIR_THIS_COMPUTER = '1'; // both are on this computer
const { buildApp } = await import('../src/app.ts');
const { createUser } = await import('../src/services/auth.ts');
const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { serverId } = await import('../src/services/settings.ts');
const { approve, joinLimits, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { approvedComputers, saveApproved } = await import('../src/services/workers/computers.ts');
const { gateLimits } = await import('../src/services/workers/gate.ts');
const { makeTicket } = await import('../src/worker/pageKeys.ts');
const { sleep, until } = await import('./film-fake.ts');
const { newHome, start } = await import('./worker-app.ts');
type Home = import('./worker-app.ts').Home;

export const MINUTE = 60_000;

/* ---------------------------------- the server ---------------------------------- */

/** The server's clock is so much `ahead`. */
export const clock = { ahead: 0 };
const now = performance.now.bind(performance);
mock.method(performance, 'now', () => now() + clock.ahead);

/** This server at one more port, or at this one. All that it is asked for there is noted. */
export async function another(t?: TestContext, port = 0) {
  const one = await buildApp();
  const asked: string[] = [];
  const note = (req: { url?: string }) => void asked.push(req.url!.replace(/^.*\//, ''));
  one.server.prependListener('request', note).prependListener('upgrade', note);
  await one.listen({ port, host: '127.0.0.1' });
  t?.after(() => one.close());
  return { port: (one.server.address() as AddressInfo).port, asked, closes: () => one.close(), lines: () => one.websocketServer.clients.size, cut: () => one.websocketServer.clients.forEach((ws) => ws.terminate()), say: (m: object) => one.websocketServer.clients.forEach((ws) => ws.send(JSON.stringify(m))) };
}
export const home = await another();
setMayAsk(true);
export const admin = await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
Object.assign(joinLimits, { begunPerAddress: 1000, begun: 1000, begunUnknownPlace: 1000 });
gateLimits.lines = 1000;
after(home.closes);

export const theRequest = async () => {
  await until('somebody to ask', () => waiting().length === 1);
  return waiting()[0]!;
};

/* ---------------------------------- the computer ---------------------------------- */

/**
 * Runs before the program does. `found.json` in its home says which servers answer its search; `ahead.json` how much its clock is ahead; `approved.json` what happens when the
 * server says that it is approved, before the program can read that: it `ends` hard, or the word is `lost` with the line; with `breaks` something goes wrong in it that
 * nobody expects. A test of the speed says at once that it can't be measured. (What the search asks is in `asked.txt`.)
 */
export const FIRST = `
  const { EventEmitter } = require('node:events');
  const [fs, os, net, path, dgram, child] = ['fs', 'os', 'net', 'path', 'dgram', 'child_process'].map((name) => require('node:' + name));
  const read = (name, or) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
    } catch {
      return or;
    }
  };
  const clock = Date.now;
  let ahead = 0;
  const look = () => void (ahead = read('ahead.json', 0));
  look();
  setInterval(look, 50).unref();
  const breaks = setInterval(() => {
    if (!fs.existsSync(path.join(__dirname, 'breaks'))) return;
    clearInterval(breaks);
    void Promise.reject(new Error('nobody waits for this'));
    throw new Error('something broke');
  }, 50).unref();
  Date.now = () => clock() + ahead;

  const { networkInterfaces } = os;
  os.networkInterfaces = () => ({ ...networkInterfaces(), athome: [{ address: '192.168.77.5', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null }] });
  dgram.createSocket = () => {
    const socket = new EventEmitter();
    return Object.assign(socket, {
      unref: () => socket, close: () => {}, setBroadcast: () => {},
      bind: (_port, _address, done) => setImmediate(done),
      send: (question, _port, _to, done) => {
        fs.appendFileSync(path.join(__dirname, 'asked.txt'), String(question).trim() + '\\n');
        for (const server of read('found.json', [])) setImmediate(() => socket.emit('message', Buffer.from(JSON.stringify({ vibe: 'here', v: 1, ...server })), { address: '127.0.0.1', port: 8484 }));
        done();
      },
    });
  };

  const { push } = net.Socket.prototype;
  net.Socket.prototype.push = function (piece, ...more) {
    const what = piece?.includes('"approved"') && read('approved.json', null);
    if (what === 'ends') process.kill(process.pid, 'SIGKILL');
    if (what !== 'lost') return push.call(this, piece, ...more);
    this.destroy();
    return false;
  };

  const { spawn } = child;
  child.spawn = (file, args, ...more) => (args?.includes?.('-benchmark') ? spawn(process.execPath, ['-e', 'process.exit(1)'], ...more) : spawn(file, args, ...more));
`;

/** For `first`: its minutes last a tenth of a second. */
export const QUICK = 'const every = setInterval; globalThis.setInterval = (f, ms, ...more) => every(f, ms === 60_000 ? 100 : ms, ...more);';

/** What its database has under this key. (One that was ended hard is put in order when it is opened next, and nobody can read meanwhile.) */
function row({ settings }: Home, key: string): unknown {
  const db = new DatabaseSync(path.join(settings, 'worker.db'), { readOnly: true, timeout: 5000 });
  try {
    const { value } = (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) ?? { value: 'null' }) as { value: string };
    return JSON.parse(value);
  } finally {
    db.close();
  }
}
export const write = ({ home }: Home, name: string, what: unknown) => fs.writeFileSync(path.join(home, name), JSON.stringify(what));

/** Its page in a tab, once somebody has opened that with the key. */
export async function tab(its: Home, { port, startId }: { port: number; startId: string }) {
  const origin = `http://127.0.0.1:${port}`;
  const ask = (at: string, headers: Record<string, string>, body?: object) =>
    fetch(`${origin}/local/${at}`, { headers: { ...headers, ...(body && { origin }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  const itsClock = path.join(its.home, 'ahead.json');
  const ticket = makeTicket(fs.readFileSync(path.join(its.key, 'page.key')), { startId, port, at: Date.now() + (fs.existsSync(itsClock) ? Number(fs.readFileSync(itsClock, 'utf8')) : 0) });
  const { secret } = (await (await ask('open', {}, { ticket })).json()) as { secret: string };
  const page = {
    state: async (secretOf: string | null = secret) => (await (await ask('state', secretOf === null ? {} : { 'x-vibe-tab': secretOf })).json()) as WorkerPage,
    press: async (what: PageAction, body: object = {}) => assert.equal((await ask(`do/${what}`, { 'x-vibe-tab': secret }, body)).status, 204, what),
    report: async () => (await (await ask('report', { 'x-vibe-tab': secret })).json()) as HwDetectReport,
    pause: async (on: boolean) => assert.equal((await ask('pause', {}, { on })).status, 204),
    /** The page, once it is like that. */
    is: async (what: string, ok: (p: WorkerPage & { full: NonNullable<WorkerPage['full']> }) => unknown, ms = 40_000) => {
      let last: WorkerPage | null = null;
      for (const begun = Date.now(); Date.now() - begun < ms; await sleep(50)) {
        last = await page.state();
        if (ok(last as Parameters<typeof ok>[0])) return last as Parameters<typeof ok>[0];
      }
      return assert.fail(`Waited ${ms} ms: ${what}. The page says ${JSON.stringify(last)}`);
    },
  };
  return page;
}

/** The program on this computer, and its page in a tab. `first`: more that runs before it. `args`: what it is started with. */
export async function computer(its: Home = newHome(), { first = '', port = home.port, args = [] as string[] } = {}) {
  write(its, 'found.json', [{ id: serverId(), name: getBranding().serverName, version: config.version, port }]);
  fs.writeFileSync(path.join(its.settings, 'test.json'), '{ "thisComputer": true }');
  const at = path.join(its.page, 'page.json');
  fs.rmSync(at, { force: true });
  const p = start(its, args, { first: FIRST + first });
  await until(() => `its page: ${p.said()}`, () => fs.existsSync(at) && fs.readFileSync(at, 'utf8').endsWith('}'), 30_000);
  const where = JSON.parse(fs.readFileSync(at, 'utf8')) as { port: number; startId: string };
  const page = await tab(its, where);
  const pc = {
    its, page, where, said: p.said, exitCode: p.exitCode, endInput: p.endInput,
    /** It is ended hard, as by a power cut, and started again. */
    again: async () => {
      await p.kill();
      return computer(its, { first, port, args });
    },
    kill: p.kill,
    /** What is stored there of its server. */
    stored: () => (row(its, 'workerServer') ?? {}) as { paired?: PairedServer | null; asked?: AskedServer | null },
    /** Its key at its server, by which that knows it. */
    key: () => (row(its, 'workerIdentity') as { publicKey: string }).publicKey,
  };
  running.add(pc);
  return pc;
}
export type Computer = Awaited<ReturnType<typeof computer>>;
/** What the icon of a session asks: it is no browser, and has no secret. */
export const icon = async ({ where: { port } }: Pick<Computer, 'where'>, body: object) =>
  (await fetch(`http://127.0.0.1:${port}/local/session`, { method: 'POST', headers: { 'x-vibe-worker': '1' }, body: JSON.stringify(body) })).json() as Promise<SessionAnswer>;
export const quiet = { session: 1, idleMs: 3_600_000, fullScreen: false, locked: false, remote: false };
/** Ended after each test. */
export const running = new Set<{ kill(): Promise<void> }>();
afterEach(async () => {
  for (const { kill } of running) await kill();
  running.clear();
  saveApproved([]);
  await until('all lines to be gone', () => home.lines() === 0 && !waiting().length);
});

const isReady = ({ step, status: s }: WorkerPage) => step === 'status' && s?.link === 'ok' && !s.testing && !s.broken && !s.paused;
export const ready = ({ page }: Computer) => page.is('Ready', isReady);
export const at = (step: WorkerPage['step']) => (p: WorkerPage) => p.step === step;

/** From the start to where it asks a server that it has found. */
export async function finds({ page }: Computer) {
  await page.press('name', { name: 'Garage PC' });
  const { full } = await page.is('a server', (p) => p.full.search?.found[0]);
  return full.search!.found[0]!;
}
/** It has asked, and both sides show a code. */
export async function asks(pc: Computer) {
  await pc.page.press('connect', { key: (await finds(pc)).key });
  return code(pc);
}
export async function code({ page }: Computer) {
  const { full } = await page.is('a code', (p) => p.full.pairing?.code);
  return full.pairing!.code!;
}
export const approves = async () => approve((await theRequest()).id, admin);
/** A computer that this server knows and that is through with its setup. As a tray app it has its icon, without whose word on Remote Desktop no card is tested. */
export async function helper(...o: Parameters<typeof computer>) {
  const pc = await computer(...o);
  if (o[1]?.args?.includes('--tray')) await icon(pc, quiet);
  await asks(pc);
  await approves();
  await pc.page.is('the test', at('hardware'));
  await pc.page.press('continue', { step: 'hardware' });
  await pc.page.press('continue', { step: 'done' });
  await ready(pc);
  return pc;
}
export const itsId = (pc: Computer) => approvedComputers().find(({ publicKey }) => publicKey === pc.key())!.id;
