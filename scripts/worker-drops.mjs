#!/usr/bin/env node
/**
 * Breaks the line between a real server and a real worker while two films are converted there, and looks at what the players
 * got. One line of JSON per case goes to the output, what happens meanwhile to the error output. The exit code is 1 when a
 * case fails: `why` says what was wrong. See USAGE for the cases.
 *
 * It starts servers and workers of its own (a built checkout, or an unpacked release: --root) and makes its own film.
 * Everything between a worker and its server goes through a go-between in this program, which can close the line or let it
 * fall silent. Two players watch the film at once: `movable` can't play its AC-3 sound and gets `.ts` parts, each of which
 * can come from another machine; `fixed` can, and gets `.m4s` parts. Those all need one header, as on phones and TVs, or each
 * brings its own, as in the web app (<player>). Every film is decoded at the end: a film with the wrong header has all its
 * parts, and hardly a picture in them can be shown.
 *
 * In a case's line, `line` says how many connections the break found open and how many bytes got through it, and `askedAgain`
 * which requests got nothing within 10 s. `headers` counts how often the parts of a film go on with another header, the first one
 * included. `pictures` is what the decoder gives, `packets` what it was given.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cleanEnv, findProgram, halt, pids, Program, round, running, runScript, say, stat, until, VibeServer, wait } from './lib/programs.mjs';
import { sleep } from './screenshots/lib/server.mjs';

const USAGE = `node scripts/worker-drops.mjs <short|long|<how>:<seconds>[:<film>[:<player>]]> [options]

Cases
  short       the line breaks for 2 s and for 30 s (takes about 6 minutes)
  long        it breaks for 5 minutes (takes about 12 minutes)
  <how>       closed         both sides are closed, and new connections are refused
              silent         nothing is closed, and nothing passes
              closed-worker  only the worker's side is closed: the server isn't told
  <seconds>   how long: up to 30, or 60 and more
  <film>      little         the line breaks with about 18 s of film ready instead of 60 s (from 30 s on)
              other          the server's own conversion makes another header than the worker's
              little-other   both
  <player>    per-part       asks for a header with each part, as Chrome and Edge do; without this there is one for the whole film
              auto           the same, and in Auto, with two qualities: how the web app plays (after no <film>: closed:30::auto)

Options
  --root <folder>     the checkout (built) or unpacked release to try (default: this checkout)
  --ffmpeg <folder>   where its ffmpeg and ffprobe are (default: beside a release, build/ffmpeg, else the installed ones)
  --work <folder>     keep the logs and films in a new folder in here (default: a temporary folder, removed at the end)
  --at-once <number>  how many cases run side by side (default: 4; fewer when films aren't ready in time)`;

const HOWS = ['closed', 'silent', 'closed-worker'];
const FILMS = ['little', 'other', 'little-other'];
const PLAYS = ['per-part', 'auto'];
/** Those with `other` give the computer the most to do, so they aren't next to each other. */
const SETS = {
  // With 60 s ready no player asks for a missing part while the line is broken for 30 s, but with little ready it does. Only
  // then the server has to tell a line that is silent from a converter that is stuck. Half of those with `other` play as Chrome
  // and Edge do, the other half as phones and TVs do.
  short: [
    'closed:30', 'closed:30:other', 'silent:30', 'silent:30:other:per-part', 'closed-worker:30', 'closed-worker:30:other',
    'closed:30:little', 'closed:30:little-other:auto', 'silent:30:little', 'silent:30:little-other',
    'closed:2', 'closed:2:other:per-part', 'silent:2', 'silent:2:other', 'closed-worker:2', 'closed-worker:2:other:per-part',
  ],
  long: ['closed:300', 'closed:300:other', 'silent:300', 'silent:300:other', 'closed-worker:300', 'closed-worker:300:other'],
};
/**
 * So many cases run side by side, each with its own server and worker, unless --at-once says otherwise. Each has 60 s until enough
 * film is ready: with 4 processor threads the last line broke after 29 s of playing. (With a film of 360 lines, which takes less
 * to convert: 20 s there and on GitHub's computers, 58 s with 3 threads.)
 */
const SIDE_BY_SIDE = 4;

/** The film: 15 minutes with a constant rate, so that the go-between's limit means the same everywhere in it. */
const FILM_MINUTES = 15;
const FILM_BITS = 2_000_000 + 448_000;
/** What passes the go-between from the server, for each connection: four times the film's rate. */
const PASSES_BYTES = (FILM_BITS / 8) * 4;
/** With little ready, until the line breaks: so slow that after 20 s of playing there is as much ready as `LITTLE_S` says. */
const PASSES_LITTLE_BYTES = (FILM_BITS / 8) * 1.8;
/** The length of a part with the server's own settings, and its pictures (24 in a second). */
const PART_S = 4;
const PART_PICTURES = 96;
/** The web app's player: it fills this much, waits this long for a part's first byte, and says every 10 s where it is. */
const HAND_S = 30;
const FIRST_BYTE_MS = 10_000;
const REPORT_MS = 10_000;

