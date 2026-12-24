// Remote worker sockets: a connection that never says hello with a valid key is dropped after the hello deadline,
// whatever else it sends; a paired worker that answers pings stays. On the other side, the worker program gives up a
// server that goes silent.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { createWorker } = await import('../src/services/workers/registry.ts');
const { ffmpegAvailable } = await import('../src/services/transcoder.ts');
const { WebSocket, WebSocketServer } = await import('ws');
type WorkerTiming = (typeof import('../src/worker/main.ts'))['workerTiming'];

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

test('a paired worker that answers pings stays connected past the deadline', async () => {
  const { key } = createWorker('Socket test');
  const { ws, closed } = await open();
  const got: string[] = [];
  ws.on('message', (m: Buffer) => {
    const msg = JSON.parse(String(m));
    got.push(msg.type);
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
  });
  ws.send(JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }));
  assert.equal(await within(closed, 1500), null, 'dropped');
  assert.ok(got.includes('welcome'));
  ws.close();
});

/* ---------------------------- a silent server ---------------------------- */

const noFfmpeg = !ffmpegAvailable() && 'ffmpeg not installed';
const main = new URL('../src/worker/main.ts', import.meta.url).href;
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
  heard: { type: string; detecting?: boolean; running?: boolean }[];
}

/**
 * The real worker program (in a process of its own), and a server for it that does only what the test says. `ffmpeg`: its
 * converter, if not the usual one; `timing`: its limits (workerTiming).
 */
async function program(o: { handshake?: (n: number) => boolean; onHello?: (link: Link, n: number) => void; ffmpeg?: string; timing?: Partial<WorkerTiming> }) {
  const links: Link[] = [];
  /** The hardware reports it has sent: each is answered when the test does so. */
  const reports: (() => void)[] = [];
  const server = http.createServer((req, res) => {
    if (req.url!.endsWith('/workers/report')) return void req.resume().on('end', () => reports.push(() => res.end('{}')));
    // The converter asks for its film and gets no answer, so it works for as long as it is left alone.
    const n = Number(req.url!.match(/media\/T(\d+)$/)?.[1]);
    if (links[n]) links[n].converter = req.socket;
  });
  const sockets = new Set<Socket>();
  server.on('connection', (s: Socket) => void sockets.add(s));
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, raw: Socket, head) => {
    const link: Link = { at: Date.now(), ws: null, raw, converter: null, closed: false, heard: [] };
    const n = links.push(link) - 1;
    raw.on('error', () => {}).on('close', () => (link.closed = true));
    if (o.handshake && !o.handshake(n)) return;
    wss.handleUpgrade(req, raw, head, (ws) => {
      link.ws = ws;
      ws.on('error', () => {}).on('message', (m: Buffer) => {
        link.heard.push(JSON.parse(String(m)));
        if (link.heard.at(-1)!.type === 'hello') o.onHello?.(link, n);
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-silence-'));
  // It also takes a word from here: its clock is put forward, as after a sleep, or back.
  const code = `const real = Date.now; let ahead = 0; Date.now = () => real() + ahead; process.on('message', (ms) => { ahead += ms; });
    const { runWorker, workerTiming } = await import(${JSON.stringify(main)}); Object.assign(workerTiming, ${JSON.stringify({ silenceMs: SILENCE, ...o.timing })}); await runWorker(); process.channel.unref();`;
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', code], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, VIBE_WORKER_SERVER: base, VIBE_WORKER_KEY: 'vw_a-key-for-this-test', MEDIAMAX_DATA: data, ...(o.ffmpeg ? { MEDIAMAX_FFMPEG: o.ffmpeg } : {}) },
  });
  let said = '';
  p.stdout!.on('data', (d) => (said += d));
  p.stderr!.on('data', (d) => (said += d));
  const ended = once(p, 'exit').then(() => Date.now());
  after(async () => {
    p.kill('SIGKILL');
    await ended;
    for (const s of sockets) s.destroy();
    server.close();
    fs.rmSync(data, { recursive: true, force: true });
  });
  const until = async (what: string, ok: () => boolean, ms = 5000) => {
    for (const t = Date.now(); !ok(); await sleep(10)) if (Date.now() - t > ms) assert.fail(`Waited ${ms} ms: ${what}\n${said}`);
  };
  await until('the worker to connect', () => links.length > 0, 30_000);
  return { links, reports, until, stop: () => p.kill('SIGTERM'), ended, sleep: (ms: number) => p.send(ms), said: () => said, base };
}
type Program = Awaited<ReturnType<typeof program>>;
const say = (link: Link, m: object) => link.ws!.send(JSON.stringify(m));
const convert = (w: Pick<Program, 'base'>, link: Link, n: number) => say(link, { type: 'job.start', jobId: `job-${n}`,
  args: ['-hide_banner', '-i', `${w.base}/api/v1/workers/media/T${n}`, '-f', 'hls', '-method', 'PUT', `${w.base}/api/v1/workers/out/T${n}/ff.m3u8`] });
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

test('a connection that never gets through its handshake is given up as well', async () => {
  const w = await program({ handshake: (n) => n > 0 });
  await w.until('the second connection', () => w.links.length === 2);
  const after0 = w.links[1].at - w.links[0].at;
  assert.ok(after0 > SILENCE && after0 < SILENCE + BACKOFF + 1200, `after ${after0} ms`);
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
  // (Without a converter the tests are over at once.)
  const w = await program({ ffmpeg: path.join(os.tmpdir(), 'no-such-converter'), onHello: welcome });
  await w.until('the report', () => w.reports.length === 1);
  say(w.links[0], { type: 'detect' });
  await w.until('the second report', () => w.reports.length === 2);
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  assert.equal(w.links[1].heard[0].detecting, false, 'the tests are over');
  await w.until('the report once more', () => w.reports.length === 3);
  const t = Date.now();
  w.stop();
  const at = await within(w.ended, 5000);
  assert.ok(at && at - t < 3000, at ? `after ${at - t} ms` : 'it still runs');
});

test('the server hears that hardware detection is over when it has the report, or when that has been given up', { skip: noFfmpeg }, async () => {
  const w = await program({ timing: { silenceMs: 30_000, reportMs: 1500 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the report', () => w.reports.length === 1, 30_000);
  assert.deepEqual(detection(link), [true], 'the server doesn\'t have it yet');
  // The server takes a report for the end of a detection. By then the admin has asked for another one.
  say(link, { type: 'detect' });
  await w.until('the next tests', () => detection(link).length === 2);
  w.reports[0]();
  await w.until('a word about them', () => detection(link).length === 3);
  assert.deepEqual([detection(link), w.reports.length], [[true, true, true], 1], 'they are still running');
  await w.until('their report', () => w.reports.length === 2, 30_000);
  const t = Date.now();
  await w.until('it to be given up', () => detection(link).length === 4);
  assert.ok(Date.now() - t > 1000, `after ${Date.now() - t} ms`);
  assert.equal(detection(link)[3], false);
  assert.match(w.said(), /Could not send the hardware report/);
});
