// The real worker program, in a process of its own, and a server for it that does only what the test says. For the tests of a worker's side of
// its connection: worker-socket.test.ts and worker-reconnect.test.ts.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { HwDetectReport, HwDevice } from '@mediamax/shared';
import { WebSocketServer, type WebSocket } from 'ws';
import { FAKE, removeAll, sleep, type Line } from './film-fake.ts';
type WorkerTiming = (typeof import('../src/worker/main.ts'))['workerTiming'];
type RelayTiming = (typeof import('../src/worker/relay.ts'))['relayTiming'];
type GuestTiming = (typeof import('../src/worker/guest.ts'))['guestTiming'];
type SpeedTiming = (typeof import('../src/services/speedTest.ts'))['speedTiming'];
type SpeedWatch = (typeof import('../src/services/hwdetect.ts'))['speedWatch'];
type LineTiming = (typeof import('../src/services/workers/line.ts'))['lineTiming'];
type GuestState = import('../src/services/workers/protocol.ts').GuestState;

/** How long the server may be silent in the tests, and how long the worker waits before it connects again. */
export const SILENCE = 1500;
export const BACKOFF = 1000;

/** One connection of a worker, as its server sees it. */
export interface Link {
  at: number;
  ws: InstanceType<typeof WebSocket> | null;
  raw: Socket;
  /** The connection on which the converter there waits for its film: it is closed when that one is killed. */
  converter: Socket | null;
  closed: boolean;
  /** What the worker has said. */
  heard: { type: string; detecting?: boolean; runs?: string[]; startId?: string; cardTests?: boolean; guest?: GuestState; oneAddress?: boolean; port?: number; why?: string; running?: boolean; jobId?: string; data?: string; message?: string; code?: number | null; signal?: string | null; waitsFor?: string | null; again?: boolean }[];
}
/** What the server says to an upload. */
interface Refusal { status: number; error: string; message: string }

/**
 * What the process of a worker program runs, in the server's folder. The same for every test: what a test wants of it comes in
 * its environment, as JSON.
 */
