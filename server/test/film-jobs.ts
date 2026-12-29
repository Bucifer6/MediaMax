// Film jobs without a session, for the tests of what goes wrong with a conversion (film-job-failures, film-disk-full):
// with the fake converter (film-fake.ts) or with a worker whose runs the test plays. Everything is as before after a test.
import { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../src/app.ts';
import { config } from '../src/config.ts';
import { db } from '../src/db.ts';
import { forgetCards } from '../src/services/cardsAside.ts';
import { forgetFigures } from '../src/services/deviceSpeed.ts';
import { FilmInHand } from '../src/services/filmInHand.ts';
import { partLimits } from '../src/services/filmRuns.ts';
import { jobLoad, softwareTarget, SOFTWARE_ENTRY } from '../src/services/gpuSelect.ts';
import type { FilmFor } from '../src/services/room.ts';
import { TranscodeJob, filmTiming, type TranscodeOptions } from '../src/services/transcoder.ts';
import { LAST_WORDS } from '../src/services/workers/protocol.ts';
import * as reg from '../src/services/workers/registry.ts';
import { freeSpace } from '../src/util/freeSpace.ts';
import { recentLogLines } from '../src/util/log.ts';
import { nowIso } from '../src/util/misc.ts';
import { REMOVE, sleep, until } from './film-fake.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-jobs-'));
after(() => fs.rmSync(tmp, REMOVE));

const usual = { ...filmTiming };
const realBytes = freeSpace.bytes;
/** What the test undoes at its end, the latest first. */
export const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
  Object.assign(filmTiming, usual);
  freeSpace.bytes = realBytes;
  // (Every film here is the same one, and so are its card and what it has shown of a device's speed.)
  forgetCards('');
  forgetFigures('');
});
/** For tests of what happens in the end, not of when: a second is over in a fifth of one. */
export const hurry = () => {
  filmTiming.now = () => performance.now() * 5;
};
/**
 * So much time goes by at once, by the films' clock: every film is looked at each half second of it, as it is while the server
 * runs. (What a converter does in that time takes as long as ever.)
 */
export function pass(ms: number) {
  const { now } = filmTiming;
  let ahead = 0;
  filmTiming.now = () => now() + ahead;
  while (ahead < ms) {
    ahead = Math.min(ms, ahead + 500);
    (TranscodeJob as unknown as { stepFilms(): void }).stepFilms();
  }
}
/** Stuck after this many ms, and after `first` with the first part. */
export const stuckAfter = (ms: number, first = ms) => {
  filmTiming.limits = (s) => ({ ...partLimits(s), stuckFloorMs: ms, firstPartMs: first });
};

export const FILM: TranscodeOptions = {
  input: path.resolve('/films/film.mkv'), startSec: 0, durationSec: 7200, mode: 'transcode', audioIndex: null, audioCopy: false, videoCopy: false,
  bitrate: 4000, maxHeight: 720, sourceHeight: 1080, sourceCodec: 'h264', hdr: false, hasVideo: true, segmentSeconds: 4,
};
export const FMP4: Partial<TranscodeOptions> = {
  audioCopy: true,
  audioPlan: { delivery: 'copy', codec: 'copy', channels: null, bitrateKbps: null, filters: [], bsf: null, reason: null, objects: null, applied: [], source: '', output: '', codecString: null, sourceCodec: 'eac3', copyOk: true } as unknown as TranscodeOptions['audioPlan'],
};
export type Job = TranscodeJob;
let jobs = 0;
export function filmJob(o: Partial<TranscodeOptions> = {}): Job {
  const job = new TranscodeJob(`film-${process.pid}-${++jobs}`, { ...FILM, ...o });
  cleanup.push(() => job.stop());
  return job;
}
let files = 0;
/** A source that is there, for what is remembered about it (it is never read). */
export function sourceFile(): string {
  const file = path.join(tmp, `film-${++files}.mkv`);
  fs.writeFileSync(file, 'a film');
  return file;
}
const library = `films-${process.pid}`;
/** The folder a film lies in is one the server serves from, as a library's is. */
export function inLibrary(file: string): string {
  if (!db.get('SELECT id FROM libraries WHERE id = ?', library)) db.insert('libraries', { id: library, name: 'Films', type: 'movies', paths: JSON.stringify([path.dirname(file)]), created_at: nowIso() });
  return file;
}
/** A film that can be read: small pictures and a tone, with a keyframe every second. */
export function realFilm(seconds: number, name = 'film.mkv'): string {
  const file = path.join(tmp, `real-${++files}-${name}`);
  const r = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', ...(name.endsWith('.mp4') ? ['-movflags', '+faststart'] : []), file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return file;
}
/** The first part of a film, as an unfinished download leaves it: its header still gives the whole length. */
export function cutOff(film: string, share: number): string {
  const file = path.join(tmp, `cut-${++files}${path.extname(film)}`);
  const all = fs.readFileSync(film);
  fs.writeFileSync(file, all.subarray(0, Math.round(all.length * share)));
  return file;
}
/**
 * What a write answers when a quota is used up: Node has no name for it, only the system's number, and on Windows not even
 * that.
 */
