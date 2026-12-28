// Remote worker sockets: a connection that never says hello with a valid key is dropped after the hello deadline,
// whatever else it sends; a paired worker that answers pings stays. On the other side, the worker program gives up a
// server that goes silent, pauses its converter when the server says so, stands between the two with its relay, lets its
// converters go on while the connection is gone, has them give way to the other programs of its computer, and says how that one is and
// how fast.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { HwDetectReport, HwDevice } from '@mediamax/shared';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { attach, createWorker, deleteWorker, onWorkerChange, startRemoteJob, workerOnline } = await import('../src/services/workers/registry.ts');
const { ffmpegAvailable } = await import('../src/services/transcoder.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { FAKE, REMOVE, lacking, until } = await import('./film-fake.ts');
type Line = import('./film-fake.ts').Line;
const { ask, body, filmJob } = await import('./film-jobs.ts');
const { WebSocket, WebSocketServer } = await import('ws');
const { pauseBefore, raiseToNormal } = await import('../src/worker/main.ts');
const { Guest } = await import('../src/worker/guest.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { db } = await import('../src/db.ts');
const { belowNormal } = await import('../src/util/lowPriority.ts');
type WorkerTiming = (typeof import('../src/worker/main.ts'))['workerTiming'];
type RelayTiming = (typeof import('../src/worker/relay.ts'))['relayTiming'];
type GuestTiming = (typeof import('../src/worker/guest.ts'))['guestTiming'];
type SpeedTiming = (typeof import('../src/services/speedTest.ts'))['speedTiming'];
type SpeedWatch = (typeof import('../src/services/hwdetect.ts'))['speedWatch'];
type GuestState = import('../src/services/workers/protocol.ts').GuestState;

workerSocketTiming.pingMs = 50;
workerSocketTiming.quietMs = 400;
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/workers/connect`;
const sockets: InstanceType<typeof WebSocket>[] = [];
after(async () => {
  for (const s of sockets) s.terminate();
  await app.close();
});

async function open() {
  const ws = new WebSocket(url);
  sockets.push(ws);
  await once(ws, 'open');
  const closed = once(ws, 'close').then(() => Date.now());
  return { ws, closed };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const within = (p: Promise<number>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

test('a socket that keeps sending but never says hello is dropped after the hello deadline', async () => {
  const { ws, closed } = await open();
  const opened = Date.now();
  const chatter = setInterval(() => ws.readyState === 1 && ws.send('{}'), 30);
  try {
    const at = await within(closed, 3000);
    assert.ok(at, 'still open 3 s later');
    // The server's clock starts when the socket connects, a moment before 'open' reaches the test (a few ms under load).
    assert.ok(at - opened >= 300, `closed after ${at - opened} ms`);
  } finally {
    clearInterval(chatter);
  }
});

test('a paired worker whose hello has an odd host is let in all the same', async () => {
  for (const host of [{ toString: 1 }, ['h'], 7, null]) {
    const { ws } = await open();
    const welcome = new Promise((done) => ws.on('message', (m: Buffer) => JSON.parse(String(m)).type === 'welcome' && done('welcome')));
    ws.send(JSON.stringify({ type: 'hello', key: createWorker('Odd host').key, version: 't', host, platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }));
    assert.equal(await within(welcome, 1500), 'welcome', JSON.stringify(host));
    ws.close();
  }
});

test('a paired worker that answers pings stays connected past the deadline', async () => {
  const { key } = createWorker('Socket test');
  const { ws, closed } = await open();
  const got: string[] = [];
  let takes: unknown;
  ws.on('message', (m: Buffer) => {
    const msg = JSON.parse(String(m));
    got.push(msg.type);
    if (msg.type === 'welcome') takes = msg.partReports;
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
  });
  ws.send(JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }));
  assert.equal(await within(closed, 1500), null, 'dropped');
  assert.ok(got.includes('welcome'));
  assert.equal(takes, true, 'it takes reports from the middle of a hardware test');
  ws.close();
});

test('a removed worker: its line is cut, not asked to close, and no other line of it gets in', async (t) => {
  // No line is to end because it was silent.
  const usual = workerSocketTiming.quietMs;
  t.after(() => void (workerSocketTiming.quietMs = usual));
  workerSocketTiming.quietMs = 10_000;
  const { worker, key } = createWorker('Removed');
  const hello = JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' });
  const line = async (address = url) => {
    const ws = new WebSocket(address);
    sockets.push(ws);
    const heard: string[] = [];
    ws.on('message', (m: Buffer) => void heard.push(JSON.parse(String(m)).type));
    await once(ws, 'open');
    return { ws, heard, code: once(ws, 'close').then(([code]) => code as number) };
  };
  const welcomed = async () => {
    const l = await line();
    l.ws.send(hello);
    await until('the welcome', () => l.heard.includes('welcome'));
    return l;
  };
  const replaced = await welcomed();
  const present = await welcomed();
  assert.equal(await replaced.code, 4003, 'one that is replaced is asked to close, and told why');
  // This one has shown its key, and hasn't said hello yet.
  const waiting = await line(`${url}?key=${key}`);

  assert.equal(deleteWorker(worker.id), true);
  assert.equal(await present.code, 1006, 'cut');
  waiting.ws.send(hello);
  assert.equal(await waiting.code, 4001);
  assert.equal(workerOnline(worker.id), false);
});

/** Until the end of the test: how often workers are asked, and when they are given up. */
function timing(t: { after(f: () => void): void }, o: Partial<typeof workerSocketTiming>) {
  const usual = { ...workerSocketTiming };
  t.after(() => void Object.assign(workerSocketTiming, usual));
  Object.assign(workerSocketTiming, o);
}
/** A line of a worker that has been let in. `runs`: it can keep its runs. It answers when it is asked, or never says another word. */
async function welcomed(o: { key?: string; runs?: string[]; answers: boolean }) {
  const { ws, closed } = await open();
  const heard: { type: string; runs?: unknown }[] = [];
  ws.on('message', (m: Buffer) => {
    heard.push(JSON.parse(String(m)));
    if (o.answers && heard.at(-1)!.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
  });
  const at = Date.now();
  ws.send(JSON.stringify({ type: 'hello', key: o.key ?? createWorker('Line').key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', ...(o.runs && { runs: o.runs }) }));
  await until('the welcome', () => heard.length > 0);
  assert.equal(heard[0].type, 'welcome');
  return { ws, closed, heard, at, asked: () => heard.filter((m) => m.type === 'ping').length };
}

test('a worker that can keep its runs is asked more often and given up sooner', async (t) => {
  timing(t, { pingMs: 20_000, quietMs: 60_000, keeps: { pingMs: 50, quietMs: 200 } });
  const [there, older] = [await welcomed({ runs: [], answers: true }), await welcomed({ answers: false })];
  const silent = await welcomed({ runs: [], answers: false });
  const at = await within(silent.closed, 3000);
  assert.ok(at, 'still open 3 s later');
  assert.ok(at - silent.at >= 190, `closed after ${at - silent.at} ms`);
  assert.ok(silent.asked() > 0);
  assert.equal(await within(Promise.race([there.closed, older.closed]), 1000), null, 'one that answers, and an older one, stay');
  assert.ok(there.asked() >= 5, `asked ${there.asked()} times`);
  assert.equal(older.asked(), 0);
});

test('one that hears of a worker fails at it: the others hear all the same, and the worker is gone once its line has closed', async (t) => {
  const { worker, key } = createWorker('Heard of');
  const heard: boolean[] = [];
  t.after(onWorkerChange(() => {
    throw new Error('it can\'t deal with that');
  }));
  t.after(onWorkerChange(() => void heard.push(workerOnline(worker.id))));
  const { ws, closed } = await welcomed({ key, answers: true });
  assert.equal(heard.at(-1), true);
  ws.close();
  await closed;
  await until('the word that it is gone', () => heard.at(-1) === false);
  assert.equal(workerOnline(worker.id), false);
  const lines = recentLogLines(5000).filter((l) => /\[WARN\] workers: .*: it can't deal with that$/.test(l));
  assert.ok(lines.length >= 2, `${lines.length} lines in the log`);
});

test('a server that stood still doesn\'t give up a worker that is there', async (t) => {
  timing(t, { keeps: { pingMs: 50, quietMs: 200 } });
  const lines = [await welcomed({ runs: [], answers: true }), await welcomed({ answers: true })];
  for (let i = 0; i < 3; i++) {
    // Longer than either of them may be silent.
    for (const end = Date.now() + 500; Date.now() < end; );
    assert.equal(await within(Promise.race(lines.map((l) => l.closed)), 300), null);
  }
});

test('a new line of a worker takes the place of its old one: its run goes on, and what comes late on the old one shows that it is alive, but a goodbye no longer counts, nor what the run waited for', async () => {
  const { worker, key } = createWorker('Two lines');
  const old = await welcomed({ key, runs: [], answers: true });
  const film = { complete: () => false, has: () => false, tooLate: () => null, nameFor: (file: string) => file, arrived: () => {} };
  const run = startRemoteJob(worker.id, 'film-lines', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t', film });
  await until('the run to be there', () => old.heard.some((m) => m.type === 'job.start'));
  // It doesn't hear any more that its old line is being closed.
  old.ws.pause();
  const present = await welcomed({ key, runs: [run.jobId], answers: true });
  assert.deepEqual(present.heard[0].runs, [{ jobId: run.jobId, do: 'keep' }]);
  const { heardAt } = run;
  old.ws.send(JSON.stringify({ type: 'goodbye' }));
  old.ws.send(JSON.stringify({ type: 'job.alive', jobId: run.jobId, waitsFor: 'network' }));
  await until('what comes on the old line', () => run.heardAt > heardAt);
  assert.deepEqual([run.exited, run.away, run.waitsFor, workerOnline(worker.id)], [false, null, null, true]);
  present.ws.send(JSON.stringify({ type: 'job.alive', jobId: run.jobId, waitsFor: 'converter' }));
  await until('the word on the present one', () => run.waitsFor === 'converter');
  present.ws.send(JSON.stringify({ type: 'goodbye' }));
  await until('the goodbye to arrive', () => !workerOnline(worker.id));
  assert.equal(run.away, 'goodbye');
  run.kill('SIGKILL');
});

test('after a goodbye nothing more is said on the line, and one that is left open is cut, whatever still comes on it', async (t) => {
  timing(t, { keeps: { pingMs: 50, quietMs: 200 } });
  const { worker, key } = createWorker('Hangs while it closes');
  const line = await welcomed({ key, runs: [], answers: true });
  await until('a ping', () => line.asked() > 0);
  // It goes on as if it were there.
  const chatter = setInterval(() => line.ws.readyState === 1 && line.ws.send(JSON.stringify({ type: 'pong' })), 20);
  t.after(() => clearInterval(chatter));
  const at = Date.now();
  line.ws.send(JSON.stringify({ type: 'goodbye' }));
  await until('the goodbye to arrive', () => !workerOnline(worker.id));
  // What was said before that is here when this is answered.
  line.ws.ping();
  await once(line.ws, 'pong');
  const { length } = line.heard;
  const cut = await within(line.closed, 3000);
  assert.deepEqual(line.heard.slice(length), []);
  assert.ok(cut, 'still open 3 s later');
  assert.ok(cut - at >= 190, `closed after ${cut - at} ms`);
});

/* ---------------------------- a silent server ---------------------------- */

const noFfmpeg = !ffmpegAvailable() && 'ffmpeg not installed';
/** How long the server may be silent in these tests, and how long the worker waits before it connects again. */
const SILENCE = 1500;
const BACKOFF = 1000;

/** One connection of a worker, as its server sees it. */
interface Link {
  at: number;
  ws: InstanceType<typeof WebSocket> | null;
  raw: Socket;
  /** The connection on which the converter there waits for its film: it is closed when that one is killed. */
  converter: Socket | null;
  closed: boolean;
  /** What the worker has said. */
  heard: { type: string; detecting?: boolean; runs?: string[]; startId?: string; cardTests?: boolean; guest?: GuestState; oneAddress?: boolean; why?: string; running?: boolean; jobId?: string; data?: string; message?: string; code?: number | null; signal?: string | null; waitsFor?: string | null; again?: boolean }[];
}
/** What the server says to an upload. */
interface Refusal { status: number; error: string; message: string }

/**
 * What the process of a worker program runs, in the server's folder. The same for every test: what a test wants of it comes in
 * its environment, as JSON.
 */
const WORKER = `
  const o = JSON.parse(process.env.WORKER_TEST);
  // It also takes a word from the test: its clock is put forward, as after a sleep, or back; it is held up; other programs leave
  // more of the memory free, or less; a signal has come; a speed test with this command begins (it says so, and how that ended).
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead;
  let memory = o.freeMemory;
  process.on('message', async ({ sleptMs = 0, heldUpMs = 0, freeMemory = memory, signal, speedTest }) => {
    ahead += sleptMs;
    memory = freeMemory;
    for (const till = performance.now() + heldUpMs; performance.now() < till; );
    if (signal) process.emit(signal);
    if (!speedTest) return;
    const test = (await import('./src/services/speedTest.ts')).runSpeed(speedTest);
    console.log('Speed test begins');
    console.log('Speed test: ' + (await test).ended);
  });
  // The test's own program is gone, and may not have got to its end: nobody else would stop this one.
  process.on('disconnect', () => process.emit('SIGTERM') || process.exit());
  if (o.fake) {
    const { spawn } = await import('node:child_process');
    const { converterSpawn } = await import('./src/services/transcoder.ts');
    let starts = 0;
    converterSpawn.run = (_file, args, options) => {
      process.send({ args, stdin: options.stdio[0] });
      // As on Windows while something else holds the converter's file.
      if (o.busy?.includes(starts++)) throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
      return spawn(process.execPath, [o.converter, ...args], { ...options, env: { ...process.env, ...o.fake } });
    };
  }
  if (o.name) {
    const { default: dns } = await import('node:dns');
    const { lookup } = dns;
    let asked = 0;
    dns.lookup = (name, options, found) => {
      if (name !== o.name) return lookup(name, options, found);
      if (asked++ && !o.nameMs) return void process.nextTick(found, new Error('No name server'));
      const [address, family] = ['127.0.0.1', 4];
      setTimeout(() => (options.all ? found(null, [{ address, family }]) : found(null, address, family)), o.nameMs ?? 0);
    };
  }
  if (o.from) {
    // (Only the control connection comes by here: what goes out by node:http doesn't.)
    const { default: net } = await import('node:net');
    const { connect } = net;
    net.connect = (options) => connect({ ...options, localAddress: o.from });
  }
  if (memory) (await import('node:os')).default.freemem = () => memory;
  if (o.guest) Object.assign((await import('./src/worker/guest.ts')).guestTiming, o.guest);
  if (o.relay) Object.assign((await import('./src/worker/relay.ts')).relayTiming, o.relay);
  if (o.answer) Object.assign((await import('./src/services/pauseControl.ts')).answerTiming, o.answer);
  if (o.report) (await import('./src/services/transcoder.ts')).setDetectReport(o.report);
  if (o.speeds) {
    const { speedPictures, speedTiming } = await import('./src/services/speedTest.ts');
    Object.assign((await import('./src/services/hwdetect.ts')).speedWatch, o.speeds.watch);
    Object.assign(speedTiming, o.speeds.timing);
    speedPictures.fullHd.make = o.speeds.picture;
  }
  if (o.cards || o.hangs || o.tries) {
    const { askTool } = await import('./src/util/tool.ts');
    const { hardwareTest } = await import('./src/services/hwdetect.ts');
    const { run } = hardwareTest;
    if (o.cards) hardwareTest.cards = async () => {
      console.log('Asked for its cards');
      await askTool(process.execPath, ['-e', 'setTimeout(() => {}, Number(process.argv[1]))', String(o.cardsMs ?? 0)], 60_000);
      return structuredClone(o.cards);
    };
    if (o.hangs) hardwareTest.run = async (args) => (args.includes(o.hangs) ? { ok: false, error: 'Timed out after 20s', fps: null, timedOut: true } : run(args));
    if (o.tries) hardwareTest.run = async (args) => {
      console.log('Tries ' + args.join(' '));
      return o.tries[args.find((a) => a in o.tries)];
    };
  }
  if (o.priority) {
    const { default: os } = await import('node:os');
    os.setPriority(o.priority);
    console.log('Starts with priority ' + os.getPriority());
  }
  const { runWorker, workerTiming } = await import('./src/worker/main.ts');
  Object.assign(workerTiming, o.timing);
  await runWorker(o.platform);
  process.channel.unref();
`;

/** The real worker program, in a process of its own, for the server at `base`. `data`: its folder; `wants`: what the test wants of it (WORKER). It doesn't measure how fast its computer is. */
function workerProgram(data: string, base: string, key: string, wants: object, env: Record<string, string> = {}) {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', WORKER], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, VIBE_WORKER_SERVER: base, VIBE_WORKER_KEY: key, MEDIAMAX_DATA: data, VIBE_CONVERSION_TEST: 'no-speed', WORKER_TEST: JSON.stringify(wants), ...env },
  });
  let said = '';
  p.stdout!.on('data', (d) => (said += d));
  p.stderr!.on('data', (d) => (said += d));
  return { p, said: () => said, ended: once(p, 'exit').then(() => Date.now()) };
}

/**
 * The real worker program (in a process of its own), and a server for it that does only what the test says. `ffmpeg`: its
 * converter, if not the usual one; `fake`: how its converters behave, which are fake ones then (fake-converter.mjs); `busy`: which
 * of their starts fail (counted from 0), as when something else holds the file;
 * `platform`: the system it pauses them for; `timing`: its limits (workerTiming); `answer`: how long they may take to answer
 * the pause key (answerTiming); `relay`: the times of its relay (relayTiming); `env`: more of its environment; `name`: the server's
 * name, for which it gets an address only once, or each time, but only after `nameMs`; `onUpload`: what the server says to the nth upload, from 0, or how long it takes to say
 * that it has it; `report`: what its last hardware detection has found; `cards`: its graphics cards, if not
 * those of this computer (it says each time that it asks for them), and `cardsMs`: how long that takes a program; `reportTo`: where
 * the server sends such a report on to; `hangs`: the encoder at which they hang; `tries`: what comes out of a test on the card that this
 * argument names (it says each time what it tries, and there is no converter then); `priority`: the one it is started with, if not the
 * usual one (it says which it has got); `data`: the folder of a program before it, as after a restart; `freeMemory`: so many bytes are
 * free at its computer, and `guest`: how often it looks at that and says so (guestTiming); `from`: the address that its connection has there;
 * `speeds`: it measures how fast its devices are, looks at that this often (speedWatch), takes so long for each (speedTiming) and makes
 * its Full HD picture like this (speedPictures).
 */
async function program(o: { handshake?: (n: number) => boolean | Promise<boolean>; onHello?: (link: Link, n: number) => void; ffmpeg?: string; fake?: Record<string, string>; platform?: string; timing?: Partial<WorkerTiming>; answer?: { ms: number; afterStartMs: number }; relay?: Partial<RelayTiming>; env?: Record<string, string>; name?: string; nameMs?: number; busy?: number[]; onUpload?: (n: number) => Refusal | Promise<void> | void; report?: object; cards?: HwDevice[]; cardsMs?: number; reportTo?: string; hangs?: string; tries?: Record<string, object>; priority?: number; data?: string; freeMemory?: number; guest?: Partial<GuestTiming>; from?: string; speeds?: { watch: Partial<SpeedWatch>; timing: Partial<SpeedTiming>; picture: string[] } }) {
  const links: Link[] = [];
  /** How it has started its fake converters. */
  const started: { args: string[]; stdin: string }[] = [];
  /** The hardware reports it has sent: each is answered when the test does so (by calling it). */
  const reports: ((() => void) & { report: HwDetectReport })[] = [];
  /** The uploads that have come whole, as "T0/seg0.ts". */
  const uploads: string[] = [];
  /** The address that each request for a film and each upload came from. */
  const from: (string | undefined)[] = [];
  const server = http.createServer((req, res) => {
    if (req.url!.endsWith('/workers/report') && o.reportTo) return void res.writeHead(307, { location: o.reportTo }).end();
    if (req.url!.endsWith('/workers/report')) {
      let body = '';
      return void req.on('data', (d) => (body += d)).on('end', () => reports.push(Object.assign(() => void res.end('{}'), JSON.parse(body))));
    }
    from.push(req.socket.remoteAddress);
    const upload = req.url!.split('/workers/out/')[1];
    if (upload) {
      return void req.resume().on('end', async () => {
        const n = uploads.push(upload) - 1;
        const { status = 200, ...says } = (await o.onUpload?.(n)) ?? {};
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(says));
      });
    }
    // The converter asks for its film and gets no answer, so it works for as long as it is left alone.
    const n = Number(req.url!.match(/media\/T(\d+)$/)?.[1]);
    if (links[n]) links[n].converter = req.socket;
  });
  const sockets = new Set<Socket>();
  server.on('connection', (s: Socket) => void sockets.add(s));
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', async (req, raw: Socket, head) => {
    const link: Link = { at: Date.now(), ws: null, raw, converter: null, closed: false, heard: [] };
    const n = links.push(link) - 1;
    raw.on('error', () => {}).on('close', () => (link.closed = true));
    if (o.handshake && !(await o.handshake(n))) return;
    wss.handleUpgrade(req, raw, head, (ws) => {
      link.ws = ws;
      ws.on('error', () => {}).on('message', (m: Buffer) => {
        link.heard.push(JSON.parse(String(m)));
        if (link.heard.at(-1)!.type === 'hello') o.onHello?.(link, n);
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://${o.name ?? '127.0.0.1'}:${(server.address() as AddressInfo).port}`;
  const data = o.data ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-silence-'));
  const fakeLog = path.join(data, 'fake.jsonl');
  const wants = { ...o, timing: { silenceMs: SILENCE, ...o.timing }, converter: FAKE, fake: o.fake && { FAKE_LOG: fakeLog, ...o.fake } };
  const { p, said, ended } = workerProgram(data, base, 'vw_a-key-for-this-test', wants, { ...(o.ffmpeg ? { MEDIAMAX_FFMPEG: o.ffmpeg } : {}), ...(o.speeds ? { VIBE_CONVERSION_TEST: '' } : {}), ...o.env });
  p.on('message', (m) => void started.push(m as (typeof started)[number]));
  after(async () => {
    p.kill('SIGKILL');
    await ended;
    for (const s of sockets) s.destroy();
    server.close();
    fs.rmSync(data, REMOVE);
  });
  const until = async (what: string, ok: () => boolean, ms = 5000) => {
    for (const t = Date.now(); !ok(); await sleep(10)) if (Date.now() - t > ms) assert.fail(`Waited ${ms} ms: ${what}\n${said()}`);
  };
  await until('the worker to connect', () => links.length > 0, 30_000);
  /** What its fake converters have written down. */
  const log = () => (fs.existsSync(fakeLog) ? fs.readFileSync(fakeLog, 'utf8') : '').split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l) as Line);
  /** The keys that they have read. */
  const keys = () => log().flatMap((l) => l.key ?? []);
  return { pid: p.pid!, links, reports, uploads, from, started, log, keys, until, stop: () => p.kill('SIGTERM'), ended, sleep: (ms: number) => p.send({ sleptMs: ms }), said, base, data,
    heldUp: (ms: number) => p.send({ heldUpMs: ms }), freeMemory: (bytes: number) => p.send({ freeMemory: bytes }), speedTest: (args: string[]) => p.send({ speedTest: args }), kill: () => p.kill('SIGKILL'),
    /** As the system does it. (Windows has no signals to send: there the program gets what Node makes of Ctrl+C and of a closed window.) */
    signal: (name: NodeJS.Signals) => (process.platform === 'win32' ? p.send({ signal: name }) : p.kill(name)),
    /** How many connections it has to the server, of whatever kind. */
    connections: () => [...sockets].filter((s) => !s.destroyed).length };
}
type Program = Awaited<ReturnType<typeof program>>;
const say = (link: Link, m: object) => link.ws!.send(JSON.stringify(m));
const command = (w: Pick<Program, 'base'>, n: number, ...more: string[]) =>
  ['-hide_banner', '-nostdin', ...more, '-i', `${w.base}/api/v1/workers/media/T${n}`, '-f', 'hls', '-method', 'PUT', `${w.base}/api/v1/workers/out/T${n}/ff.m3u8`];