/** What is ready (with the player and on the server) when the line breaks, and how much has been played by then. */
const READY_S = 60;
const PLAYED_S = 20;
/** With little ready: more than this, and up to two parts more. */
const LITTLE_S = 18;
/** So long a worker may take to come back when the line is mended: it can be 30 s from one try to the next. */
const BACK_S = 40;
/** Watched after the worker is back: at least so long, and until each player has so many parts from after the change. */
const AFTER_S = 26;
const AFTER_PARTS = 3;
/** So long after the line broke the worker must have ended its converters. */
const CONVERTERS_GONE_S = 130;
/** "Start again": the server counts by the player's reports, so it can be this early; then the picture is back within 10 s. */
const USED_UP_S = 1;
const PLAYING_AGAIN_S = 10;

/* ------------------------------ what is tried ------------------------------ */

function readArguments() {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['root', 'ffmpeg', 'work', 'at-once'].map((o) => [o, { type: 'string' }])) });
    if (positionals.length !== 1) throw new Error('One case or set of cases, please');
    const atOnce = Number(values['at-once'] ?? SIDE_BY_SIDE);
    if (!Number.isInteger(atOnce) || atOnce < 1) throw new Error('--at-once takes a whole number, 1 or more');
    return { options: values, atOnce, wanted: (SETS[positionals[0]] ?? positionals).map(readCase) };
  } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`);
    process.exit(1);
  }
}

function readCase(text) {
  const [how, time, film, plays, ...more] = text.split(':');
  const seconds = Number(time);
  const known = (word, words) => !word || words.includes(word);
  if (!HOWS.includes(how) || !time || more.length || !known(film, FILMS) || !known(plays, PLAYS)) throw new Error(`There is no case "${text}"`);
  // In between it depends on a moment whether a film with 60 s ready leaves its worker, and there is nothing to hold it against.
  if (!(seconds > 0 && seconds <= 30) && !(seconds >= 60 && seconds <= 600)) throw new Error('A line breaks for up to 30 s, or for 60 to 600 s');
  if (film?.startsWith('little') && seconds < 30) throw new Error('With little film ready the line breaks for 30 s or more');
  return { title: text, how, seconds, film: film || undefined, plays: plays || undefined };
}

const { options, atOnce, wanted } = readArguments();
const root = path.resolve(options.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

/* -------------------------------- processes -------------------------------- */

/** No proxy: everything here talks to this computer only. */
const env = cleanEnv(/_proxy$/i);

/** How many converters a server or a worker has. They are in its group, also when they have outlived it. */
function converters({ child }) {
  return pids().filter((pid) => {
    const seen = stat(pid);
    if (seen?.group !== child.pid || seen.state === 'Z') return false;
    try {
      return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('\0-f\0hls\0');
    } catch {
      return false; // it has just ended
    }
  }).length;
}

/** Runs ffmpeg or ffprobe to its end, without holding up the players of the other cases. */
async function convert(name, args) {
  if (halt.forGood) throw halt.why;
  const child = spawn(converter(name), ['-v', 'error', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const said = { out: '', err: '' };
  child.stdout.setEncoding('utf8').on('data', (d) => (said.out += d));
  child.stderr.setEncoding('utf8').on('data', (d) => (said.err += d));
  const closed = once(child, 'close');
  const job = {
    // (It can have ended before, with its output still open: that has to be waited for as well.)
    stop: () => {
      child.kill('SIGKILL');
      return closed.catch(() => {});
    },
  };
  running.add(job);
  try {
    const [code, signal] = await closed;
    return { ended: signal ?? code, ...said };
  } finally {
    running.delete(job);
  }
}

/* ------------------------------ the go-between ------------------------------ */

/** Never comes. */
const NEVER = new Promise(() => {});

/** Stands between a worker and its server. All of their connections go through here, and can be broken here. */
class GoBetween {
  lines = new Set();
  /** While the line is silent: a promise that comes when it is mended. */
  silence = null;
  /** The line is broken, in whatever way. */
  broken = false;
  /** Of the break: how many lines were open then, and how many bytes got through all the same. */
  drop = { open: 0, passed: 0 };

  /** `bytesPerSecond`: what passes from the server until the line breaks. From then on it is `PASSES_BYTES`. */
  constructor(serverPort, bytesPerSecond) {
    Object.assign(this, { serverPort, bytesPerSecond });
  }

  async listen(port = 0) {
    this.listener = net.createServer({ allowHalfOpen: true }, (worker) => void this.connect(worker));
    this.listener.listen(port, '127.0.0.1');
    await once(this.listener, 'listening');
    this.port = this.listener.address().port;
  }

  async connect(worker) {
    const line = { worker, server: null, cut: false };
    this.lines.add(line);
    worker.setNoDelay(true).on('error', () => {});
    await this.open(line);
    line.server = net.connect({ port: this.serverPort, host: '127.0.0.1', allowHalfOpen: true });
    line.server.setNoDelay(true).on('error', () => {});
    await Promise.all([this.pass(line, worker, line.server, () => Infinity), this.pass(line, line.server, worker, () => this.bytesPerSecond)]);
    this.lines.delete(line);
  }

  /** Comes when something can pass: at once, when the line is mended, or never. */
  async open(line) {
    while (this.silence) await this.silence;
    if (line.cut) await NEVER;
  }

  /** Whatever one side does, also closing its end, reaches the other only while the line is open. */
  async pass(line, from, to, rate) {
    let free = performance.now();
    try {
      for await (const data of from) {
        await this.open(line);
        if (this.broken && !to.destroyed) this.drop.passed += data.length;
        if (!to.write(data)) await once(to, 'drain');
        free = Math.max(free, performance.now() - 100) + (data.length / rate()) * 1000;
        const early = free - performance.now();
        if (early > 0) await sleep(early);
      }
      await this.open(line);
      to.end();
    } catch {
      await this.open(line);
      from.destroy();
      to.destroy();
    }
  }

  break(how) {
    this.broken = true;
    this.drop.open = [...this.lines].filter(({ worker, server }) => server && !worker.destroyed && !server.destroyed).length;
    this.bytesPerSecond = PASSES_BYTES;
    if (how === 'silent') {
      this.silence = new Promise((mended) => (this.mended = mended));
      return;
    }
    this.listener.close();
    for (const line of this.lines) {
      if (how === 'closed-worker') line.cut = true;
      else line.server?.resetAndDestroy();
      line.worker.resetAndDestroy();
    }
  }

  async mend() {
    this.broken = false;
    if (!this.silence) return this.listen(this.port);
    this.silence = null;
    this.mended();
  }

  close() {
    this.listener.close();
    for (const { worker, server } of this.lines) {
      worker.destroy();
      server?.destroy();
    }
  }
}

/* -------------------------------- the server -------------------------------- */

const ADMIN = { username: 'admin', password: 'worker-drops-1' };

/** `lines`: what it has written so far. */
class Server extends VibeServer {
  lines = [];
  account = ADMIN;

  static async start(folder) {
    const server = new Server();
    const onLine = (line) => server.lines.push(line);
    await server.launch(program, { data: path.join(folder, 'data'), transcodes: path.join(folder, 'transcodes'), env, log: path.join(folder, 'server.log'), onLine, ownGroup: true });
    return server;
  }

  worker() {
    return this.call('GET', '/admin/workers').then(([worker]) => worker);
  }

  /** All runs so far, each as the id of its conversion. */
  runs() {
    return this.lines.map((line) => line.match(/Conversion (\S+): run from part /)?.[1]).filter(Boolean);
  }

  /** Opens a film. One after the other, so that the conversion that begins meanwhile is known to be its own. */
  play(item, body, headers) {
    const before = this.opening ?? Promise.resolve();
    const opened = before.then(async () => {
      const known = new Set(this.runs());
      const info = await this.call('POST', `/playback/${item}`, body, headers);
      const conversion = await until(() => this.runs().find((id) => !known.has(id)), 10, 'a conversion for the player');
      return { info, conversion };
    });
    this.opening = opened.catch(() => {});
    return opened;
  }
}

const startWorker = (folder, port, key) => new Program(program, ['worker', '--server', `http://127.0.0.1:${port}`, '--key', key, '--ffmpeg', converter('ffmpeg'), '--data', path.join(folder, 'worker')], {
  name: 'the worker', env: { ...env, NODE_ENV: 'production', VIBE_LOG_LEVEL: 'debug', VIBE_CONVERSION_TEST: 'no-speed', VIBE_FFPROBE: converter('ffprobe') }, log: path.join(folder, 'worker.log'), onLine: () => {}, ownGroup: true,
});

