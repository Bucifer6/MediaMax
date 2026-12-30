// For the tests of how fast the line to each computer that helps is (worker-line, worker-line-films): this server, lines to it of a known speed, and
// computers of which a test only says what they say. Everything is as before when the test is over.
import { after } from 'node:test';
import fs from 'node:fs';
import net, { type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.ts';
import { db } from '../src/db.ts';
import { getKv, setKv } from '../src/services/settings.ts';
import { lineTiming, networkCards } from '../src/services/workers/line.ts';
import type { GuestState, ServerToWorker, WorkerToServer } from '../src/services/workers/protocol.ts';
import * as reg from '../src/services/workers/registry.ts';
import { recentLogLines } from '../src/util/log.ts';
import { REMOVE } from './film-fake.ts';
import { cleanup, inLibrary, sourceFile } from './film-jobs.ts';

export const LINE = '/api/v1/workers/line';
const app = await buildApp();
/** The requests of network tests, as this server sees them: where they come from, and for how long they are open (null: they still are). */
export const requests: { method: string; from: string | undefined; ms: number | null }[] = [];
app.server.on('request', (req, res) => {
  if (req.url !== LINE) return;
  const [begun, request] = [performance.now(), { method: req.method!, from: req.socket.remoteAddress, ms: null as number | null }];
  requests.push(request);
  res.once('close', () => (request.ms = performance.now() - begun));
});
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
export const server = `http://127.0.0.1:${port}`;
after(() => app.close());

/** Other times until the end of the test. */
export function times(these: Partial<typeof lineTiming>) {
  const usual = { ...lineTiming };
  cleanup.push(() => void Object.assign(lineTiming, usual));
  Object.assign(lineTiming, these);
}
/** A network card says nothing here, unless a test makes one up. */
networkCards.speed = async () => null;

export const near = (figure: number | null | undefined, mbps: number, by = 0.15) => typeof figure === 'number' && Math.abs(figure - mbps) <= by * mbps;
/** What is stored about the line of a computer. */
export const stored = (id: string) => getKv<{ id: string; line?: { down: number | null; up: number | null; at: string | null; seen?: number } }[]>('transcodeWorkers', []).find((r) => r.id === id)!.line;

/** The disk is full from now on, so nothing about a computer can be stored. Answers how to make room again (it is there after the test in any case), and how often the log has said so of this one. */
export function fullDisk({ name }: { name: string }) {
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'transcodeWorkers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  const thereIsRoom = () => db.exec('DROP TRIGGER IF EXISTS disk_full');
  cleanup.push(thereIsRoom);
  const said = () => recentLogLines(1000).filter((l) => /\[WARN\] workers: .*database or disk is full/.test(l) && l.includes(name)).length;
  return { thereIsRoom, said };
}

/* ---------------------------------- lines of a known speed ---------------------------------- */

/**
 * A line to this server that lets so many Mbit/s through, each way, for all its connections together. That can be changed; `url`: the server by this line;
 * `testedAt`: when it last carried something of a network test, which can be long after both ends have done with that.
 */
export async function lineOf(mbps: number) {
  const TICK = 10;
  const line = { url: '', mbps, testedAt: 0 };
  const bytesPerMs = () => (line.mbps * 1e6) / 8 / 1000;
  interface Pipe { from: Socket; to: Socket; pieces: Buffer[]; held: number; ended: boolean }
  /**
   * `owed`: what it would have let through while this program was held up, for a line goes on meanwhile. That comes afterwards, as fast as it can, unless
   * nothing has waited for it for some ticks (`idle`).
   */
  interface Way { pipes: Set<Pipe>; owed: number; idle: number }
  /** So much of each connection waits before it. */
  const most = ({ owed }: Way) => Math.max(64 * 1024, 5 * TICK * bytesPerMs()) + owed;
  /** The connections of network tests, by their end at the worker. */
  const tests = new Set<Socket>();
  const ways: [Way, Way] = [{ pipes: new Set(), owed: 0, idle: 0 }, { pipes: new Set(), owed: 0, idle: 0 }];
  const pipe = (way: Way, from: Socket, to: Socket) => {
    const p: Pipe = { from, to, pieces: [], held: 0, ended: false };
    way.pipes.add(p);
    from.on('data', (d) => {
      p.pieces.push(d);
      p.held += d.length;
      if (p.held > most(way)) from.pause();
    }).on('end', () => (p.ended = true)).on('error', () => {}).on('close', () => {
      way.pipes.delete(p);
      to.destroy();
    });
  };
  /** Hands on what the line lets through now, a small piece of each connection in turn. Answers what is left of that when nothing waits any more. */
  const carry = (way: Way, bytes: number): number => {
    let left = bytes;
    while (left > 0) {
      const waiting = [...way.pipes].filter((p) => p.pieces.length);
      if (!waiting.length) return left;
      for (const p of waiting) {
        const piece = p.pieces[0].subarray(0, Math.min(1500, Math.ceil(left)));
        if (!piece.length) return 0;
        p.pieces[0] = p.pieces[0].subarray(piece.length);
        if (!p.pieces[0].length) p.pieces.shift();
        p.held -= piece.length;
        left -= piece.length;
        p.to.write(piece);
        if (tests.has(p.from) || tests.has(p.to)) line.testedAt = performance.now();
        if (p.held <= most(way)) p.from.resume();
      }
    }
    return 0;
  };
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const ms = now - last;
    last = now;
    for (const way of ways) {
      way.owed += bytesPerMs() * Math.max(0, ms - 5 * TICK);
      const all = bytesPerMs() * Math.min(ms, 5 * TICK) + way.owed;
      const left = carry(way, all);
      way.idle = left < all ? 0 : way.idle + 1;
      way.owed = way.idle > 5 ? 0 : Math.min(way.owed, left);
      for (const p of way.pipes) if (p.ended && !p.pieces.length) p.to.end();
    }
  }, TICK);
  const between = net.createServer((near) => {
    const far = net.connect(port, '127.0.0.1');
    near.once('data', (head) => void (head.includes(` ${LINE} `) && tests.add(near)));
    pipe(ways[0], near, far);
    pipe(ways[1], far, near);
  });
  await new Promise<void>((resolve) => between.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    clearInterval(timer);
    for (const { from } of ways.flatMap(({ pipes }) => [...pipes])) from.destroy();
    between.close();
  });
  line.url = `http://127.0.0.1:${(between.address() as AddressInfo).port}`;
  return line;
}