const EDQUOT = os.constants.errno.EDQUOT as number | undefined;
export const QUOTA_USED_UP: { code: string; errno?: number } = EDQUOT ? { code: `Unknown system error ${-EDQUOT}`, errno: -EDQUOT } : { code: 'EDQUOT' };
/** A graphics card this machine doesn't need to have: the fake converter takes any command. */
export const CARD = { ...softwareTarget(), entryId: 'card', label: 'Card', hw: 'nvenc' as const, physicalKey: 'local:card', softwareDecode: false };
/** Put a job on it, with this server's processor as the last resort. */
export function onCard(job: Job) {
  Object.assign(job, { chain: [CARD, softwareTarget()], hw: 'nvenc' });
}
/** Ask for a part as a player does, again after each "not ready yet"; answers how long it took. */
export async function ask(job: Job, n: number, ms = 15_000): Promise<number> {
  const t = Date.now();
  for (;;) {
    try {
      const file = await job.waitForSegment(n);
      assert.ok(fs.statSync(file).size > 0, `part ${n} has something in it`);
      return Date.now() - t;
    } catch (e) {
      if ((e as { code?: string }).code !== 'not_ready' || Date.now() - t > ms) throw e;
    }
  }
}
export const play = async (job: Job, from: number, to: number) => {
  for (let n = from; n <= to; n++) await ask(job, n);
};
export const refused = (job: Job, n: number, statusCode: number, code: string) => assert.rejects(job.waitForSegment(n), { statusCode, code }, `part ${n}`);
export const body = (job: Job, n: number) => fs.readFileSync(job.segmentPath(n), 'utf8').trim();
export const from = (fake: { runs: { from: number }[] }) => fake.runs.map((r) => r.from);
/** What a job counts as: at work, and on the processor of this server. */
export const counted = (job: { busy: boolean }) => [job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)];
/** The log's lines about one job. */
export const said = (job: Job, what: RegExp) => recentLogLines(5000).filter((l) => l.includes(job.id) && what.test(l));

/* ------------------------------ what a player has in hand ------------------------------ */

let viewers = 0;
/** Whose film it is. Nothing has gone out to this player yet, and it has told nothing. */
export const player = (o: Partial<FilmFor> = {}): FilmFor => ({ viewer: `player-${++viewers}`, handCounts: true, midFilm: false, hand: new FilmInHand(4000, filmTiming.now()), ...o });
/** The player loads these parts. */
export async function take(job: Job, { hand }: FilmFor, first: number, last = first) {
  for (let n = first; n <= last; n++) {
    hand.asked(n * 4000);
    await ask(job, n);
    hand.sent(n * 4000, (n + 1) * 4000);
  }
}
/** The viewer has paused, with so many seconds left of what the player has: that ends before part `next`. */
export const left = ({ hand }: FilmFor, next: number, seconds: number) => hand.position((next * 4 - seconds) * 1000, false, 1, filmTiming.now());
/** The viewer skips to this part. */
export const skip = ({ hand }: FilmFor, n: number) => hand.started(filmTiming.now(), n * 4000);
/** A request that stays open, until its player closes it (`signal`); `answer`: the part it got, or how it was refused. */
export function open(job: Job, n: number, signal?: AbortSignal) {
  const request = { answer: null as string | null };
  job.waitForSegment(n, undefined, signal).then((file) => (request.answer = fs.readFileSync(file, 'utf8').trim()), (e) => (request.answer = `${e.statusCode} ${e.code}`));
  return request;
}
export const answered = async (request: { answer: string | null }) => {
  await until('an answer', () => request.answer !== null);
  return request.answer;
};
/** An open request looks for its part every 200 ms at least. */
export const stillWaits = async (request: { answer: string | null }, why?: string) => {
  await sleep(300);
  assert.equal(request.answer, null, why);
};
/** From now on the films' clock moves with pass() only, and in whole ms: with fractions 30 half seconds can be a little under 15 s. */
export const still = () => {
  const at = Math.ceil(filmTiming.now());
  filmTiming.now = () => at;
};
export const START_AGAIN = '410 start_again';

/* --------------------------------- workers -------------------------------- */

/** The server on a port that a file's workers are connected to. */
let app: Awaited<ReturnType<typeof buildApp>> | null = null;
after(() => app?.close());
/**
 * A worker connected to a server, whose runs a test plays. `hello.runs`: it keeps its runs while its line is gone, and this is
 * what it still has of them. Without: an older worker.
 */