/* -------------------------------- the player -------------------------------- */

/** What the two say they can play. The low rate makes the server convert the picture; twice as much gives Auto its two qualities. */
const deviceProfile = (surround, auto) => ({
  videoCodecs: ['h264'], tenBitCodecs: [], audioCodecs: ['aac', 'mp3', ...surround], multichannelAudioCodecs: surround, containers: ['mp4'],
  videoRange: { hdr10: false, hdr10Plus: false, hlg: false, dolbyVision: false, hdrDisplay: false }, supportsHls: true, maxWidth: 1920, maxOutputHeight: 1080, player: 'html5', maxAudioChannels: surround.length ? 6 : 2, maxBitrate: auto ? 1400 : 700,
});
const PLAYERS = [{ name: 'movable', surround: [], ext: 'ts' }, { name: 'fixed', surround: ['ac3'], ext: 'm4s' }];

/**
 * Plays a film as the web app does, without a picture: 30 s in hand, one part at a time. It keeps what it has loaded. `plays`: how it
 * asks for the film, see <player>. In Auto it stays with the quality that it begins with.
 */
class Viewer {
  /** One for each time that the film was opened: { id, conversion, files, headers, parts }. */
  sessions = [];
  /** Where and for how long the picture stood still, in seconds. The start isn't one. */
  stops = [];
  /** The answers "start again": where the player was, what it still had, and where the new session began. */
  startedAgain = [];
  /** Requests that got nothing within 10 s, and how much film the player still had. The web app asks again, as this one does. */
  askedAgain = [];
  errors = [];
  position = 0;
  /** The film is being opened: there is no session yet that could show something, or that its place could be reported to. */
  starting = true;
  closed = false;