/* ---------------------------------- computers ---------------------------------- */

let computers = 0;
/** A film's run at this computer. Its converter is the test's affair. */
export function filmAt(id: string, input = inLibrary(sourceFile())) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  cleanup.push(() => fs.rmSync(outDir, REMOVE));
  const job = `film-${process.pid}-${++computers}`;
  const run = reg.startRemoteJob(id, job, ['-hide_banner', '-nostdin', '-i', input, '-f', 'hls', '-hls_segment_filename', path.join(outDir, 'seg%d.ts'), path.join(outDir, 'ff.m3u8')], {
    input, outDir, film: { complete: () => true, has: () => false, tooLate: () => null, nameFor: (file) => file, arrived: () => {} },
  });
  cleanup.push(() => reg.releaseRuns(job));
  return run;
}

/** A computer that is there and only says what the test says. `hello`: what its worker says besides the usual; `here`: this server's address on its line. */
export function computer({ reaches = server, here, ...hello }: { reaches?: string; here?: string; oneAddress?: undefined } = {}) {
  const { worker: { id, name } } = reg.createWorker(`Shed PC ${++computers}`);
  cleanup.push(() => reg.deleteWorker(id));
  const heard: ServerToWorker[] = [];
  let send: Parameters<typeof reg.attach>[2];
  /** Its line is new. `runs`: those that it still has. */
  const comes = (runs: string[] = []) => {
    send = (m) => void heard.push(m);
    reg.attach(id, { type: 'hello', version: 't', host: 'pc', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: reaches, runs, oneAddress: true, ...hello }, send, () => {}, '127.0.0.1', here);
  };
  comes();
  const says = (m: WorkerToServer) => reg.onWorkerMessage(id, m, send);
  return {
    id, name, comes, says,
    /** Its line was tested so long ago, with this figure for both ways, and is new now. `seen`: what films have shown since. */
    wasTested: (mbps: number, ago = 0, seen?: number) => {
      const line = { down: mbps, up: mbps, at: new Date(Date.now() - ago).toISOString(), ...(seen ? { seen } : {}) };
      setKv('transcodeWorkers', getKv<{ id: string }[]>('transcodeWorkers', []).map((r) => (r.id === id ? { ...r, line } : r)));
      comes();
    },
    leaves: () => reg.detach(id, send),
    /** What it says about itself now. */
    isNow: (guest: Partial<GuestState>) => says({ type: 'guest', guest: { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: null, ...guest } }),
    welcomes: () => heard.filter((m) => m.type === 'welcome').length,
    /** How often it was asked to test its line, */
    asked: () => heard.filter((m) => m.type === 'line.test').length,
    /** and to measure a device. */
    toMeasure: () => heard.filter((m) => m.type === 'speeds.test').length,
    answers: (down: number | null, up = down) => says({ type: 'line.tested', down, up }),
    /** The address of a film (null: of its parts) at this server, as its run was told. */
    address: ({ jobId }: { jobId: string }, part: number | null = null) => {
      const { args } = heard.find((m) => m.type === 'job.start' && m.jobId === jobId) as Extract<ServerToWorker, { type: 'job.start' }>;
      return part === null ? args[args.indexOf('-i') + 1] : args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(part));
    },
  };
}
export type Computer = ReturnType<typeof computer>;