const convert = (w: Pick<Program, 'base'>, link: Link, n: number, ...more: string[]) => say(link, { type: 'job.start', jobId: `job-${n}`, args: command(w, n, ...more) });
const welcome = (link: Link) => {
  pings(link);
  say(link, { type: 'welcome', name: 'Shed' });
};
/** What the server has been told about hardware detection. */
const detection = (link: Link) => link.heard.filter((m) => m.type === 'detecting').map((m) => m.running);
const pings = (link: Link) => {
  const timer = setInterval(() => link.ws!.readyState === 1 && say(link, { type: 'ping' }), 200);
  after(() => clearInterval(timer));
  return () => clearInterval(timer);
};
/** The network is gone: nothing gets through any more, not even the word that a connection is closed. */
const unplug = (link: Link) => link.raw.pause();

test('a server that goes silent: the worker ends its converter and connects again, once, however late the old connection closes', { skip: noFfmpeg }, async () => {
  const w = await program({ onHello: (link, n) => n > 0 && pings(link) });
  await w.until('the hello', () => w.links[0].ws !== null);
  const silent = pings(w.links[0]);
  convert(w, w.links[0], 0);
  await w.until('the converter', () => w.links[0].converter !== null);
  // Long enough with nothing but pings.
  await sleep(2 * SILENCE);
  assert.deepEqual([w.links.length, w.links[0].converter!.destroyed], [1, false], 'a server that pings is there');

  silent();
  unplug(w.links[0]);
  const t = Date.now();
  await w.until('the converter to be ended', () => w.links[0].converter!.destroyed);
  const over = Date.now() - t;
  assert.ok(over > SILENCE - 250 && over < SILENCE + 700, `after ${over} ms`);
  await w.until('the second connection', () => w.links.length === 2);
  const again = Date.now() - t - over;
  assert.ok(again > BACKOFF - 100 && again < BACKOFF + 700, `${again} ms later`);

  await w.until('its hello', () => w.links[1].ws !== null);
  convert(w, w.links[1], 1);
  await w.until('the second converter', () => w.links[1].converter !== null);
  // What the old connection still has to say comes now, with a job, and then it closes.
  assert.equal(w.links[0].closed, false);
  convert(w, w.links[0], 0);
  w.links[0].converter = null;
  w.links[0].raw.resume();
  await sleep(300);
  w.links[0].raw.destroy();
  await sleep(BACKOFF + SILENCE);
  assert.deepEqual([w.links.length, w.links[1].closed, w.links[1].converter!.destroyed, w.links[0].converter], [2, false, false, null]);
});