const WORKER = `
  const o = JSON.parse(process.env.WORKER_TEST);
  // The test hears of each program that this one starts, and of its end: when this one is ended hard nobody else ends them.
  const { default: childProcess } = await import('node:child_process');
  const { spawn: starts } = childProcess;
  childProcess.spawn = (...what) => {
    const p = starts(...what);
    const say = (word) => process.connected && process.send(word, () => {});
    if (p.pid !== undefined) say({ begun: p.pid });
    p.on('exit', () => say({ over: p.pid }));
    return p;
  };
  (await import('node:module')).syncBuiltinESMExports();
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
  if (memory) {
    (await import('node:os')).default.freemem = () => memory;
    // (Nor does a limit count that this computer may have for the tests.)
    process.constrainedMemory = () => 0;
  }
  if (o.guest) Object.assign((await import('./src/worker/guest.ts')).guestTiming, o.guest);
  if (o.lineTest) Object.assign((await import('./src/services/workers/line.ts')).lineTiming, o.lineTest);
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

/**
 * The real worker program, in a process of its own, for the server at `base`. `data`: its folder; `wants`: what the test wants of it (WORKER). It doesn't measure how fast its computer is.
 *
 * `killAll` ends it hard, and then what it had at work. A converter can go on for half a minute without its worker, and for so long Windows keeps the folder that it works in.
 */
export function workerProgram(data: string, base: string, key: string, wants: object, env: Record<string, string> = {}) {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', WORKER], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, VIBE_WORKER_SERVER: base, VIBE_WORKER_KEY: key, MEDIAMAX_DATA: data, VIBE_CONVERSION_TEST: 'no-speed', WORKER_TEST: JSON.stringify(wants), ...env },
  });
  let said = '';
  p.stdout!.on('data', (d) => (said += d));
  p.stderr!.on('data', (d) => (said += d));
  /** What it has started and what isn't over yet, by its process id. */
  const atWork = new Set<number>();
  p.on('message', ({ begun, over }: { begun?: number; over?: number }) => {
    if (begun !== undefined) atWork.add(begun);
    if (over !== undefined) atWork.delete(over);
  });
  const ended = once(p, 'exit').then(() => Date.now());
  const killAll = async () => {
    // (When it has ended before, what it has left may be over by now, and its number somebody else's.)
    const wasThere = p.exitCode === null && p.signalCode === null;
    p.kill('SIGKILL');
    await ended;
    // (Its last words can come after its end. That they are all here shows when the line to it closes, unless a program that it has started holds that open.)
    if (p.connected) await Promise.race([once(p, 'disconnect'), sleep(1000)]);
    for (const pid of wasThere ? atWork : []) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch { /* it has just ended */ }
    }
  };
  return { p, said: () => said, ended, killAll };
}

/** By folder: what ends each program that was started there, and the server that it has. */
const startedIn = new Map<string, (() => Promise<void>)[]>();
/**
 * Ends this program at the end of the test, and takes its folder away once every program that was started there has ended. So a folder has one clean-up, however many
 * programs were in it, as after a restart: Windows removes no file that a program has open, and once a clean-up has failed the later ones don't run. A program that is
 * left then keeps the test's file from ending.
 */
function endsWithTest(folder: string, end: () => Promise<void>) {
  const others = startedIn.get(folder);
  if (others) return void others.push(end);
  const all = [end];
  startedIn.set(folder, all);
  after(async () => {
    startedIn.delete(folder);
    for (const end of all) await end();
    await removeAll(folder);
  });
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
 * its Full HD picture like this (speedPictures); `lineTest`: the times of a test of its line (lineTiming), `onLine`: how the server answers the
 * requests of one, and `onWord`: what the server does when the worker says something.
 */
export async function program(o: { handshake?: (n: number) => boolean | Promise<boolean>; onHello?: (link: Link, n: number) => void; ffmpeg?: string; fake?: Record<string, string>; platform?: string; timing?: Partial<WorkerTiming>; answer?: { ms: number; afterStartMs: number }; relay?: Partial<RelayTiming>; env?: Record<string, string>; name?: string; nameMs?: number; busy?: number[]; onUpload?: (n: number) => Refusal | Promise<void> | void; report?: object; cards?: HwDevice[]; cardsMs?: number; reportTo?: string; hangs?: string; tries?: Record<string, object>; priority?: number; data?: string; freeMemory?: number; guest?: Partial<GuestTiming>; from?: string; speeds?: { watch: Partial<SpeedWatch>; timing: Partial<SpeedTiming>; picture: string[] }; lineTest?: Partial<LineTiming>; onLine?: http.RequestListener; onWord?: (link: Link, m: Link['heard'][number]) => void }) {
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
    if (o.onLine && req.url!.endsWith('/workers/line')) return void o.onLine(req, res);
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
        o.onWord?.(link, link.heard.at(-1)!);
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://${o.name ?? '127.0.0.1'}:${(server.address() as AddressInfo).port}`;
  const data = o.data ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-silence-'));
  const fakeLog = path.join(data, 'fake.jsonl');
  const wants = { ...o, timing: { silenceMs: SILENCE, ...o.timing }, converter: FAKE, fake: o.fake && { FAKE_LOG: fakeLog, ...o.fake } };
  const { p, said, ended, killAll } = workerProgram(data, base, 'vw_a-key-for-this-test', wants, { ...(o.ffmpeg ? { MEDIAMAX_FFMPEG: o.ffmpeg } : {}), ...(o.speeds ? { VIBE_CONVERSION_TEST: '' } : {}), ...o.env });
  p.on('message', (m: (typeof started)[number]) => void ('args' in m && started.push(m)));
  endsWithTest(data, async () => {
    await killAll();
    for (const s of sockets) s.destroy();
    server.close();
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
    heldUp: (ms: number) => p.send({ heldUpMs: ms }), freeMemory: (bytes: number) => p.send({ freeMemory: bytes }), speedTest: (args: string[]) => p.send({ speedTest: args }), kill: () => p.kill('SIGKILL'), killAll,
    /** As the system does it. (Windows has no signals to send: there the program gets what Node makes of Ctrl+C and of a closed window.) */
    signal: (name: NodeJS.Signals) => (process.platform === 'win32' ? p.send({ signal: name }) : p.kill(name)),
    /** How many connections it has to the server, of whatever kind. */
    connections: () => [...sockets].filter((s) => !s.destroyed).length };
}
export type Program = Awaited<ReturnType<typeof program>>;
export const say = (link: Link, m: object) => link.ws!.send(JSON.stringify(m));
export const command = (w: Pick<Program, 'base'>, n: number, ...more: string[]) =>
  ['-hide_banner', '-nostdin', ...more, '-i', `${w.base}/api/v1/workers/media/T${n}`, '-f', 'hls', '-method', 'PUT', `${w.base}/api/v1/workers/out/T${n}/ff.m3u8`];
export const convert = (w: Pick<Program, 'base'>, link: Link, n: number, ...more: string[]) => say(link, { type: 'job.start', jobId: `job-${n}`, args: command(w, n, ...more) });
export const welcome = (link: Link) => {
  pings(link);
  say(link, { type: 'welcome', name: 'Shed' });
};
/** What the server has been told about hardware detection. */
export const detection = (link: Link) => link.heard.filter((m) => m.type === 'detecting').map((m) => m.running);
export const pings = (link: Link) => {
  const timer = setInterval(() => link.ws!.readyState === 1 && say(link, { type: 'ping' }), 200);
  // (When another clean-up of the test fails, the one below never runs: the test's file has to end all the same.)
  timer.unref();
  after(() => clearInterval(timer));
  return () => clearInterval(timer);
};
/** The network is gone: nothing gets through any more, not even the word that a connection is closed. */
export const unplug = (link: Link) => link.raw.pause();