  constructor(server, item, { name, surround, ext }, plays) {
    Object.assign(this, { server, item, name, surround, ext, plays });
  }

  async start() {
    this.headers = await this.server.signIn(this.name);
    this.standing = { since: performance.now(), first: true };
    await this.open(0);
    this.tickedAt = performance.now();
    this.timers = [setInterval(() => this.tick(), 50), setInterval(() => this.report(), REPORT_MS)];
    void this.load();
  }

  async open(from) {
    const auto = this.plays === 'auto';
    const body = { startMs: Math.round(from * 1000), tracksFrom: 'none', midFilmSize: true, headerPerPart: !!this.plays, adaptive: auto, deviceProfile: deviceProfile(this.surround, auto), subtitleFormats: ['srt'] };
    const { info, conversion } = await this.server.play(this.item, body, this.headers);
    this.openId = info.sessionId;
    if (this.closed) return this.leave(); // while the film was being opened
    let url = new URL(info.url, this.server.base).href;
    let list = await this.text(url);
    const qualities = list.split('\n').filter((_, i, lines) => lines[i - 1]?.startsWith('#EXT-X-STREAM-INF'));
    if (qualities.length) {
      url = new URL(qualities[0], url).href;
      list = await this.text(url);
    }
    // Each part, and the header that goes with it.
    const files = [];
    let header = null;
    for (const line of list.split('\n')) {
      const map = line.match(/^#EXT-X-MAP:URI="([^"]+)"/)?.[1];
      if (map) header = new URL(map, url).href;
      else if (line && !line.startsWith('#')) files.push({ part: new URL(line, url).href, header });
    }
    const ext = path.extname(new URL(files[0].part).pathname).slice(1);
    if (info.method !== 'transcode' || ext !== this.ext) throw new Error(`${this.name} got ${info.method} in .${ext} parts instead of converted .${this.ext} parts`);
    // Without these the case would play in another way than it says.
    if (qualities.length > 1 !== auto) throw new Error(`${this.name} got ${qualities.length} qualities`);
    const named = new Set(files.map((f) => f.header).filter(Boolean)).size;
    if (named !== (ext === 'ts' ? 0 : this.plays ? files.length : 1)) throw new Error(`${this.name} got ${named} headers for ${files.length} parts`);
    // (The one of the whole film comes before anything else. One of a single part comes with that: loadPart.)
    const headers = new Map();
    if (named === 1) headers.set(header, Buffer.from(await (await this.get(header)).arrayBuffer()));
    this.sessions.push({ id: info.sessionId, item: info.itemId, durationMs: info.durationMs, conversion, files, headers, parts: new Map() });
    this.position = info.startMs / 1000;
    this.starting = false;
    void this.report();
  }

  async get(url, signal) {
    const r = await fetch(url, { headers: this.headers, signal });
    if (r.ok) return r;
    const text = await r.text();
    throw Object.assign(new Error(`${r.status} ${text.slice(0, 120)}`), { startAgain: r.status === 410 && text.includes('"start_again"') });
  }

  async text(url) {
    return (await this.get(url)).text();
  }

  get session() {
    return this.sessions.at(-1);
  }

  /** The first part from the present place on that `has` doesn't know. */
  missing(has) {
    let n = Math.floor(this.position / PART_S);
    while (has(n)) n++;
    return n;
  }

  nextToLoad() {
    return this.missing((n) => this.session.parts.has(n));
  }

  nextToMake() {
    return this.missing((n) => fs.existsSync(path.join(this.server.transcodes, this.session.conversion, `seg${n}.${this.ext}`)));
  }

  /** Seconds of film from here on: what the player has, and what is ready on the server (that included). */
  inHand() {
    return this.nextToLoad() * PART_S - this.position;
  }

  ready() {
    return this.nextToMake() * PART_S - this.position;
  }

  /** How many runs its conversions have had. */
  runs() {
    return this.server.runs().filter((id) => this.sessions.some((s) => s.conversion === id)).length;
  }

  /** The picture goes on for as long as there is film in hand. */
  tick() {
    const now = performance.now();
    const passed = (now - this.tickedAt) / 1000;
    this.tickedAt = now;
    const hand = this.inHand();
    if (this.starting) return;
    if (this.standing) {
      if (hand > 0) this.goesOn();
    } else if (hand > passed) this.position += passed;
    else {
      this.position = Math.round((this.position + hand) / PART_S) * PART_S;
      this.stands();
    }
  }

  stands() {
    this.standing ??= { since: performance.now() };
  }

  goesOn(more = {}) {
    if (!this.standing.first) this.stops.push({ at: round(this.position), s: round((performance.now() - this.standing.since) / 1000), ...more });
    this.standing = null;
  }

  async report() {
    if (this.starting) return;
    const { id, item, durationMs } = this.session;
    const body = { positionMs: Math.round(this.position * 1000), durationMs, state: 'playing', sessionId: id, itemId: item, subtitleIndex: null };
    await this.server.call('POST', `/playback/sessions/${id}/progress`, body, this.headers).catch((e) => {
      if (!this.closed && !this.starting && this.session.id === id) this.error(e.message);
    });
  }

  error(what) {
    this.errors.push(`${what} (at ${round(this.position)} s)`);
    say(`${this.server.title}: ${this.name}: ${what}`);
  }

  async load() {
    while (!this.closed && this.errors.length < 5) {
      try {
        if (this.inHand() >= HAND_S) await sleep(50);
        else await this.loadPart(this.nextToLoad());
      } catch (e) {
        if (this.closed) return;
        this.error(e.message);
        await sleep(1000);
      }
    }
  }

  /** The header first, unless it is there already. As in the browser one that has come is kept, also when its part doesn't come. */
  async loadPart(n) {
    const { parts, files, headers } = this.session;
    const { part, header } = files[n];
    const request = (this.request = new AbortController());
    let late = false;
    const load = async (url) => {
      const timer = setTimeout(() => {
        late = true;
        request.abort();
      }, FIRST_BYTE_MS);
      const r = await this.get(url, request.signal).finally(() => clearTimeout(timer));
      const bytes = Buffer.from(await r.arrayBuffer());
      if (!bytes.length) throw new Error('it is empty');
      return bytes;
    };
    try {
      if (header && !headers.has(header)) headers.set(header, await load(header));
      parts.set(n, { header: headers.get(header) ?? null, bytes: await load(part) });
    } catch (e) {
      if (late) this.nothingCame(n);
      else if (e.startAgain) await this.startAgain();
      else throw new Error(`part ${n}: ${e.message}`);
    }
  }

  /** No error yet: whether that may happen depends on the case. */
  nothingCame(part) {
    const inHandS = round(this.inHand());
    this.askedAgain.push({ part, inHandS });
    say(`${this.server.title}: ${this.name}: part ${part}: nothing within ${FIRST_BYTE_MS / 1000} s, with ${inHandS} s in hand`);
  }

  async startAgain() {
    const again = { at: this.position, inHand: this.inHand() };
    this.startedAgain.push(again);
    say(`${this.server.title}: ${this.name} is told to start again at ${round(again.at)} s, with ${round(again.inHand)} s in hand`);
    this.stands();
    this.starting = true;
    await this.open(again.at);
    again.from = this.position;
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.timers?.forEach(clearInterval);
    this.request?.abort();
    if (this.standing) this.goesOn({ open: true });
    await this.leave();
  }

  /** Ends the session that was opened last. */
  async leave() {
    if (this.openId) await this.server.call('DELETE', `/playback/sessions/${this.openId}`, undefined, this.headers).catch(() => {});
  }

  /** What was loaded, one after the other: a file for each session, and in it for each header. (The decoder takes one header only.) */
  loaded() {
    return this.sessions.flatMap(({ parts }) => {
      const files = [];
      for (const [, { header, bytes }] of [...parts].sort(([a], [b]) => a - b)) {
        const last = files.at(-1);
        if (last && (last.header === header || last.header.equals(header))) last.parts.push(bytes);
        else files.push({ header, parts: [bytes] });
      }
      return files;
    });
  }

  /**
   * How many pictures the decoder gives of it (and how many `packets` it was given: it can leave some out without a word), and how
   * often it complains. `broke`: programs that didn't get to the end.
   */
  async decode(folder) {
    const all = { parts: 0, headers: 0, pictures: 0, packets: 0, decoderErrors: 0, broke: [] };
    for (const [i, { header, parts }] of this.loaded().entries()) {
      const file = path.join(folder, `${this.name}-${i + 1}.${header ? 'mp4' : 'ts'}`);
      fs.writeFileSync(file, Buffer.concat([...(header ? [header] : []), ...parts]));
      const given = await convert('ffprobe', ['-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]);
      const decoded = await convert('ffmpeg', ['-nostdin', '-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'null', '-progress', 'pipe:1', '-']);
      all.parts += parts.length;
      if (header) all.headers++;
      all.packets += parseInt(given.out, 10) || 0;
      all.pictures += Number([...decoded.out.matchAll(/^frame=\s*(\d+)$/gm)].at(-1)?.[1] ?? 0);
      // (Where two runs meet, the output can say "non monotonically increasing dts": that is no fault of the film.)
      all.decoderErrors += decoded.err.split('\n').filter((line) => /^\[[^\]]*h264/.test(line)).length;
      for (const [what, { ended }] of [['ffprobe', given], ['the decoder', decoded]]) if (ended !== 0) all.broke.push(`${what} ended with ${ended}`);
    }
    return all;
  }
}

/* --------------------------------- the cases --------------------------------- */

/** One server with the film and a worker that has tested its hardware. Every case begins with a copy of it. */
async function prepare(folder) {
  const films = path.join(folder, 'films', 'Drops Film (2001)');
  fs.mkdirSync(films, { recursive: true });
  const ffmpeg = async (...args) => {
    const { ended, err } = await convert('ffmpeg', ['-nostdin', '-y', ...args]);
    if (ended !== 0) throw new Error(`the film could not be made: ${err.slice(-500)}`);
  };
  // A short stretch is encoded, and then repeated without encoding it again. (480 lines: the smallest quality of Auto has 360.)
  const stretch = path.join(folder, 'stretch.mkv');
  await ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=854x480:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000', '-t', '20',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-b:v', '2M', '-minrate', '2M', '-maxrate', '2M', '-bufsize', '2M', '-x264-params', 'nal-hrd=cbr', '-g', '48', '-c:a', 'ac3', '-ac', '6', '-b:a', '448k', stretch);
  await ffmpeg('-stream_loop', String(FILM_MINUTES * 3 - 1), '-i', stretch, '-map', '0', '-c', 'copy', path.join(films, 'Drops Film (2001).mkv'));
  fs.rmSync(stretch);

  const server = await Server.start(folder);
  await server.call('POST', '/setup', { serverName: 'Drops', ...ADMIN }, {});
  server.headers = await server.signIn('drops-admin');
  await server.call('PUT', '/settings', { updates: { autoCheck: false, autoInstall: false }, trickplay: { enabled: false } });
  await server.call('POST', '/libraries', { name: 'Films', type: 'movies', paths: [path.dirname(films)], fetchMetadata: false });
  await until(async () => !(await server.call('GET', '/libraries')).some((l) => l.scanning || l.itemCount < 1), 60, 'the scan of the film');
  const { items: [{ id: item }] } = await server.call('GET', '/items?type=movie&limit=10');
  const { key } = await server.call('POST', '/admin/workers', { name: 'Garage PC' });
  const worker = startWorker(folder, server.port, key);
  // To its end: a report is there after the first result already, and a worker that is stopped in mid-test would test everything again
  // in every case, beside its films.
  const isTested = ({ report, detecting }) => report && !report.incomplete && !detecting;
  await until(async () => isTested(await server.worker()), 200, 'the end of the worker\'s hardware test');
  await worker.stop();
  await server.stop();
  return { folder, item, key };
}

/** How a film should come through this case: it stays with its worker, moves to the server, or starts again there. */
function expected({ seconds, film, plays }, name) {
  if (seconds <= 30 && !film?.startsWith('little')) return 'stays';
  return name === 'fixed' && film?.endsWith('other') && !plays ? 'starts again' : 'moves';
}

/**
 * How many requests may get nothing within 10 s. The film that is ready when the line breaks is used first: one that moves does so
 * while there is still some of it, one that starts again only when it is used up.
 */
const MAY_ASK_AGAIN = { stays: 0, moves: 1, 'starts again': Infinity };

/** What is wrong with a film: `was` is what goes to the output, `server` what its log said of the film from the drop on. */
function faults(one, viewer, was, server) {
  const should = expected(one, was.name);
  const wrong = [];
  const count = (what, n, wanted) => {
    if (n !== wanted) wrong.push(`${what}: ${n} instead of ${wanted}`);
    return n === wanted;
  };
  const again = should === 'starts again' ? 1 : 0;
  count('sessions', was.sessions, 1 + again);
  count('"start again"', was.startAgain, again);
  if (!again) {
    // A second run alone is no move: it can be the worker's again.
    const moves = should === 'moves' ? 1 : 0;
    const asWanted = [count('runs', was.runs, 1 + moves), count('moves', server.filter((line) => line.includes('; continued on ')).length, moves)];
    if (asWanted.includes(false)) wrong.push(`in the server's log: ${server.join(' | ')}`);
  }
  if (count('stops', was.stops.length, again) && again && (was.stops[0].open || was.stops[0].s > PLAYING_AGAIN_S)) wrong.push(`the picture was gone for ${was.stops[0].s} s`);
  for (const { at, inHand, from } of viewer.startedAgain) {
    if (inHand > USED_UP_S) wrong.push(`told to start again with ${round(inHand)} s in hand`);
    if (!(Math.abs(from - at) <= PART_S)) wrong.push(`started again at ${from} s instead of ${round(at)} s`);
  }
  // (A film with `other` that has only one shows nothing: the server has made the same header as the worker after all.)
  const another = should !== 'stays' && one.film?.endsWith('other') ? 1 : 0;
  count('headers', was.headers, viewer.ext === 'ts' ? 0 : 1 + another);
  count('errors', was.errors.length, 0);
  if (was.askedAgain.length > MAY_ASK_AGAIN[should]) wrong.push(`requests that got nothing within ${FIRST_BYTE_MS / 1000} s: ${was.askedAgain.length} instead of at most ${MAY_ASK_AGAIN[should]}`);
  // (Counted from the parts, not from what a browser shows: a run from the film's beginning is late by the pictures its encoder holds
  // back, so the next run overlaps it by that much. All pictures are in the parts, and a browser goes on without a gap.)
  count('pictures', was.pictures, was.wanted);
  count('decoder errors', was.decoderErrors, 0);
  return wrong.length ? [`${was.name}: ${wrong.join(', ')}`] : [];
}

/** One case: two films from a worker, the line broken and mended, and what came of it as a line of JSON. */
async function breakLine(base, one) {
  const { title, how, seconds, film, plays } = one;
  const folder = path.join(work, title.replaceAll(':', '-'));
  fs.cpSync(base.folder, folder, { recursive: true, filter: (file) => file !== path.join(base.folder, 'films') });
  const why = [];
  const viewers = [];
  const programs = [];
  let between;
  let films = [];
  let convertersLeft = null;
  try {
    const server = await Server.start(folder);
    server.title = title;
    programs.push(server.program);
    server.headers = await server.signIn('drops-admin');
    const little = film?.startsWith('little');
    between = new GoBetween(server.port, little ? PASSES_LITTLE_BYTES : PASSES_BYTES);
    await between.listen();
    const worker = startWorker(folder, between.port, base.key);
    programs.unshift(worker);
    await until(async () => (await server.worker()).online, 60, 'the worker\'s connection');
    // The server's own processor comes after the list. With "Higher quality" the worker's encoder writes another header than that.
    // Without a number of its own the entry would take only as many films as this computer seems to carry, and that is one with
    // "Higher quality" and 4 threads. Here both have to come from the worker, whatever computer this runs on.
    const target = {
      id: 'garage', enabled: true, hwAccel: 'none', workerId: (await server.worker()).id, maxJobs: PLAYERS.length,
      encoderProfile: film?.endsWith('other') ? 'quality' : 'default',
    };
    await server.call('PUT', '/settings', { transcoding: { mode: 'advanced', hwAccel: 'none', maxConcurrent: 4, preset: 'ultrafast', softwareFallback: true, targets: [target] } });

    for (const player of PLAYERS) {
      viewers.push(new Viewer(server, base.item, player, plays));
      await viewers.at(-1).start();
    }
    const ready = () => viewers.map((v) => round(v.ready()));
    await until(() => ready().every((s) => s >= (little ? LITTLE_S : READY_S)) && viewers.every((v) => v.position >= PLAYED_S), 60, 'enough film');
    // Without these the case would show nothing: both films come from the worker, and with little ready it isn't too much.
    const at = [worker, server].map(converters);
    if (at[0] !== 2 || at[1] !== 0) throw new Error(`the worker has ${at[0]} converters and the server ${at[1]}, instead of 2 and 0`);
    if (little && Math.max(...ready()) > LITTLE_S + 2 * PART_S) throw new Error(`more than a little film is ready: ${ready().join(' and ')} s`);

    say(`${title}: the line breaks after ${viewers.map((v) => round(v.position)).join(' and ')} s, with ${ready().join(' and ')} s ready`);
    const change = viewers.map((v) => v.nextToMake());
    const known = server.lines.length;
    const broken = performance.now();
    between.break(how);
    if (seconds > CONVERTERS_GONE_S) {
      await wait(CONVERTERS_GONE_S, broken);
      const still = converters(worker);
      if (still) why.push(`the worker still has ${still} converters ${CONVERTERS_GONE_S} s after the line broke`);
    }
    await wait(seconds, broken);
    // Without these a line that wasn't broken at all would look like a film that stayed. (One part can have been on its way.)
    const { drop } = between;
    if (!drop.open || drop.passed) why.push(`the line wasn't broken: ${drop.open} connections were open, and ${drop.passed} bytes got through afterwards`);
    if (viewers.some((v, i) => v.runs() === 1 && v.nextToMake() > change[i] + 1)) why.push('the worker\'s parts still arrived while the line was broken');
    await between.mend();
    say(`${title}: the line is back, with ${ready().join(' and ')} s ready`);
    // A worker that is gone for good does nothing wrong any more, so it has to be back. (Where only its own side was closed, its
    // server can still take it for connected, and its lines for a film come back by themselves. So the server has to have heard its
    // first message again, unless the line was only silent: that can just go on.)
    const saidHello = () => server.lines.slice(known).some((line) => / Worker .* connected from /.test(line));
    const isBack = async () => worker.died || ((how === 'silent' || saidHello()) && (await server.worker()).online);
    await until(isBack, BACK_S, 'the worker is connected again').catch((e) => why.push(e.message));
    await wait(AFTER_S);
    const beyond = () => viewers.every((v, i) => v.session.parts.has(change[i] + AFTER_PARTS - 1));
    await until(beyond, 60, 'the film after the change').catch((e) => why.push(e.message));
    if (seconds > CONVERTERS_GONE_S && converters(worker)) why.push(`the worker converts again after ${seconds} s without a server`);

    films = viewers.map((v) => ({ name: v.name, sessions: v.sessions.length, startAgain: v.startedAgain.length, runs: v.runs() }));
    const words = viewers.map((v) => server.lines.slice(known).filter((line) => v.sessions.some((s) => line.includes(s.conversion)))
      .map((line) => line.match(/(run from part|the run from part|ended the run|[^:]*; continued on).*$/)?.[0].trim()).filter(Boolean));
    await Promise.all(viewers.map((v) => v.close()));
    const left = () => programs.reduce((sum, p) => sum + converters(p), 0);
    await until(() => !left(), 10, 'the end of the converters').catch(() => {});
    convertersLeft = left();
    if (convertersLeft) why.push(`${convertersLeft} converters are left`);

    for (const [i, v] of viewers.entries()) {
      const { parts, headers, pictures, packets, decoderErrors, broke } = await v.decode(folder);
      Object.assign(films[i], { stops: v.stops, errors: v.errors, askedAgain: v.askedAgain, parts, headers, pictures, wanted: parts * PART_PICTURES, packets, decoderErrors });
      why.push(...faults(one, v, films[i], words[i]), ...broke.map((what) => `${v.name}: ${what}`));
    }
  } catch (e) {
    why.push(e.message);
  } finally {
    await Promise.all(viewers.map((v) => v.close()));
    why.push(...programs.filter((p) => p.died).map((p) => p.died.message));
    for (const p of programs) await p.stop();
    between?.close();
  }
  if (halt.forGood) return;
  if (why.length) process.exitCode = 1;
  console.log(JSON.stringify({ how, seconds, film, player: plays, line: between?.drop, films, convertersLeft, ok: !why.length, why: why.join('; ') }));
}

/* ------------------------------------- */

let program;
let work;
const converter = (name) => program.converter(name);

async function main() {
  if (process.platform !== 'linux') throw new Error('This script finds converters through /proc, so it runs on Linux only');
  program = findProgram(root, options.ffmpeg);
  if (options.work) fs.mkdirSync(options.work, { recursive: true });
  work = fs.mkdtempSync(path.join(path.resolve(options.work ?? os.tmpdir()), 'worker-drops-'));
  say(`Making the film and pairing a worker in ${work}`);
  const base = await prepare(path.join(work, 'base'));
  const waiting = [...wanted];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (waiting.length && !halt.forGood) await breakLine(base, waiting.shift());
  }));
}

await runScript(main, () => {
  if (work && !options.work) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
});