test('a server address that redirects to another host doesn\'t get the worker\'s key', async () => {
  const seen: http.IncomingHttpHeaders[] = [];
  const other = http.createServer((req, res) => {
    seen.push(req.headers);
    res.end('{}');
  });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  try {
    const w = await program({ report: { methods: [] }, reportTo: `http://127.0.0.1:${(other.address() as AddressInfo).port}/`, onHello: welcome });
    await w.until('the report to be over', () => detection(w.links[0]).length > 0);
    assert.deepEqual(seen, []);
    assert.match(w.said(), /Could not send the hardware report: The address redirects elsewhere/);
  } finally {
    other.close();
  }
});

test('a connection that never gets through its handshake is given up as well', async () => {
  const w = await program({ handshake: (n) => n > 0, timing: { idleOpenMs: 3000 } });
  await w.until('the second connection', () => w.links.length === 2);
  const after0 = w.links[1].at - w.links[0].at;
  assert.ok(after0 > SILENCE && after0 < SILENCE + BACKOFF + 1200, `after ${after0} ms`);
  assert.match(w.said(), /\(no answer\); reconnecting now/);
});

test('a computer that was asleep connects again as soon as it wakes up', async () => {
  const w = await program({});
  await w.until('the hello', () => w.links[0].ws !== null);
  await sleep(200);
  unplug(w.links[0]);
  const t = Date.now();
  w.sleep(3_600_000);
  await w.until('the second connection', () => w.links.length === 2);
  assert.ok(Date.now() - t < BACKOFF + SILENCE / 2, `${Date.now() - t} ms`);
  assert.match(w.said(), /nothing heard from it for 360\d s/);
});

test('a clock that is set back gives a silent server no more time', async () => {
  const w = await program({});
  await w.until('the hello', () => w.links[0].ws !== null);
  await sleep(200);
  w.sleep(-3_600_000);
  unplug(w.links[0]);
  await w.until('the second connection', () => w.links.length === 2, SILENCE + BACKOFF + 1200);
});

test('a worker that is stopped ends, also while it waits to connect again and with a connection that never closes', async () => {
  const w = await program({});
  await w.until('the hello', () => w.links[0].ws !== null);
  unplug(w.links[0]);
  await w.until('the connection to be given up', () => /nothing heard/.test(w.said()));
  w.stop();
  assert.ok(await within(w.ended, 4000), 'it still runs');
  assert.equal(w.links.length, 1);
  const w2 = await program({});
  await w2.until('the hello', () => w2.links[0].ws !== null);
  const t = Date.now();
  w2.stop();
  assert.ok((await within(w2.ended, 4000))! - t < 1500, 'at once when the server answers');
});

test('a hardware report that the server never answers: the worker runs the tests again when it is asked to, and can be stopped', async () => {
  // (Without a converter the tests are over at once. The second report waits until the first one is given up.)
  const w = await program({ ffmpeg: path.join(os.tmpdir(), 'no-such-converter'), cards: [], timing: { reportMs: 3000 }, onHello: welcome });
  await w.until('the report', () => w.reports.length === 1, 60_000);
  say(w.links[0], { type: 'detect' });
  await w.until('the second report', () => w.reports.length === 2, 60_000);
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  assert.equal(w.links[1].heard[0].detecting, false, 'the tests are over');
  await w.until('the report once more', () => w.reports.length === 3);
  const t = Date.now();
  w.stop();
  const at = await within(w.ended, 5000);
  assert.ok(at && at - t < 3000, at ? `after ${at - t} ms` : 'it still runs');
});

// (Windows ends a program at once, without asking it, and doesn't start a script like one.)
if (process.platform !== 'win32') {
  test('a worker that is stopped while a hardware test hangs ends at once and takes the converter with it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-hangs-'));
    const [ffmpeg, number] = ['ffmpeg', 'number'].map((name) => path.join(dir, name));
    fs.writeFileSync(ffmpeg, `#!/bin/sh
case "$*" in
  *-version) echo 'ffmpeg version 8.0-test Copyright';;
  *-encoders) echo ' V....D libx264  H.264';;
  *testsrc2*) echo $$ > '${number}.new'; mv '${number}.new' '${number}'; exec sleep 60;;
esac
`, { mode: 0o755 });
    const converter = () => Number(fs.readFileSync(number, 'utf8'));
    const there = () => {
      try {
        return process.kill(converter(), 0);
      } catch {
        return false;
      }
    };
    after(() => {
      // (Nothing else would end it when the test fails.)
      if (there()) process.kill(converter(), 'SIGKILL');
      fs.rmSync(dir, REMOVE);
    });
    const w = await program({ ffmpeg, onHello: welcome });
    await w.until('the hardware test', () => fs.existsSync(number), 30_000);
    assert.ok(there());
    w.stop();
    assert.ok(await within(w.ended, 4000), 'it still runs');
    await until('the converter to be gone', () => !there());
  });
}