/** What the worker has said about a job. */
export const about = (link: Link, n: number, type: string) => link.heard.filter((m) => m.type === type && m.jobId === `job-${n}`);
export const signal = (link: Link, n: number, name: string, more = {}) => say(link, { type: 'job.signal', jobId: `job-${n}`, signal: name, ...more });
/** It takes a second and a half until it says something and ends, not counting the time it is paused. */
export const FAILS = { FAKE_FIRST_MS: '1500', FAKE_FAIL_AT: '0', FAKE_MESSAGE: 'Error while opening encoder' };
export const WORKS = { FAKE_PART_MS: '200' };

export const usual = { timing: { silenceMs: 60_000 } };
/** The converter of this run leaves its parts at the server as well, and not only their list. */
export const partsOf = (w: Program, n: number) => ['-hls_segment_filename', `${w.base}/api/v1/workers/out/T${n}/seg%d.ts`];
/** A worker, let in, and its converter for the first run. */
export async function converting(o: Parameters<typeof program>[0]) {
  const w = await program({ ...usual, ...o });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  convert(w, link, 0, ...(o.fake ? partsOf(w, 0) : []));
  return { w, link };
}
export const ended = (w: Program) => w.log().filter((l) => l.event === 'end').length;

export const within = (p: Promise<number>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/* ------------------------- its last hardware test ------------------------ */

/** Two cards. (Where this computer has some, those are tried: no test here may go by whether they work.) */
export const CARDS: HwDevice[] = [0, 1].map((index) => ({
  kind: process.platform === 'win32' ? 'windows-gpu' : 'nvidia', path: null, name: `NVIDIA GeForce RTX 306${index}`, driver: null, vendor: 'nvidia', index, pci: `0000:0${index}:00.0`,
}));
/** A hardware report about two cards, tested with this driver. */
export const tested = (driverVersion: string) => {
  const passed = { works: true, error: null, fps: 100 };
  const method = (more: object) => ({ available: true, works: true, encode: { h264: passed, hevc: passed, av1: passed }, toneMapping: { path: null, tried: [] }, notes: [], ...more });
  return { ranAt: '2026-12-25T05:00:00.000Z', durationMs: 1, ffmpeg: {}, devices: CARDS.map((d) => ({ ...d, driverVersion })),
    methods: [...CARDS.map((d, i) => method({ id: `nvenc:${i}`, hwAccel: 'nvenc', gpuIndex: i, deviceKey: `${d.kind === 'windows-gpu' ? 'pnp' : 'pci'}:${d.pci}`, driverVersion })), method({ id: 'none:default', hwAccel: 'none', deviceKey: 'cpu' })] };
};
/** Its last hardware test is up to date, so none runs here. */
export const upToDate = () => {
  const report = tested('1');
  return { report, cards: report.devices };
};

/* ---------------------- a server that lets runs go on --------------------- */

/** Let a worker in as a server does that lets runs go on: `becomes` says what is to become of those that the hello has named. */
export const letIn = (link: Link, becomes: Record<number, 'keep' | 'pause' | 'end'> = {}) => {
  say(link, { type: 'welcome', name: 'Shed', partReports: true, runs: Object.entries(becomes).map(([n, what]) => ({ jobId: `job-${n}`, do: what })) });
  return pings(link);
};
/** The n-th connection, from 0, once the worker has said hello on it. */
export const hello = async (w: Program, n: number) => {
  await w.until(`hello on connection ${n}`, () => w.links[n]?.heard.length > 0, 15_000);
  return w.links[n];
};
export const named = (link: Link) => link.heard[0].runs;
/** The numbers of the parts that the server has got of a run. */
export const partsAt = (w: Program, n: number) => w.uploads.flatMap((u) => {
  const [, run, part] = /^T(\d+)\/seg(\d+)\./.exec(u) ?? [];
  return Number(run) === n ? Number(part) : [];
});
export const goesOn = async (w: Program, n = 0) => {
  const had = partsAt(w, n).length;
  await w.until(`two more parts of run ${n}`, () => partsAt(w, n).length >= had + 2, 10_000);
};
export const standsStill = async (w: Program) => {
  let [had, since] = [-1, 0];
  await w.until('nothing new for a while', () => {
    if (w.uploads.length !== had) [had, since] = [w.uploads.length, Date.now()];
    return Date.now() - since > 700;
  }, 10_000);
};
export const there = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** The converter of a run, once it is there. */
export const converter = async (w: Program, n = 0) => {
  const start = () => w.log().find((l) => l.event === 'start' && l.args!.at(-1)!.includes(`/T${n}/`));
  await w.until(`the converter of run ${n}`, () => !!start());
  return start()!.pid;
};
/** What the worker has said about how a run ended. */
export const ends = (link: Link) => link.heard.filter((m) => m.type === 'job.exit' || m.type === 'job.error');
/** (They outlive a worker that is killed, and write into the folder that is removed after the test.) */
export const endAll = async (w: Program, link: Link, ...runs: number[]) => {
  for (const n of runs) signal(link, n, 'SIGKILL');
  await w.until('their ends', () => runs.every((n) => about(link, n, 'job.exit').length > 0));
};