export async function workerJob(name: string, o: Partial<TranscodeOptions> = {}, hello: { runs?: string[] } = {}) {
  if (!app) {
    app = await buildApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    // (When a single test of a file is run, it can begin after that hook: nothing would close the server then.)
    app.server.unref();
  }
  const { port } = app.server.address() as AddressInfo;
  const { worker } = reg.createWorker(name);
  /** Everything that the server has said to it, on all its lines. */
  const sent: any[] = [];
  /** How the server has closed its connection each time: true is cut, undefined asked to close. */
  const closes: (boolean | undefined)[] = [];
  let send: (m: any) => void;
  const connect = (runs?: string[]) => {
    // (The server tells its lines apart by this function. On one that has been replaced nothing arrives any more.)
    const line = (m: any) => void (send === line && sent.push(m));
    send = line;
    reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: `http://127.0.0.1:${port}`, ...(runs ? { runs } : {}) }, send, (now) => void closes.push(now));
  };
  connect(hello.runs);
  /** Its line is gone. */
  const leaves = () => reg.detach(worker.id, send);
  cleanup.push(() => {
    leaves();
    reg.deleteWorker(worker.id);
  });
  const job = filmJob(o);
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: name, label: name, workerId: worker.id, physicalKey: `worker:${name}` }] });
  const starts = () => sent.filter((m) => m.type === 'job.start');
  /** It has a new line, whether the old one is closed or not. `runs`: those that it still has (the latest one; an older worker doesn't say). */
  const returns = (runs = hello.runs && starts().slice(-1).map((m) => m.jobId as string)) => connect(runs);
  const goodbye = () => reg.onWorkerMessage(worker.id, { type: 'goodbye' });
  /** The first word on each of its lines. */
  const welcomes = () => sent.filter((m) => m.type === 'welcome');
  /** An upload of a run (counted from 1; the latest one), in pieces: one of its parts, its list or its init segment. */
  const upload = (what: number | 'list' | 'init', run = starts().length) => {
    const { args } = starts()[run - 1];
    const list: string = args.at(-1);
    const url = what === 'list' ? list : what === 'init' ? list.replace('ff.m3u8', 'init.mp4') : args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(what));
    const req = http.request(url, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' } });
    req.on('error', () => {});
    return req;
  };
  /** What the server says to an upload. */
  const answer = (req: http.ClientRequest) => new Promise<number>((resolve, reject) => {
    req.on('response', (res) => resolve(res.resume().statusCode!)).on('error', reject);
  });
  /** The whole of one; answers what the server said to it. */
  const put = (what: number | 'list' | 'init', body: string, run?: number) => {
    const req = upload(what, run);
    const said = answer(req);
    req.end(body);
    return said;
  };
  const say = (data: string) => reg.onWorkerMessage(worker.id, { type: 'job.stderr', jobId: starts().at(-1).jobId, data });
  /** What it repeats of the latest run when it is back (worker/main.ts): the converter's last words, and what the run waits for now, if it can tell. */
  const saysAgain = (words: string, waitsFor?: 'network' | 'converter') => {
    const { jobId } = starts().at(-1);
    if (words) reg.onWorkerMessage(worker.id, { type: 'job.stderr', jobId, data: words.padStart(LAST_WORDS, '\n'), again: true });
    if (waitsFor) reg.onWorkerMessage(worker.id, { type: 'job.alive', jobId, waitsFor, again: true });
  };
  /** The latest run is over, and went well (0). */
  const exit = (code = 0) => reg.onWorkerMessage(worker.id, { type: 'job.exit', jobId: starts().at(-1).jobId, code, signal: null });
  /** What the converter there reads of its film, from a byte on: the answer's status, or 'cut off'. */
  const read = (from = 0) => new Promise<number | 'cut off'>((resolve, reject) => {
    const { args } = starts().at(-1);
    http.get(args[args.indexOf('-i') + 1], { headers: { range: `bytes=${from}-` } }, (res) => {
      res.on('error', () => resolve('cut off')).on('end', () => resolve(res.statusCode!)).resume();
    }).on('error', reject);
  });
  const signals = () => sent.filter((m) => m.type === 'job.signal').map((m) => m.signal as string);
  /** What each of them says about whether the run has shown that it is at work. */
  const atWork = () => sent.filter((m) => m.type === 'job.signal').map((m) => m.atWork as boolean);
  const killed = () => signals().filter((s) => s === 'SIGKILL').length;
  return { job, worker, sent, closes, leaves, returns, goodbye, welcomes, starts, upload, answer, put, read, say, saysAgain, exit, signals, atWork, killed, first: () => starts().map((m) => Number(m.args[m.args.indexOf('-start_number') + 1])) };
}
/** The converter's own list of a run's parts, with their lengths. */
export const listOf = (parts: Record<number, number>) => `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${Object.keys(parts)[0]}\n${Object.entries(parts).map(([n, s]) => `#EXTINF:${s.toFixed(6)},\nseg${n}.ts\n`).join('')}`;