test('the server hears that hardware detection is over when it has the report, or when that has been given up', { skip: noFfmpeg }, async () => {
  const w = await program({ cards: [], timing: { silenceMs: 30_000, reportMs: 1500 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the report', () => w.reports.length === 1, 60_000);
  assert.deepEqual(detection(link), [true], 'the server doesn\'t have it yet');
  // The server takes a report for the end of a detection. By then the admin has asked for another one.
  say(link, { type: 'detect' });
  await w.until('the next tests', () => detection(link).length === 2);
  w.reports[0]();
  await w.until('a word about them', () => detection(link).length === 3);
  assert.deepEqual([detection(link), w.reports.length], [[true, true, true], 1], 'they are still running');
  await w.until('their report', () => w.reports.length === 2, 60_000);
  const t = Date.now();
  await w.until('it to be given up', () => detection(link).length === 4);
  assert.ok(Date.now() - t > 1000, `after ${Date.now() - t} ms`);
  assert.equal(detection(link)[3], false);
  assert.match(w.said(), /Could not send the hardware report/);
});

/** Two cards. (Where this computer has some, those are tried: no test here may go by whether they work.) */
const CARDS: HwDevice[] = [0, 1].map((index) => ({
  kind: process.platform === 'win32' ? 'windows-gpu' : 'nvidia', path: null, name: `NVIDIA GeForce RTX 306${index}`, driver: null, vendor: 'nvidia', index, pci: `0000:0${index}:00.0`,
}));

test('a worker sends its results one after the other, the newest last', { skip: noFfmpeg || (process.platform === 'darwin' && 'macOS has no cards to choose from') || lacking('h264_nvenc') }, async () => {
  // (So much time for a report that the tests are over first, also on a slow computer.)
  const w = await program({ cards: CARDS, timing: { silenceMs: 60_000, reportMs: 120_000 }, onHello: (link) => {
    pings(link);
    say(link, { type: 'welcome', name: 'Shed', partReports: true });
  } });
  const [link] = w.links;
  await w.until('the first result', () => w.reports.length === 1, 60_000);
  const works = (n: number) => w.reports[n].report.methods.filter((m) => m.works).map((m) => m.hwAccel);
  assert.deepEqual([w.reports[0].report.incomplete, works(0)], [true, ['none']], 'the processor\'s');
  await w.until('the end of the tests', () => /Hardware detection: /.test(w.said()), 60_000);
  await sleep(300);
  assert.equal(w.reports.length, 1, 'the others wait while it is on its way');
  w.reports[0]();
  await w.until('the last one', () => w.reports.length === 2);
  const { report } = w.reports[1];
  assert.deepEqual([report.incomplete, report.methods.filter((m) => m.hwAccel === 'nvenc').map((m) => [m.available, m.incomplete])], [undefined, [[true, undefined], [true, undefined]]]);
  assert.deepEqual(detection(link), [true, true], 'the server doesn\'t have it yet');
  w.reports[1]();
  await w.until('the word that it is over', () => detection(link).length === 3);
  await sleep(300);
  assert.deepEqual([detection(link)[2], w.reports.length], [false, 2], 'those in between are out of date');

  // The connection is lost while a report is on its way: on the next one the newest goes out at once.
  say(link, { type: 'detect' });
  await w.until('the next first result', () => w.reports.length === 3, 60_000);
  link.raw.destroy();
  await w.until('the newest', () => w.reports.length === 4, 20_000);
  assert.equal(w.links.length, 2);
});

test('a server that takes no reports from the middle of a test gets only the last one, also when the worker connects', { skip: noFfmpeg }, async () => {
  // Its last test was broken off before a card's turn came: that one still has its result from the test before.
  const passed = { works: true, error: null, fps: 100 };
  const card = { id: 'nvenc:0', hwAccel: 'nvenc', gpuIndex: 0, deviceKey: 'pci:0000:00:00.0', available: true, works: true, encode: { h264: passed, hevc: passed, av1: passed }, toneMapping: { path: null, tried: [] }, notes: [] };
  const w = await program({ report: { incomplete: true, part: true, methods: [card] }, cards: CARDS, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('its report', () => w.reports.length === 1, 60_000);
  assert.deepEqual([w.reports[0].report.incomplete, w.reports[0].report.methods.some((m) => m.incomplete)], [undefined, false]);
  assert.deepEqual(detection(w.links[0]), [true]);
  // While it tests again, the connection is lost: nothing until the test is over.
  w.reports[0]();
  await w.until('the word that it is over', () => detection(w.links[0]).length === 2);
  say(w.links[0], { type: 'detect' });
  await w.until('the next test', () => detection(w.links[0]).length === 3);
  w.links[0].raw.destroy();
  await w.until('the next report', () => w.reports.length === 2, 60_000);
  assert.deepEqual([w.reports[1].report.incomplete, w.reports[1].report.ranAt !== w.reports[0].report.ranAt], [undefined, true]);
});

test('such a server also gets the last report of a test in which a card has hung, and that is no reason for a new test', { skip: noFfmpeg || (process.platform === 'darwin' && 'macOS has no cards to choose from') || lacking('h264_qsv', process.platform === 'win32' ? 'h264_nvenc' : 'h264_vaapi') }, async () => {
  // A card with more than one method: the others aren't tested then. (On Windows one whose maker isn't known.)
  const windows = process.platform === 'win32';
  const card: HwDevice = windows ? { kind: 'windows-gpu', path: null, name: 'Some display', driver: null, vendor: 'unknown', index: 0, pci: 'PCI\\VEN_0000&DEV_0000\\1' }
    : { kind: 'dri', path: '/dev/dri/renderD128', name: 'Intel iHD driver', driver: 'i915', vendor: 'intel', index: null, pci: '0000:00:02.0' };
  const w = await program({ cards: [card], hangs: windows ? 'h264_nvenc' : 'h264_vaapi', timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('its report', () => w.reports.length === 1, 60_000);
  const { report } = w.reports[0];
  assert.deepEqual(report.methods.filter((m) => m.available && m.hwAccel !== 'none').map((m) => m.error).slice(0, 2), ['Timed out after 20s', 'not tested']);
  w.reports[0]();
  await w.until('the word that it is over', () => detection(w.links[0]).length === 2);
  assert.deepEqual(detection(w.links[0]), [true, false]);

  w.links[0].raw.destroy();
  await w.until('the report once more', () => w.reports.length === 2, 60_000);
  assert.deepEqual([w.reports[1].report.ranAt, detection(w.links[1])], [report.ranAt, []]);
});

/** A hardware report about two cards, tested with this driver. */
const tested = (driverVersion: string) => {
  const passed = { works: true, error: null, fps: 100 };
  const method = (more: object) => ({ available: true, works: true, encode: { h264: passed, hevc: passed, av1: passed }, toneMapping: { path: null, tried: [] }, notes: [], ...more });
  return { ranAt: '2026-12-25T05:00:00.000Z', durationMs: 1, ffmpeg: {}, devices: CARDS.map((d) => ({ ...d, driverVersion })),
    methods: [...CARDS.map((d, i) => method({ id: `nvenc:${i}`, hwAccel: 'nvenc', gpuIndex: i, deviceKey: `${d.kind === 'windows-gpu' ? 'pnp' : 'pci'}:${d.pci}`, driverVersion })), method({ id: 'none:default', hwAccel: 'none', deviceKey: 'cpu' })] };
};
const askedForCards = (w: Program) => w.said().split('Asked for its cards').length - 1;

/** A worker that measures how fast its processor is: that is all that its last hardware test knows. The converter is the real one, its picture a tiny one. */
const measures = () => {
  const report = tested('1');
  return { report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], timing: { silenceMs: 60_000 }, env: { VIBE_LOG_LEVEL: 'debug' },
    speeds: { watch: { lookMs: 50 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] } };
};
const processorIn = ({ report }: { report: HwDetectReport }) => report.methods.find((m) => m.hwAccel === 'none')!;

test('how fast a worker\'s processor is comes in a report of its own after the one it has, not while it converts, and is no hardware test', { skip: noFfmpeg }, async () => {
  const w = await program(measures());
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  convert(w, link, 0);
  say(link, { type: 'welcome', name: 'Shed', partReports: true });
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await sleep(500);
  const begun = fs.readdirSync(path.join(w.data, 'cache', 'hwdetect')).filter((f) => f.startsWith('speed-'));
  assert.deepEqual([w.reports.length, begun], [1, []], 'its converter is at work');
  signal(link, 0, 'SIGKILL');
  await w.until('its figure', () => w.reports.length === 2, 30_000);
  const { speed, cores, ...result } = processorIn(w.reports[1]);
  assert.ok(speed!.fullHd!.times >= 0.01 && !('hdr4k' in speed!), JSON.stringify(speed));
  assert.ok(cores === undefined || cores >= 1, `${cores}`);
  assert.deepEqual([result, w.reports[1].report.ranAt], [processorIn(w.reports[0]), w.reports[0].report.ranAt], 'everything else is as it was');
  w.reports[1]();
  await sleep(300);
  assert.deepEqual([w.reports.length, detection(link).includes(true)], [2, false]);
});

test('a server that takes no reports from the middle of a test gets a figure with the next connection', { skip: noFfmpeg }, async () => {
  const w = await program({ ...measures(), onHello: welcome });
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('its figure', () => /The speed of .* is [\d.]+ times its playing speed/.test(w.said()), 30_000);
  await sleep(300);
  assert.deepEqual([w.reports.length, processorIn(w.reports[0]).speed], [1, undefined]);
  w.links[0].raw.destroy();
  await w.until('the report once more', () => w.reports.length === 2);
  assert.ok(processorIn(w.reports[1]).speed!.fullHd);
});

test('a worker with a stored report compares its cards once, not at each connection', async () => {
  const report = tested('1');
  const w = await program({ report, cards: report.devices, timing: { silenceMs: 60_000 } });
  await w.until('the hello', () => w.links[0].heard.length > 0);
  await sleep(300);
  assert.equal(askedForCards(w), 0, 'not before the server has let it in');
  welcome(w.links[0]);
  await w.until('the report', () => w.reports.length === 1);
  await w.until('the look', () => askedForCards(w) === 1);
  w.reports[0]();
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  welcome(w.links[1]);
  await w.until('the report once more', () => w.reports.length === 2);
  await sleep(500);
  assert.deepEqual([askedForCards(w), w.links.flatMap(detection).includes(true)], [1, false], 'and nothing was tested');
});

test('asked about one card, a worker tries that one, answers, and sends no report', async () => {
  const report = tested('1');
  const answer = { error: null, fps: null, timedOut: false };
  const [NO, FULL] = ['Cannot load the driver', '[h264_nvenc @ 0x55] OpenEncodeSessionEx failed: out of memory (10): (no details)'];
  const tries = { 'cuda=cu:0': { ...answer, ok: false, error: NO, stderr: NO }, 'cuda=cu:1': { ...answer, ok: true } };
  const w = await program({ report, cards: report.devices, tries, timing: { silenceMs: 60_000 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('the look at its cards', () => askedForCards(w) === 1);
  const [broken, works] = report.methods.map(({ hwAccel, deviceKey }) => ({ hwAccel, deviceKey }));
  const gone = { ...works, deviceKey: 'pci:0000:09:00.0' };
  const said = () => link.heard.filter((m) => m.type === 'card.tested').map(({ type: _type, ...m }) => m);
  const tried = () => [...w.said().matchAll(/^Tries .*(cuda=cu:\d).* -c:v (\w+)/gm)].map(([, on, encoder]) => [on, encoder]);
  say(link, { type: 'detect', card: works });
  await w.until('its answer', () => said().length === 1);
  assert.deepEqual([said()[0], tried()], [{ card: works, result: 'works', error: null }, [['cuda=cu:1', 'h264_nvenc']]]);
  say(link, { type: 'detect', card: broken });
  // One that its last hardware test doesn't know, and what names no card.
  say(link, { type: 'detect', card: gone });
  say(link, { type: 'detect', card: { hwAccel: 'nvenc', deviceKey: null } });
  say(link, { type: 'detect', card: { hwAccel: 'nvenc', deviceKey: '' } });
  await w.until('its answers', () => said().length === 3);
  await sleep(500);
  assert.deepEqual(said().slice(1), [{ card: broken, result: 'fails', error: NO }, { card: gone, result: 'fails', error: 'It isn\'t among the cards of the last hardware test' }]);
  assert.deepEqual(tried().slice(1), [['cuda=cu:0', 'h264_nvenc']]);
  assert.deepEqual([w.reports.length, detection(link)], [1, [false]], 'no report, and no word of a hardware test');

  // No free place on it: that says nothing about the card.
  const full = await program({ report, cards: report.devices, tries: { 'cuda=cu:1': { ...answer, ok: false, error: 'Conversion failed!', stderr: FULL } }, timing: { silenceMs: 60_000 }, onHello: welcome });
  await full.until('the report it has', () => full.reports.length === 1);
  say(full.links[0], { type: 'detect', card: works });
  await full.until('its answer', () => full.links[0].heard.some((m) => m.type === 'card.tested'));
  assert.deepEqual(full.links[0].heard.find((m) => m.type === 'card.tested'), { type: 'card.tested', card: works, result: 'busy', error: null });
});

test('its startId stays the same over connections', async () => {
  const w = await program({ timing: { silenceMs: 60_000 } });
  await w.until('the hello', () => w.links[0].heard.length > 0);
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  const [first, second] = w.links.map((l) => l.heard[0]);
  assert.match(first.startId!, /^[\w-]{16,}$/);
  assert.deepEqual([second.startId, first.cardTests, second.cardTests], [first.startId, true, true]);
  const again = await program({ timing: { silenceMs: 60_000 } });
  await again.until('the hello', () => again.links[0].heard.length > 0);
  assert.notEqual(again.links[0].heard[0].startId, first.startId, 'another one at the next start');
});

const noCards = noFfmpeg || (process.platform === 'darwin' && 'macOS has no cards to choose from') || lacking('h264_nvenc');

test('a worker whose card has another driver tests that one by itself; an older server gets the last report of that', { skip: noCards }, async () => {
  const report = tested('1');
  const cards = report.devices.map((d, i) => (i ? { ...d, driverVersion: '2' } : d));
  const w = await program({ report, cards, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('the next one', () => w.reports.length === 2, 60_000);
  const now = w.reports[1].report;
  assert.deepEqual([now.ranAt, now.incomplete, now.part], [report.ranAt, undefined, undefined]);
  const [kept, again] = now.methods.filter((m) => m.hwAccel === 'nvenc');
  assert.deepEqual([kept.driverVersion, again.driverVersion], ['1', '2']);
  assert.deepEqual([kept.encode.h264.fps, again.encode.h264.fps === 100], [100, false], 'the other one keeps its result');
  w.reports[1]();
  await w.until('the word that it is over', () => detection(w.links[0]).at(-1) === false && detection(w.links[0]).includes(true));
  assert.equal(w.reports.length, 2, 'nothing from the middle of it');
});

test('a server that asks for a hardware test during such a one gets a whole one', { skip: noCards }, async () => {
  const report = tested('1');
  const cards = report.devices.map((d, i) => (i ? { ...d, driverVersion: '2' } : d));
  const w = await program({ report, cards, timing: { silenceMs: 60_000 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the test of its card', () => detection(link).includes(true), 60_000);
  say(link, { type: 'detect' });
  await w.until('the report it had', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('its next report', () => w.reports.length === 2, 60_000);
  assert.notEqual(w.reports[1].report.ranAt, report.ranAt);
});

// (Node stands for an ffmpeg that is there and doesn't say what it can do: every system starts it, and it knows none of the questions.)
test('a worker whose ffmpeg doesn\'t say what it can do has no report from its first test, and doesn\'t test again at once; it does when the server asks', async () => {
  const w = await program({ ffmpeg: process.execPath, cards: [], timing: { silenceMs: 60_000 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the end of its first test', () => detection(link).length === 2, 30_000);
  await w.until('the look that has waited for it', () => askedForCards(w) === 2);
  await sleep(500);
  assert.deepEqual([detection(link), askedForCards(w), w.reports.length], [[true, false], 2, 0]);
  assert.match(w.said(), /Hardware detection failed: ffmpeg hasn't said what it can do/);
  say(link, { type: 'detect' });
  await w.until('its report', () => w.reports.length === 1, 30_000);
  assert.deepEqual(w.reports[0].report.methods.filter((m) => m.works), []);
});

test('a server that asks for a hardware test while that first one is at it gets a report as well', async () => {
  const w = await program({ ffmpeg: process.execPath, cards: [], cardsMs: 1500, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('the last question of its first test', () => askedForCards(w) === 1, 30_000);
  say(w.links[0], { type: 'detect' });
  await w.until('its report', () => w.reports.length === 1, 30_000);
});

test('a worker that is stopped while it asks for its cards ends at once', async () => {
  const w = await program({ report: tested('1'), cards: [], cardsMs: 30_000, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('the question', () => askedForCards(w) === 1, 30_000);
  await sleep(300);
  const t = Date.now();
  w.stop();
  const at = await within(w.ended, 5000);
  assert.ok(at && at - t < 1500, at ? `after ${at - t} ms` : 'it still runs');
});

/* --------------------------------- pausing ------------------------------- */

/** What the worker has said about a job. */
const about = (link: Link, n: number, type: string) => link.heard.filter((m) => m.type === type && m.jobId === `job-${n}`);
const signal = (link: Link, n: number, name: string, more = {}) => say(link, { type: 'job.signal', jobId: `job-${n}`, signal: name, ...more });
/** It takes a second and a half until it says something and ends, not counting the time it is paused. */
const FAILS = { FAKE_FIRST_MS: '1500', FAKE_FAIL_AT: '0', FAKE_MESSAGE: 'Error while opening encoder' };

// (Windows has no signals to pause with.)
for (const platform of process.platform === 'win32' ? ['win32'] : ['win32', 'linux']) {
  test(`a worker on ${platform} pauses its converter when the server says so, lets it go on, and ends it while it is paused`, async () => {
    const w = await program({ platform, fake: { ...FAILS, FAKE_HOLD_MS: '60' }, timing: { silenceMs: 60_000 } });
    const [link] = w.links;
    await w.until('the hello', () => link.heard.length > 0);
    convert(w, link, 0);
    await w.until('the converter', () => w.started.length === 1);
    const [{ args, stdin }] = w.started;
    assert.deepEqual([args.includes('-nostdin'), stdin], platform === 'win32' ? [false, 'pipe'] : [true, 'ignore']);
    signal(link, 0, 'SIGSTOP');
    signal(link, 0, 'SIGSTOP');
    await sleep(3000);
    assert.deepEqual([about(link, 0, 'job.exit'), about(link, 0, 'job.stderr')], [[], []], 'it stands still');
    signal(link, 0, 'SIGCONT');
    await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
    assert.equal(about(link, 0, 'job.stderr').map((m) => m.data).join('').trim(), 'Error while opening encoder', 'no word about the pause');
    assert.deepEqual(w.keys(), platform === 'win32' ? ['p', 'u'] : []);

    convert(w, link, 1);
    await w.until('the second converter', () => w.started.length === 2);
    signal(link, 1, 'SIGSTOP');
    await sleep(1000);
    signal(link, 1, 'SIGKILL');
    await w.until('its end', () => about(link, 1, 'job.exit').length === 1, 1000);
    assert.equal(about(link, 1, 'job.exit')[0].signal, 'SIGKILL');
    assert.doesNotMatch(w.said(), /can't be paused/);
  });
}

test('a converter that doesn\'t know the pause key: the worker is sure of it only when the server says that the run was at work', async () => {
  const w = await program({ platform: 'win32', fake: { FAKE_NO_KEYS: '1', FAKE_FIRST_MS: '60000' }, answer: { ms: 300, afterStartMs: 300 }, timing: { silenceMs: 60_000 } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  // Its source may not be open yet. (An older server doesn't say so.)
  for (const [n, more] of [{}, { atWork: false }, { atWork: true }].entries()) {
    convert(w, link, n);
    await w.until('the converter', () => w.started.length === n + 1);
    assert.deepEqual([w.started[n].args.includes('-nostdin'), w.started[n].stdin], [false, 'pipe'], 'it is asked');
    assert.doesNotMatch(w.said(), /can't be paused/);
    signal(link, n, 'SIGSTOP', more);
    await w.until('the worker to give up', () => w.keys().length === 2 * (n + 1), 10_000);
  }
  await w.until('the word about it', () => /can't be paused/.test(w.said()));
  convert(w, link, 3);
  await w.until('the last converter', () => w.started.length === 4);
  assert.deepEqual([w.started[3].args.includes('-nostdin'), w.started[3].stdin], [true, 'ignore']);
  assert.deepEqual([w.keys(), w.said().split('can\'t be paused').length - 1], [['p', 'u', 'p', 'u', 'p', 'u'], 1]);
  for (let n = 0; n < 4; n++) signal(link, n, 'SIGKILL');
  await w.until('their ends', () => link.heard.filter((m) => m.type === 'job.exit').length === 4);
});

test('a card is named by its place among all of the computer\'s: its converter gets the number that NVIDIA gives it', async () => {
  // As on a PC whose first card is Intel's.
  const nvidia = (gpuIndex: number, cudaIndex: number) => ({ hwAccel: 'nvenc', gpuIndex, cudaIndex, deviceName: `NVIDIA GeForce RTX 306${gpuIndex}` });
  const report = { methods: [{ hwAccel: 'qsv', gpuIndex: 0 }, nvidia(1, 0), nvidia(2, 1)] };
  const w = await program({ fake: FAILS, report, timing: { silenceMs: 60_000 } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  // (No card is at place 3.)
  for (const [n, [place, number]] of [[1, 0], [2, 1], [3, 3]].entries()) {
    convert(w, link, n, '-init_hw_device', `cuda=cu:${place}`, '-filter_hw_device', 'cu');
    await w.until('the converter', () => w.started.length === n + 1);
    const { args } = w.started[n];
    assert.equal(args[args.indexOf('-init_hw_device') + 1], `cuda=cu:${number}`);
  }
  // (They outlive a worker that is killed, and write into the folder that is removed after the test.)
  for (let n = 0; n < 3; n++) signal(link, n, 'SIGKILL');
  await w.until('their ends', () => link.heard.filter((m) => m.type === 'job.exit').length === 3);
});

test('a command is refused in which -nostdin stands in the place of a value: without it, others would mean something else', async () => {
  const w = await program({ platform: 'win32', fake: FAILS, timing: { silenceMs: 60_000 } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  // Each option has a value that it may have. Without -nostdin the last one is a file that is written.
  convert(w, link, 0, '-preset', '-nostdin', '-tune', '-vstats_file', '-preset', 'x');
  await w.until('its refusal', () => about(link, 0, 'job.error').length === 1);
  assert.match(about(link, 0, 'job.error')[0].message!, /The worker refused the command/);
  assert.equal(w.started.length, 0);
});

/* ------------------------------- the relay ------------------------------- */

const usual = { timing: { silenceMs: 60_000 } };
/** The converter of this run leaves its parts at the server as well, and not only their list. */
const partsOf = (w: Program, n: number) => ['-hls_segment_filename', `${w.base}/api/v1/workers/out/T${n}/seg%d.ts`];
/** A worker, let in, and its converter for the first run. */
async function converting(o: Parameters<typeof program>[0]) {
  const w = await program({ ...usual, ...o });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  convert(w, link, 0, ...(o.fake ? partsOf(w, 0) : []));
  return { w, link };
}
const ended = (w: Program) => w.log().filter((l) => l.event === 'end').length;

test('the converter talks to the worker, not to the server', async () => {
  const { w, link } = await converting({ fake: FAILS });
  await w.until('the converter', () => w.started.length === 1);
  const addresses = w.started[0].args.filter((a) => a.startsWith('http://'));
  const { origin } = new URL(addresses[0]);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(origin, w.base);
  assert.deepEqual(addresses, ['out/T0/seg%d.ts', 'media/T0', 'out/T0/ff.m3u8'].map((at) => `${origin}/api/v1/workers/${at}`));
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('a proxy in the environment doesn\'t come between them', { skip: noFfmpeg }, async () => {
  // Nobody is at its address. (Windows takes every spelling of a name for the same. An exception for this computer would hide the proxy.)
  const { w, link } = await converting({ env: { [process.platform === 'win32' ? 'Http_Proxy' : 'http_proxy']: 'http://127.0.0.1:9', no_proxy: '' } });
  await w.until('the film to be asked for', () => link.converter !== null);
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('the converter\'s film comes from the address that the connection has reached, and its parts go there, also when nobody knows the name any more', async () => {
  const { w, link } = await converting({ name: 'server.test', fake: { FAKE_PART_MS: '200', FAKE_READS: '1' } });
  await w.until('the film to be asked for', () => link.converter !== null);
  await w.until('a part', () => w.uploads.length > 0);
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('the converter\'s film and its parts go out from the address that the connection has at this computer, and the hello says so', { skip: process.platform === 'darwin' && 'macOS has only 127.0.0.1' }, async () => {
  const { w, link } = await converting({ from: '127.0.0.2', fake: { FAKE_PART_MS: '200', FAKE_READS: '1' } });
  assert.deepEqual([link.raw.remoteAddress, link.heard[0].oneAddress], ['127.0.0.2', true]);
  await w.until('the film to be asked for, and a part', () => link.converter !== null && w.uploads.length > 0);
  assert.deepEqual([...new Set(w.from)], ['127.0.0.2']);
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('the word that a run is over comes after its last part', async () => {
  let answer: (() => void) | null = null;
  // A film of one part: that, the list, and the list once more with its end.
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, onUpload: (n) => (n === 2 ? new Promise((r) => (answer = r)) : undefined) });
  await w.until('the last upload and the converter\'s end', () => !!answer && ended(w) === 1);
  await sleep(500);
  assert.deepEqual(about(link, 0, 'job.exit'), [], 'the server hasn\'t said yet that it has everything');
  answer!();
  await w.until('the word', () => about(link, 0, 'job.exit').length === 1);
  assert.deepEqual([about(link, 0, 'job.exit')[0].code, w.uploads], [0, ['T0/seg0.ts', 'T0/ff.m3u8', 'T0/ff.m3u8']]);
});

test('a run whose converter is done and whose parts are still on their way is over when the server says so', async () => {
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, onUpload: () => new Promise(() => {}) });
  for (const [n, name] of ['SIGKILL', 'SIGTERM'].entries()) {
    if (n) convert(w, link, n, ...partsOf(w, n));
    await w.until('the converter\'s end', () => ended(w) === n + 1);
    await sleep(300);
    assert.deepEqual(about(link, n, 'job.exit'), []);
    signal(link, n, name);
    await w.until('the word', () => about(link, n, 'job.exit').length === 1);
  }
  assert.deepEqual(w.uploads, ['T0/seg0.ts', 'T1/seg0.ts'], 'what was waiting isn\'t sent any more');
});

test('a run that the server doesn\'t know any more is ended', async () => {
  const { w, link } = await converting({ fake: { FAKE_PART_MS: '200' }, onUpload: () => ({ status: 404, error: 'not_found', message: 'No such job' }) });
  await w.until('the word about it', () => about(link, 0, 'job.error').length === 1);
  assert.equal(about(link, 0, 'job.error')[0].message, 'No such job');
  const { pid } = w.log()[0];
  await w.until('the converter to be gone', () => {
    try {
      return !process.kill(pid, 0);
    } catch {
      return true;
    }
  });
  assert.equal(ended(w), 0, 'and not by itself');
  await sleep(300);
  assert.deepEqual([about(link, 0, 'job.error').length, about(link, 0, 'job.exit')], [1, []], 'that was the last word about it');
});

test('a converter that can\'t be started: the server hears that once, and nothing more of the run', async () => {
  const { w, link } = await converting({ ffmpeg: path.join(os.tmpdir(), 'there-is-no-such-converter'), relay: { aliveMs: 100, windowMs: 500 } });
  await w.until('the word about it', () => about(link, 0, 'job.error').length === 1);
  assert.match(about(link, 0, 'job.error')[0].message!, /ENOENT/);
  // A run that is still open says at least once what it waits for.
  await sleep(1500);
  assert.deepEqual(link.heard.filter((m) => m.jobId).map((m) => m.type), ['job.started', 'job.error']);
});

test('a converter that can\'t be started just now is tried once more a moment later; when that fails too, the server hears why', async () => {
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, busy: [0, 1, 2] });
  const t = Date.now();
  const words = (n: number) => link.heard.filter((m) => m.jobId === `job-${n}` && m.type !== 'job.alive').map((m) => m.message ?? m.type);
  await w.until('the word about it', () => about(link, 0, 'job.error').length === 1);
  const ms = Date.now() - t;
  assert.ok(ms > 400 && ms < 3000, `after ${ms} ms`);
  assert.deepEqual([w.started.length, words(0)], [2, ['spawn EBUSY']]);

  convert(w, link, 1, ...partsOf(w, 1));
  await w.until('its end', () => about(link, 1, 'job.exit').length === 1);
  assert.deepEqual([w.started.length, words(1), partsAt(w, 1)], [4, ['job.started', 'job.exit'], [0]]);
  await sleep(700);
  assert.deepEqual([w.started.length, words(0)], [4, ['spawn EBUSY']], 'that was the last word about it');
});

test('before a converter is tried once more: its run can be ended, be told to stand still, or be lost with the connection', async () => {
  const w = await program({ ...upToDate(), ...usual, fake: WORKS, busy: [0, 1, 3] });
  const link = await hello(w, 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  signal(link, 0, 'SIGKILL');
  await sleep(700);
  assert.equal(w.started.length, 1, 'nobody wants it any more');

  convert(w, link, 1, ...partsOf(w, 1));
  signal(link, 1, 'SIGSTOP');
  await w.until('its converter', () => w.started.length === 3);
  await standsStill(w);
  signal(link, 1, 'SIGCONT');
  await goesOn(w, 1);

  convert(w, link, 2, ...partsOf(w, 2));
  link.ws!.close();
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-1'], 'of the other one there is nothing to keep');
  letIn(second, { 1: 'keep' });
  await sleep(700);
  assert.deepEqual([w.started.length, link.heard.filter((m) => m.type === 'job.error')], [4, []]);
  await endAll(w, second, 1);
});

test('a job id that is used again: what waited of its first run isn\'t sent any more, and only the second one says how it ended', async () => {
  let answer: (() => void) | null = null;
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, onUpload: (n) => (n ? undefined : new Promise((r) => (answer = r))) });
  await w.until('the first converter\'s end, and a part that waits', () => !!answer && ended(w) === 1);
  say(link, { type: 'job.start', jobId: 'job-0', args: command(w, 1, ...partsOf(w, 1)) });
  await w.until('the second converter', () => w.started.length === 2);
  answer!();
  await w.until('its end', () => about(link, 0, 'job.exit').length > 0);
  await sleep(500);
  assert.deepEqual([about(link, 0, 'job.exit').map((m) => m.code), about(link, 0, 'job.error')], [[0], []]);
  assert.deepEqual(w.uploads, ['T0/seg0.ts', 'T1/seg0.ts', 'T1/ff.m3u8', 'T1/ff.m3u8']);
});

test('signs of life: they come while a converter works, and none while it hangs', async () => {
  // The second run begins two parts before the one at which a converter hangs, the first one doesn't get there.
  const { w, link } = await converting({ fake: { FAKE_PART_MS: '200', FAKE_HANG_AT: '1000' }, relay: { aliveMs: 300, windowMs: 1000 } });
  convert(w, link, 1, '-start_number', '998', ...partsOf(w, 1));
  try {
    const signs = (n: number) => about(link, n, 'job.alive');
    await w.until('its last part', () => w.uploads.includes('T1/seg999.ts'));
    // One more for that, and one when it is known what it waits for.
    await sleep(2000);
    const [works, hangs] = [signs(0).length, signs(1).length];
    await w.until('more signs of the first one', () => signs(0).length >= works + 4);
    assert.ok(hangs > 0, 'it worked before');
    assert.equal(signs(1).length, hangs);
    assert.equal(signs(0).at(-1)!.waitsFor, 'converter');
  } finally {
    // (Nothing else would end the one that hangs when the test fails.)
    for (const n of [0, 1]) signal(link, n, 'SIGKILL');
    await w.until('their ends', () => link.heard.filter((m) => m.type === 'job.exit').length === 2);
  }
});

test('a converter that doesn\'t know the pause key, and has sent something: the worker is sure of it without the server\'s word', async () => {
  const { w, link } = await converting({ platform: 'win32', fake: { FAKE_NO_KEYS: '1', FAKE_PART_MS: '200' }, answer: { ms: 300, afterStartMs: 300 } });
  await w.until('its first part', () => w.uploads.length > 0);
  signal(link, 0, 'SIGSTOP');
  await w.until('the word about it', () => /can't be paused/.test(w.said()));
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('a connection that takes longer to open than the server may be silent isn\'t given up', async () => {
  const w = await program({ timing: { silenceMs: 500 }, handshake: () => sleep(1200).then(() => true), onHello: pings });
  await w.until('the hello', () => w.links.some((l) => l.heard.length > 0));
  assert.equal(w.links.length, 1);
});

test('a server address that redirects the connection to another host isn\'t followed there', async () => {
  let asked = 0;
  const other = http.createServer().on('connection', (s) => {
    asked++;
    s.destroy();
  });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  try {
    const w = await program({ ...usual, handshake: (n) => n > 0 });
    w.links[0].raw.end(`HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:${(other.address() as AddressInfo).port}/\r\nContent-Length: 0\r\n\r\n`);
    await w.until('its next try', () => w.links[1]?.heard.length > 0);
    assert.equal(asked, 0);
  } finally {
    other.close();
  }
});

test('the log says why a connection failed, also when the server hasn\'t', async () => {
  const w = await program({ ...usual, handshake: (n) => n !== 1 });
  await w.until('the hello', () => w.links[0].heard.length > 0);
  // More than any message of a server.
  w.links[0].ws!.send('x'.repeat(1024 * 1024 + 1));
  await w.until('the second connection', () => w.links.length === 2);
  w.links[1].raw.end('HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n');
  await w.until('the third connection', () => w.links.length === 3);
  assert.deepEqual([...w.said().matchAll(/Disconnected from \S+ \((.+)\);/g)].map((m) => m[1]), ['Max payload size exceeded', 'Unexpected server response: 503']);
});

/* --------------------- while the connection is gone --------------------- */

/** Let a worker in as a server does that lets runs go on: `becomes` says what is to become of those that the hello has named. */
const letIn = (link: Link, becomes: Record<number, 'keep' | 'pause' | 'end'> = {}) => {
  say(link, { type: 'welcome', name: 'Shed', partReports: true, runs: Object.entries(becomes).map(([n, what]) => ({ jobId: `job-${n}`, do: what })) });
  return pings(link);
};
/** Its last hardware test is up to date, so none runs here. */
const upToDate = () => {
  const report = tested('1');
  return { report, cards: report.devices };
};
/** The n-th connection, from 0, once the worker has said hello on it. */
const hello = async (w: Program, n: number) => {
  await w.until(`hello on connection ${n}`, () => w.links[n]?.heard.length > 0, 15_000);
  return w.links[n];
};
const named = (link: Link) => link.heard[0].runs;
/** The numbers of the parts that the server has got of a run. */
const partsAt = (w: Program, n: number) => w.uploads.flatMap((u) => {
  const [, run, part] = /^T(\d+)\/seg(\d+)\./.exec(u) ?? [];
  return Number(run) === n ? Number(part) : [];
});
const goesOn = async (w: Program, n = 0) => {
  const had = partsAt(w, n).length;
  await w.until(`two more parts of run ${n}`, () => partsAt(w, n).length >= had + 2, 10_000);
};
const standsStill = async (w: Program) => {
  let [had, since] = [-1, 0];
  await w.until('nothing new for a while', () => {
    if (w.uploads.length !== had) [had, since] = [w.uploads.length, Date.now()];
    return Date.now() - since > 700;
  }, 10_000);
};
const there = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** The converter of a run, once it is there. */
const converter = async (w: Program, n = 0) => {
  const start = () => w.log().find((l) => l.event === 'start' && l.args!.at(-1)!.includes(`/T${n}/`));
  await w.until(`the converter of run ${n}`, () => !!start());
  return start()!.pid;
};
/** What the worker has said about how a run ended. */
const ends = (link: Link) => link.heard.filter((m) => m.type === 'job.exit' || m.type === 'job.error');
/** (They outlive a worker that is killed, and write into the folder that is removed after the test.) */
const endAll = async (w: Program, link: Link, ...runs: number[]) => {
  for (const n of runs) signal(link, n, 'SIGKILL');
  await w.until('their ends', () => runs.every((n) => about(link, n, 'job.exit').length > 0));
};
const WORKS = { FAKE_PART_MS: '200' };

test('how long a worker waits before it tries again', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => pauseBefore(n, 0)), [1000, 2000, 4000, 5000, 5000]);
  assert.deepEqual([119_999, 120_000, 180_000, 600_000].map((lostMs) => pauseBefore(9, lostMs)), [5000, 10_000, 20_000, 30_000]);
});

test('a converter goes on while the connection is gone, and the worker names it when it is back', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  assert.deepEqual(named(link), []);
  letIn(link);
  await goesOn(w);
  link.raw.destroy();
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-0']);
  // One begins before the answer is there and one right after it. Nobody has named those.
  convert(w, second, 1, ...partsOf(w, 1));
  letIn(second, { 0: 'keep' });
  convert(w, second, 2, ...partsOf(w, 2));
  for (const n of [0, 1, 2]) await goesOn(w, n);
  assert.deepEqual([ends(second), w.started.length], [[], 3]);

  second.raw.destroy();
  const third = await hello(w, 2);
  assert.deepEqual(named(third), ['job-0', 'job-1', 'job-2']);
  letIn(third, { 0: 'end', 2: 'keep' });
  const [first, notMentioned] = [await converter(w, 0), await converter(w, 1)];
  await w.until('the two that aren\'t wanted to be gone', () => !there(first) && !there(notMentioned));
  await goesOn(w, 2);
  assert.deepEqual([ends(third), w.started.length], [[], 3]);
  await endAll(w, third, 2);
});

test('a connection that breaks before the welcome changes nothing: the run goes on and is named again, and the pauses get longer until the server lets the worker in', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  await goesOn(w);
  const pauses: number[] = [];
  const breaks = async (n: number) => {
    const t = Date.now();
    w.links[n].raw.destroy();
    const next = await hello(w, n + 1);
    pauses.push(next.at - t);
    assert.deepEqual(named(next), ['job-0']);
    return next;
  };
  for (const n of [0, 1, 2]) await breaks(n);
  letIn(w.links[3], { 0: 'keep' });
  await goesOn(w);
  const last = await breaks(3);
  for (const [i, ms] of [1000, 2000, 4000, 1000].entries()) assert.ok(pauses[i] > ms - 100 && pauses[i] < ms + 1200, `${pauses} ms`);
  assert.deepEqual([w.started.length, ended(w), w.links.flatMap(ends)], [1, 0, []]);
  letIn(last, { 0: 'keep' });
  await endAll(w, last, 0);
});

test('goOnMs counts from the first loss, also when connections open meanwhile that never get a welcome', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, onHello: (l, n) => n > 0 && l.raw.destroy(), timing: { silenceMs: 60_000, goOnMs: 4500 } });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  const t = Date.now();
  link.raw.destroy();
  await w.until('the converter to be gone', () => !there(pid), 15_000);
  const ms = Date.now() - t;
  assert.ok(ms > 4300 && ms < 6500, `after ${ms} ms`);
  assert.deepEqual(w.links.slice(1).map(named), [['job-0'], ['job-0']]);
});

test('a server whose name takes long to look up: a worker without a run waits for it, and one with a run begins a new try sooner', async () => {
  // As with a name server that is gone, before the one that answers, on a computer that keeps no answers.
  const w = await program({ ...upToDate(), name: 'server.test', nameMs: 2000, fake: WORKS, timing: { silenceMs: 60_000, openMs: 1000, goOnMs: 1500 } });
  const link = await hello(w, 0);
  const givenUp = () => w.said().split('(no answer)').length - 1;
  assert.equal(givenUp(), 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  await goesOn(w);
  link.raw.destroy();
  await w.until('a try to be given up', () => givenUp() === 1);
  // After goOnMs its converter has ended, and nothing waits for the server any more.
  assert.deepEqual(named(await hello(w, 1)), []);
  assert.equal(givenUp(), 1);
});

test('another program has taken the worker\'s place with its key: the worker says so once, and keeps away for a while; its converter goes on as after any loss', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, handshake: (n) => n < 2, timing: { silenceMs: 60_000, replacedMs: 3000, goOnMs: 4500 } });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  const replaced = async (n: number) => {
    const t = Date.now();
    w.links[n].ws!.close(4003, 'replaced');
    await goesOn(w);
    await w.until('its next try', () => w.links.length === n + 2);
    const ms = w.links[n + 1].at - t;
    assert.ok(ms > 2900 && ms < 4200, `after ${ms} ms`);
    return t;
  };
  await replaced(0);
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-0']);
  letIn(second, { 0: 'keep' });
  await goesOn(w);

  // This time nobody answers after that.
  const t = await replaced(1);
  await w.until('the converter to be gone', () => !there(pid), 10_000);
  const ms = Date.now() - t;
  assert.ok(ms > 4300 && ms < 6500, `after ${ms} ms`);
  assert.equal(w.said().split('Another program has connected').length - 1, 1, w.said());
});

test('two programs with one key: they don\'t take each other\'s place all the time, and a film there gets its parts', async (t) => {
  const { worker, key } = createWorker('Two programs');
  const start = async (what: string) => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-one-key-'));
    // (A part takes longer than the second after which a worker is back when its connection is lost.)
    const w = workerProgram(data, `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, key, { ...upToDate(), timing: { replacedMs: 8000 }, converter: FAKE, fake: { FAKE_PART_MS: '1300' } });
    t.after(async () => {
      w.p.kill('SIGKILL');
      await w.ended;
      fs.rmSync(data, REMOVE);
    });
    /** How often the server has let it in. */
    const letIn = () => w.said().split('Paired with').length - 1;
    await until(what, () => letIn() === 1, 30_000);
    return { letIn, saysWhy: () => w.said().split('Another program has connected').length - 1 };
  };
  const first = await start('the first program');
  const job = filmJob();
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'two', label: 'Two programs', workerId: worker.id, physicalKey: `worker:${worker.id}:cpu` }] });
  job.start(0);
  const runs = new Set<string>();
  let n = 0;
  const plays = async (parts: number) => {
    for (const end = n + parts; n < end; n++) {
      await ask(job, n);
      runs.add(/the run from .* by \d+/.exec(body(job, n))![0]);
    }
  };
  await plays(2);
  const second = await start('the second program');
  const at = Date.now();
  await plays(3);
  assert.deepEqual([first.letIn(), second.letIn(), first.saysWhy(), runs.size], [1, 1, 1, 2]);
  while (first.letIn() === 1) await plays(1);
  assert.ok(Date.now() - at > 7000, `back after ${Date.now() - at} ms`);
  await plays(2);
  assert.deepEqual([first.letIn(), second.letIn(), first.saysWhy(), second.saysWhy()], [2, 1, 1, 1]);
  assert.ok(runs.size <= 3, `${runs.size} runs for ${n} parts`);
  // (So that no converter outlives its worker.)
  job.stop();
  await sleep(300);
});

test('silence is found after quietMs, and after goOnMs the converters end, also when the clock is set back meanwhile', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, handshake: (n) => n === 0, timing: { silenceMs: 60_000, quietMs: 800, goOnMs: 2500 } });
  const silent = letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  silent();
  const t = Date.now();
  unplug(link);
  await w.until('the silence to be found', () => /nothing heard from it for 1 s/.test(w.said()));
  const lost = Date.now();
  assert.ok(lost - t > 500 && lost - t < 1800, `after ${lost - t} ms`);
  w.sleep(-3_600_000);
  await goesOn(w);
  await w.until('the converter to be gone', () => !there(pid), 10_000);
  const ms = Date.now() - lost;
  assert.ok(ms > 2300 && ms < 5000, `after ${ms} ms`);
  assert.ok(w.links.length > 1, 'it tries to connect again');
});

test('a worker that was held up itself doesn\'t give up a server that is there', async () => {
  const w = await program({ ...upToDate(), timing: { silenceMs: 60_000, quietMs: 600 } });
  letIn(await hello(w, 0));
  await w.until('the welcome to be read', () => w.reports.length === 1);
  for (let i = 0; i < 3; i++) {
    // Longer than the server may be silent.
    w.heldUp(1200);
    await sleep(1700);
  }
  assert.equal(w.links.length, 1);
  assert.doesNotMatch(w.said(), /nothing heard/);
});

test('how a run ended while the connection was gone: the server hears its last words and its end afterwards, and the end once more when that line breaks soon', async () => {
  let w!: Program;
  const message = `${'x'.repeat(5000)} Error while opening encoder`;
  const converts = await converting({
    ...upToDate(), fake: { ...FAILS, FAKE_MESSAGE: message }, timing: { silenceMs: 60_000, openMs: 20_000, endedMs: 2000 },
    // The worker is only let in again when all is over.
    handshake: async (n) => {
      if (n === 1) await until('the converter\'s end', () => ended(w) === 1).then(() => sleep(500));
      return true;
    },
  });
  w = converts.w;
  letIn(converts.link);
  await converter(w);
  converts.link.raw.destroy();
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-0']);
  await sleep(300);
  assert.deepEqual(second.heard.length, 1, 'nothing before the server has said what is to become of it');
  letIn(second, { 0: 'keep' });
  await w.until('its end', () => ends(second).length === 1);
  assert.deepEqual(second.heard.filter((m) => m.jobId).map((m) => m.type), ['job.stderr', 'job.exit']);
  const { data, again } = about(second, 0, 'job.stderr')[0];
  assert.deepEqual([data!.length, data!.trimEnd().endsWith('x Error while opening encoder'), ends(second)[0].code], [4000, true, 1]);
  assert.equal(again, true, 'nobody knows whether they are new, so they aren\'t called that');

  second.raw.destroy();
  const third = await hello(w, 2);
  assert.deepEqual(named(third), ['job-0'], 'the server may not have heard it');
  letIn(third, { 0: 'keep' });
  await w.until('its end once more', () => ends(third).length === 1);
  assert.deepEqual(third.heard.filter((m) => m.jobId), second.heard.filter((m) => m.jobId), 'and why, which it may not have heard either');

  await sleep(2500);
  third.raw.destroy();
  assert.deepEqual(named(await hello(w, 3)), [], 'by now it has');
});

test('a run that fails while nobody knows yet that the connection is gone: the server hears why, and not only that it did', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: FAILS, timing: { silenceMs: 60_000, quietMs: 5000 } });
  const silent = letIn(link);
  await converter(w);
  silent();
  unplug(link);
  await w.until('the converter\'s end', () => ended(w) === 1);
  await sleep(500);
  assert.doesNotMatch(w.said(), /nothing heard from it/, 'the worker has said it into that connection');
  const second = await hello(w, 1);
  assert.deepEqual([named(second), about(link, 0, 'job.exit')], [['job-0'], []]);
  letIn(second, { 0: 'keep' });
  await w.until('its end', () => ends(second).length === 1);
  assert.deepEqual(second.heard.filter((m) => m.jobId).map((m) => m.type), ['job.stderr', 'job.exit']);
  // The server keeps the last 4000 characters. So many come, and what it has heard before has no place beside them.
  const { data } = about(second, 0, 'job.stderr')[0];
  assert.deepEqual([data!.length, data!.trim()], [4000, 'Error while opening encoder']);
});

test('what a run waits for: the worker says it again when it is back, for a converter that takes nothing has nothing new to say', async () => {
  // Their film never comes, and they make nothing.
  const { w, link } = await converting({ ...upToDate(), fake: { FAKE_READS: '1', FAKE_HANG_AT: '0' }, relay: { windowMs: 4000 } });
  const signs = (l: Link, n: number) => about(l, n, 'job.alive').map(({ waitsFor, again }) => [waitsFor, again]);
  const says = (l: Link, n: number) => w.until(`what run ${n} waits for`, () => signs(l, n).at(-1)?.[0] === 'network', 10_000);
  letIn(link);
  await says(link, 0);
  // Of this one the worker can't tell yet when it is back.
  convert(w, link, 1, ...partsOf(w, 1));
  await w.until('the second run', () => about(link, 1, 'job.started').length === 1);
  link.raw.destroy();
  const second = await hello(w, 1);
  letIn(second, { 0: 'keep', 1: 'keep' });
  await says(second, 0);
  assert.deepEqual(signs(second, 0), [['network', true]]);
  await says(second, 1);
  assert.deepEqual(signs(second, 1).filter(([, again]) => again !== undefined), [], 'that was new');

  // One that is to stand still says it as well, but none that is over.
  second.raw.destroy();
  process.kill(await converter(w, 1), 'SIGKILL');
  const third = await hello(w, 2);
  await sleep(300);
  letIn(third, { 0: 'pause', 1: 'keep' });
  await says(third, 0);
  await w.until('the end of the other', () => ends(third).length === 1);
  assert.deepEqual(third.heard.filter((m) => m.jobId).map((m) => [m.jobId, m.type, m.again]), [['job-0', 'job.alive', true], ['job-1', 'job.exit', undefined]]);
  await endAll(w, third, 0);
});

for (const platform of process.platform === 'win32' ? ['win32'] : ['win32', 'linux']) {
  test(`a worker on ${platform}: paused before and wanted now, a converter goes on; the other way round it stands still`, async () => {
    const { w, link } = await converting({ platform, ...upToDate(), fake: WORKS });
    letIn(link);
    await goesOn(w);
    signal(link, 0, 'SIGSTOP');
    await standsStill(w);
    link.raw.destroy();
    const second = await hello(w, 1);
    await standsStill(w);
    letIn(second, { 0: 'keep' });
    await goesOn(w);

    second.raw.destroy();
    const third = await hello(w, 2);
    await goesOn(w);
    letIn(third, { 0: 'pause' });
    await standsStill(w);
    signal(third, 0, 'SIGCONT');
    await goesOn(w);
    assert.equal(w.started.length, 1);
    await endAll(w, third, 0);
  });
}

test('an older server after an update back: what still runs ends at its welcome, and from then on with the connection', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  await goesOn(w);
  const first = await converter(w);
  link.raw.destroy();
  const second = await hello(w, 1);
  assert.ok(there(first));
  welcome(second);
  await w.until('the converter to be gone', () => !there(first));

  convert(w, second, 1, ...partsOf(w, 1));
  await goesOn(w, 1);
  second.raw.destroy();
  assert.deepEqual(named(await hello(w, 2)), []);
  assert.ok(!there(await converter(w, 1)));
});

test('a server that was restarted doesn\'t know the run any more: its converter ends', async () => {
  const { worker } = createWorker('Of a server that was restarted');
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  link.raw.destroy();
  const second = await hello(w, 1);
  // The real server's answer.
  attach(worker.id, second.heard[0] as Parameters<typeof attach>[1], (m) => say(second, m), () => {});
  await w.until('the converter to be gone', () => !there(pid));
  assert.deepEqual(ends(second), []);
  deleteWorker(worker.id);
});

test('a key that was removed meanwhile: the converters end, and so does the worker', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, timing: { silenceMs: 60_000, reportMs: 300 } });
  letIn(link);
  await goesOn(w);
  const pid = await converter(w);
  link.raw.destroy();
  (await hello(w, 1)).ws!.close(4001, 'unknown worker key');
  await w.until('the converter to be gone', () => !there(pid));
  assert.ok(await within(w.ended, 5000), 'the worker still runs');
  assert.match(w.said(), /does not know this worker key/);
});

test('ten short drops in a row: one converter, and one connection at a time', async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  letIn(link);
  for (let n = 1; n <= 10; n++) {
    await goesOn(w);
    w.links[n - 1].raw.destroy();
    const next = await hello(w, n);
    assert.deepEqual([named(next), w.links.filter((l) => !l.closed).length], [['job-0'], 1]);
    letIn(next, { 0: 'keep' });
  }
  await goesOn(w);
  assert.deepEqual([w.links.length, w.started.length, ended(w)], [11, 1, 0]);
  // The control connection, and an upload or two.
  assert.ok(w.connections() <= 3, `${w.connections()} connections`);
  const parts = [...new Set(partsAt(w, 0))];
  assert.deepEqual(parts, parts.map((_, n) => n), 'none is missing, and they came in their order');
  await endAll(w, w.links[10], 0);
});

// (On Windows a closed console window is SIGHUP.)
for (const name of ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGHUP'] : [])] as NodeJS.Signals[]) {
  test(`a worker that is stopped with ${name} says goodbye, ends its converters and still sends what they have finished`, async () => {
    let answer!: () => void;
    const { w, link } = await converting({ fake: { FAKE_PART_MS: '100' }, onUpload: (n) => (n ? undefined : new Promise((r) => (answer = r))) });
    const made = () => w.log().flatMap((l) => l.part ?? []);
    await w.until('some parts that wait for the first one', () => made().length > 4);
    // (The last one may still be on its way to the worker.)
    const waiting = made().slice(0, -1);
    const pid = await converter(w);
    const t = Date.now();
    w.signal(name);
    await w.until('the goodbye', () => link.heard.at(-1)?.type === 'goodbye');
    await sleep(200);
    assert.deepEqual(partsAt(w, 0), [0]);
    answer();
    const at = await within(w.ended, 5000);
    assert.ok(at && at - t < 1500, at ? `after ${at - t} ms` : 'it still runs');
    assert.deepEqual(waiting.filter((n) => !partsAt(w, 0).includes(n)), []);
    assert.equal(link.heard.at(-1)!.type, 'goodbye', 'nothing is said about the runs that it ended itself');
    await w.until('the converter to be gone', () => !there(pid));
  });
}

test('a worker that is stopped doesn\'t wait for long until the server has taken the last parts', async () => {
  const { w } = await converting({ fake: { FAKE_PART_MS: '100' }, onUpload: () => new Promise(() => {}) });
  await w.until('a part that waits', () => w.uploads.length === 1);
  const t = Date.now();
  w.signal('SIGTERM');
  const at = await within(w.ended, 6000);
  assert.ok(at && at - t > 1500 && at - t < 3500, at ? `after ${at - t} ms` : 'it still runs');
});

test('a worker that is being stopped takes no job any more, not even one that was on its way already', async () => {
  // It goes on for a while, because a part waits.
  const { w, link } = await converting({ fake: WORKS, onUpload: () => new Promise(() => {}) });
  await w.until('a part that waits', () => w.uploads.length === 1);
  link.ws!.on('message', (m: Buffer) => JSON.parse(String(m)).type === 'goodbye' && convert(w, link, 1, ...partsOf(w, 1)));
  w.signal('SIGTERM');
  assert.ok(await within(w.ended, 6000), 'it still runs');
  assert.equal(link.heard.at(-1)!.type, 'goodbye');
  assert.equal(w.started.length, 1);
});

if (process.platform !== 'win32') {
  test('a closed terminal ends a worker as it ends every program there, so that nohup goes on working', async () => {
    const w = await program({});
    const link = await hello(w, 0);
    w.signal('SIGHUP');
    assert.ok(await within(w.ended, 4000), 'it still runs');
    assert.equal(link.heard.at(-1)!.type, 'hello');
  });
}

test('the worker program is ended hard in mid-film: its converter is gone soon after', async () => {
  const { w, link } = await converting({ fake: WORKS });
  await goesOn(w);
  // Windows ends it with the program, whatever it does. Elsewhere it ends by itself, because nobody takes its parts any more.
  if (process.platform === 'win32') {
    signal(link, 0, 'SIGSTOP');
    await standsStill(w);
  }
  const pid = await converter(w);
  w.kill();
  await w.ended;
  await w.until('the converter to be gone', () => !there(pid));
});

/* ------------------------ the person at that computer --------------------- */

/** What the worker has said about its computer since its hello. */
const guests = (link: Link) => link.heard.filter((m) => m.type === 'guest').map((m) => m.guest!);
const noMemory = process.platform === 'darwin' && 'on macOS a worker doesn\'t say how much memory is free';

test('pause is kept over a restart of the worker, and the next hello says it', async () => {
  const first = await program(usual);
  const link = await hello(first, 0);
  assert.equal(link.heard[0].guest!.paused, false);
  say(link, { type: 'pause', on: true });
  await first.until('its answer', () => guests(link).length > 0);
  assert.deepEqual(guests(link).map((g) => g.paused), [true]);
  link.raw.destroy();
  assert.equal((await hello(first, 1)).heard[0].guest!.paused, true, 'on the next connection');
  // Ended hard: once it has answered, nothing is left to be done.
  first.kill();
  await first.ended;

  const second = await program({ ...usual, data: first.data });
  const again = await hello(second, 0);
  assert.equal(again.heard[0].guest!.paused, true, 'after a restart');
  // It answers also when that changes nothing.
  for (const on of [true, false]) say(again, { type: 'pause', on });
  await second.until('its answers', () => guests(again).length > 1);
  assert.deepEqual(guests(again).map((g) => g.paused), [true, false]);
  second.kill();
  await second.ended;

  const third = await program({ ...usual, data: first.data });
  assert.equal((await hello(third, 0)).heard[0].guest!.paused, false, 'after the next one');
  third.kill();
  await third.ended;
});

test('a pause that can\'t be stored doesn\'t count: the server hears so, and the log says why', (t) => {
  const said: boolean[] = [];
  const guest = new Guest((state) => void said.push(state.paused));
  t.after(() => guest.close());
  const lines = () => recentLogLines(5000).filter((l) => l.includes(' worker: ') && l.includes('paused'));
  const before = lines().length;
  const full = t.mock.method(db, 'upsert', () => {
    throw new Error('database or disk is full');
  });
  guest.paused = true;
  assert.deepEqual([guest.state.paused, said], [false, [false]]);
  assert.equal(lines().length, before + 1);
  assert.match(lines().at(-1)!, /\[WARN\] worker: .*: database or disk is full$/);
  full.mock.restore();
  guest.paused = true;
  assert.deepEqual([guest.state.paused, said, lines().length], [true, [false, true], before + 1]);
  // (The next tests begin with a computer that isn't paused.)
  guest.paused = false;
});

test('paused goes out at once, free memory only when it has changed by a quarter, and not again before its time is over', { skip: noMemory }, async () => {
  const restMs = 2000;
  const w = await program({ ...usual, freeMemory: 8e9, guest: { lookMs: 20, restMs } });
  const link = await hello(w, 0);
  const at: number[] = [];
  link.ws!.on('message', (m: Buffer) => void (JSON.parse(String(m)).type === 'guest' && at.push(Date.now())));
  const { guest } = link.heard[0];
  assert.deepEqual(guest, { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: 8e9 });
  w.freeMemory(6.1e9);
  await sleep(300);
  assert.deepEqual(guests(link), []);
  w.freeMemory(6e9);
  await w.until('a word about it', () => at.length === 1);
  w.freeMemory(3e9);
  await w.until('the next one', () => at.length === 2);
  assert.ok(at[1] - at[0] > restMs - 500, `after ${at[1] - at[0]} ms`);

  w.freeMemory(9e9);
  await sleep(200);
  assert.equal(at.length, 2, 'it has to wait');
  say(link, { type: 'pause', on: true });
  await w.until('its answer', () => at.length === 3);
  assert.ok(at[2] - at[1] < restMs - 500, `after ${at[2] - at[1]} ms`);
  await sleep(restMs + 300);
  assert.deepEqual(guests(link), [{ ...guest, freeMemory: 6e9 }, { ...guest, freeMemory: 3e9 }, { ...guest, paused: true, freeMemory: 9e9 }], 'the answer had all there was to say');
});

test('free memory is unknown on macOS, whose figure leaves out what the system would give back at once', (t) => {
  t.mock.method(os, 'freemem', () => 8e9);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  t.after(() => void Object.defineProperty(process, 'platform', platform));
  const freeOn = (value: string) => {
    Object.defineProperty(process, 'platform', { ...platform, value });
    const guest = new Guest(() => {});
    guest.close();
    return guest.state.freeMemory;
  };
  assert.deepEqual(['linux', 'win32', 'darwin'].map(freeOn), [8e9, 8e9, null]);
});

test('an older server: guest, oneAddress and why do no harm', { skip: noMemory }, async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, freeMemory: 8e9, guest: { lookMs: 20 } });
  welcome(link);
  // All that such a server reads is there as before.
  const { type, version, host, platform, arch, runs, cardTests } = link.heard[0] as Link['heard'][number] & Record<string, unknown>;
  assert.deepEqual([type, typeof version, host, platform, arch, runs, cardTests], ['hello', 'string', os.hostname(), process.platform, process.arch, [], true]);
  await goesOn(w);
  w.freeMemory(2e9);
  await w.until('a word that it doesn\'t know', () => guests(link).length > 0);
  await goesOn(w);
  assert.deepEqual([w.links.length, w.started.length, ends(link)], [1, 1, []]);
  w.signal('SIGINT');
  assert.ok(await within(w.ended, 5000), 'it still runs');
  assert.deepEqual([link.heard.at(-1)!.type, ends(link)], ['goodbye', []]);
});

test('Ctrl+C says why', async () => {
  const w = await program(usual);
  const link = await hello(w, 0);
  w.signal('SIGINT');
  assert.ok(await within(w.ended, 4000), 'it still runs');
  assert.deepEqual(link.heard.at(-1), { type: 'goodbye', why: 'stop' });
});

test('a worker\'s converter gives way to other programs, the worker itself doesn\'t', async () => {
  const { w, link } = await converting({ fake: WORKS });
  assert.deepEqual([os.getPriority(await converter(w)), os.getPriority(w.pid)], [10, 0]);
  await endAll(w, link, 0);
});

test('a run that begins on a worker, or goes on after a pause, ends a speed test there', { skip: noFfmpeg }, async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  const speedTests = () => w.said().match(/^Speed test.*$/gm) ?? [];
  /** (As fast as it plays, so it would go on for 10 s. By itself it ends as well: nobody else would end it if this test fails.) */
  const begins = async () => {
    const n = speedTests().length;
    w.speedTest(['-re', '-t', '30', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'null', '-']);
    await w.until('a speed test', () => speedTests().length === n + 1);
  };
  await converter(w);
  signal(link, 0, 'SIGSTOP');
  await begins();
  await sleep(300);
  assert.deepEqual(speedTests(), ['Speed test begins']);
  signal(link, 0, 'SIGCONT');
  await w.until('its end', () => speedTests().length === 2);
  await begins();
  convert(w, link, 1);
  await w.until('the end of the next one', () => speedTests().length === 4);
  assert.deepEqual(speedTests(), Array(2).fill(['Speed test begins', 'Speed test: stopped']).flat());
  await converter(w, 1);
  await endAll(w, link, 0, 1);
});

test('a worker that was started with a low priority: its converter isn\'t raised, and on Windows the worker raises itself', async () => {
  // (Windows has only one step between normal and the lowest.)
  const windows = process.platform === 'win32';
  const { w, link } = await converting({ fake: WORKS, priority: 15 });
  const pid = await converter(w);
  assert.match(w.said(), windows ? /^Starts with priority 10$/m : /^Starts with priority 15$/m);
  assert.deepEqual([os.getPriority(pid), os.getPriority(w.pid)], windows ? [10, 0] : [15, 15]);
  await endAll(w, link, 0);
});

// (The real programs above don't show this everywhere: without root Linux refuses such a raise by itself, and on Windows the worker's
// converter begins at normal.)
test('a converter is never raised: only one with a higher priority than below normal is changed', (t) => {
  const set = t.mock.method(os, 'setPriority', () => {});
  const get = t.mock.method(os, 'getPriority', () => 0);
  const changed = (priority: number) => {
    get.mock.mockImplementation(() => priority);
    set.mock.resetCalls();
    belowNormal({ pid: 4711 } as ChildProcess);
    return set.mock.calls.map((c) => c.arguments);
  };
  assert.deepEqual([-10, 0, 10, 15, 19].map(changed), [[[4711, 10]], [[4711, 10]], [], [], []]);
});

test('a worker that can\'t raise itself to normal says so in its log, once, and goes on', (t) => {
  const lines = () => recentLogLines(5000).filter((l) => l.includes(' worker: ') && l.includes('priority'));
  const get = t.mock.method(os, 'getPriority', () => 10);
  const set = t.mock.method(os, 'setPriority', () => {});
  raiseToNormal();
  assert.deepEqual([set.mock.calls.map((c) => c.arguments), lines()], [[[0]], []], 'raised');
  get.mock.mockImplementation(() => 0);
  raiseToNormal();
  assert.deepEqual([set.mock.callCount(), lines()], [1, []], 'at normal already');
  get.mock.mockImplementation(() => 10);
  set.mock.mockImplementation(() => {
    throw new Error('access is denied');
  });
  raiseToNormal();
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /\[WARN\] worker: .*below normal priority.*: access is denied$/);
});

test('a converter that is gone already or was never there: nothing happens, not to this program either', async () => {
  const own = os.getPriority();
  const gone = spawn(process.execPath, ['-e', '']);
  await once(gone, 'exit');
  const never = spawn(path.join(os.tmpdir(), 'no-such-program'));
  await once(never, 'error');
  assert.equal(never.pid, undefined);
  for (const p of [gone, never]) assert.equal(belowNormal(p), p);
  assert.equal(os.getPriority(), own);
});
