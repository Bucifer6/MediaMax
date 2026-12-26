#!/usr/bin/env node
/**
 * Breaks the line between a real server and a real worker while two films are converted there, and looks at what the players
 * got. One line of JSON per case goes to the output, what happens meanwhile to the error output. The exit code is 1 when a
 * case fails: `why` says what was wrong. See USAGE for the cases.
 *
 * It starts servers and workers of its own (a built checkout, or an unpacked release: --root) and makes its own film.
 * Everything between a worker and its server goes through a go-between in this program, which can close the line or let it
 * fall silent. Two players watch the film at once: `movable` can't play its AC-3 sound and gets `.ts` parts, each of which
 * can come from another machine; `fixed` can, and gets `.m4s` parts, which all need one header. Every film is decoded at the
 * end: a film with the wrong header has all its pictures, and none of them can be shown.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { freePort, sleep } from './screenshots/lib/server.mjs';

const USAGE = `node scripts/worker-drops.mjs <short|long|<how>:<seconds>[:<film>]> [options]

Cases
  short       the line breaks for 2 s and for 30 s (takes about 4 minutes)
  long        it breaks for 5 minutes (takes about 6 minutes)
  <how>       closed         both sides are closed, and new connections are refused
              silent         nothing is closed, and nothing passes
              closed-worker  only the worker's side is closed: the server isn't told
  <seconds>   how long: up to 30, or 60 and more
  <film>      little         the line breaks with about 18 s of film ready instead of 60 s (from 30 s on)
              other          the server's own conversion makes another header than the worker's
              little-other   both

Options
  --root <folder>     the checkout (built) or unpacked release to try (default: this checkout)
  --ffmpeg <folder>   where its ffmpeg and ffprobe are (default: beside a release, build/ffmpeg, else the installed ones)
  --work <folder>     keep the logs and films in a new folder in here (default: a temporary folder, removed at the end)`;

const HOWS = ['closed', 'silent', 'closed-worker'];
const FILMS = ['little', 'other', 'little-other'];
const cases = (seconds, hows, films) => films.flatMap((film) => hows.map((how) => ({ how, seconds, film })));
const SETS = {
  // With 60 s ready no player asks for a missing part while the line is broken for 30 s, but with little ready it does. Only
  // then the server has to tell a line that is silent from a converter that is stuck.
  short: [...cases(30, HOWS, [undefined, 'other']), ...cases(30, ['closed', 'silent'], ['little', 'little-other']), ...cases(2, HOWS, [undefined, 'other'])],
  long: cases(300, HOWS, [undefined, 'other']),
};
/** So many cases run side by side, each with its own server and worker. */
const SIDE_BY_SIDE = 6;

/** The film: 15 minutes with a constant rate, so that the go-between's limit means the same everywhere in it. */
const FILM_MINUTES = 15;
const FILM_BITS = 2_000_000 + 448_000;
/** What passes the go-between from the server, for each connection: four times the film's rate. */
const PASSES_BYTES = (FILM_BITS / 8) * 4;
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
/** Watched after the line is back: at least so long, and until each player has so many parts from after the change. */
const AFTER_S = 26;
const AFTER_PARTS = 3;
/** So long after the line broke the worker must have ended its converters. */
const CONVERTERS_GONE_S = 130;
/** "Start again": the server counts by the player's reports, so it can be this early; then the picture is back within 10 s. */
const USED_UP_S = 1;
const PLAYING_AGAIN_S = 10;

const say = (text) => console.error(`${new Date().toISOString().slice(11, 19)}  ${text}`);
const round = (n) => Number(n.toFixed(1));

/** Set when the script is broken off: then nothing goes on waiting, and nothing is started any more. */
let over = null;
/** Waits until `test` gives something, looking often. */
async function until(test, seconds, what) {
  const end = performance.now() + seconds * 1000;
  for (;;) {
    if (over) throw over;
    const it = await test();
    if (it) return it;
    if (performance.now() > end) throw new Error(`${what}: not within ${seconds} s`);
    await sleep(50);
  }
}
/** Until so many seconds after `since` (performance.now). */
const wait = (seconds, since) => until(() => performance.now() >= since + seconds * 1000, seconds + 60, 'waiting');

/* ------------------------------ what is tried ------------------------------ */

function readArguments() {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['root', 'ffmpeg', 'work'].map((o) => [o, { type: 'string' }])) });
    if (positionals.length !== 1) throw new Error('One case or set of cases, please');
    return { options: values, wanted: SETS[positionals[0]] ?? [readCase(positionals[0])] };
  } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`);
    process.exit(1);
  }
}

function readCase(text) {
  const [how, time, film, ...more] = text.split(':');
  const seconds = Number(time);
  if (!HOWS.includes(how) || !time || more.length || (film !== undefined && !FILMS.includes(film))) throw new Error(`There is no case "${text}"`);
  // In between it depends on a moment whether a film with 60 s ready leaves its worker, and there is nothing to hold it against.
  if (!(seconds > 0 && seconds <= 30) && !(seconds >= 60 && seconds <= 600)) throw new Error('A line breaks for up to 30 s, or for 60 to 600 s');
  if (film?.startsWith('little') && seconds < 30) throw new Error('With little film ready the line breaks for 30 s or more');
  return { how, seconds, film };
}

const { options, wanted } = readArguments();
const root = path.resolve(options.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

/** How Vibe in --root is started, and where its converters are. */
function findProgram() {
  const built = path.join(root, 'server/dist/index.js');
  const packed = path.join(root, 'vibe');
  const shipped = path.join(root, 'build/ffmpeg');
  const folder = options.ffmpeg && path.resolve(options.ffmpeg);
  if (fs.existsSync(built)) return { command: process.execPath, before: ['--disable-warning=ExperimentalWarning', built], folder: folder ?? (fs.existsSync(path.join(shipped, 'ffmpeg')) ? shipped : null) };
  if (fs.existsSync(packed)) return { command: packed, before: [], folder: folder ?? root };
  throw new Error(`${root} is neither a checkout that was built (npm run build) nor an unpacked release`);
}

/* -------------------------------- processes -------------------------------- */

/** What was started here and hasn't ended yet. */
const running = new Set();
/** Nothing of another Vibe on this computer, and no proxy: everything here talks to this computer only. */
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VIBE|KINORA|MEDIAMAX)_/i.test(name) && !/_proxy$/i.test(name)));

/** A server or a worker. `lines`: what it has written so far. */
class Program {
  lines = [];

  constructor(args, env, log) {
    if (over) throw over;
    this.child = spawn(program.command, [...program.before, ...args], { cwd: root, env: { ...cleanEnv, NODE_ENV: 'production', VIBE_LOG_LEVEL: 'debug', VIBE_FFPROBE: converter('ffprobe'), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(this);
    const file = fs.createWriteStream(log);
    for (const stream of [this.child.stdout, this.child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8').on('data', (text) => {
        file.write(text);
        const lines = (rest + text).split('\n');
        rest = lines.pop();
        this.lines.push(...lines);
      });
    }
    this.gone = once(this.child, 'exit').then(() => {
      file.end();
      running.delete(this);
    });
  }

  /** Its converters, by process id. */
  converters() {
    return fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(Number).filter((pid) => {
      try {
        const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
        const [state, parent] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        return Number(parent) === this.child.pid && state !== 'Z' && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('\0-f\0hls\0');
      } catch {
        return false; // it has just ended
      }
    });
  }

  async stop() {
    const left = this.converters();
    this.child.kill('SIGTERM');
    const slow = setTimeout(() => this.child.kill('SIGKILL'), 15_000); // a server gives itself 10 s
    await this.gone;
    clearTimeout(slow);
    for (const pid of left) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch { /* it has ended with its program, as it should */ }
    }
  }
}

/** Runs ffmpeg or ffprobe to its end, without holding up the players of the other cases. */
async function convert(name, args) {
  if (over) throw over;
  const child = spawn(converter(name), ['-v', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const said = { out: '', err: '' };
  child.stdout.setEncoding('utf8').on('data', (d) => (said.out += d));
  child.stderr.setEncoding('utf8').on('data', (d) => (said.err += d));
  const closed = once(child, 'close');
  const job = { stop: () => child.kill('SIGKILL') && closed };
  running.add(job);
  try {
    const [code] = await closed;
    return { code, ...said };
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

  constructor(serverPort) {
    this.serverPort = serverPort;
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
    await Promise.all([this.pass(line, worker, line.server, Infinity), this.pass(line, line.server, worker, PASSES_BYTES)]);
    this.lines.delete(line);
  }

  /** Comes when something can pass: at once, when the line is mended, or never. */
  async open(line) {
    while (this.silence) await this.silence;
    if (line.cut) await NEVER;
  }

  /** Whatever one side does, also closing its end, reaches the other only while the line is open. */
  async pass(line, from, to, bytesPerSecond) {
    let free = performance.now();
    try {
      for await (const data of from) {
        await this.open(line);
        if (!to.write(data)) await once(to, 'drain');
        free = Math.max(free, performance.now() - 100) + (data.length / bytesPerSecond) * 1000;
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

class Server extends Program {
  static async start(folder) {
    const port = await freePort();
    const transcodes = path.join(folder, 'transcodes');
    fs.mkdirSync(transcodes, { recursive: true });
    const server = new Server([], {
      VIBE_DATA: path.join(folder, 'data'), VIBE_PORT: String(port), VIBE_HOST: '127.0.0.1', VIBE_TRANSCODE_DIR: transcodes, VIBE_FFMPEG: converter('ffmpeg'), VIBE_NO_HWDETECT: '1', VIBE_NO_WATCH: '1', VIBE_NO_SCHEDULER: '1',
    }, path.join(folder, 'server.log'));
    Object.assign(server, { port, transcodes, base: `http://127.0.0.1:${port}` });
    await until(async () => (await fetch(`${server.base}/api/v1/system/info`).catch(() => null))?.ok, 60, 'the server\'s start');
    return server;
  }

  async call(method, route, body, headers = this.headers) {
    const r = await fetch(`${this.base}/api/v1${route}`, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${route}: ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }

  /** Every player signs in as a device of its own: the server keeps one playback for each. */
  async signIn(device) {
    const about = { 'X-Kinora-Device-Id': device, 'X-Kinora-Device-Name': device, 'X-Kinora-Platform': 'web', 'X-Kinora-Version': '0.1.0', 'Accept-Language': 'en' };
    const { token } = await this.call('POST', '/auth/login', { ...ADMIN, deviceId: device, deviceName: device, platform: 'web' }, about);
    return { ...about, Authorization: `Bearer ${token}` };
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

const startWorker = (folder, port, key) => new Program(['worker', '--server', `http://127.0.0.1:${port}`, '--key', key, '--ffmpeg', converter('ffmpeg'), '--data', path.join(folder, 'worker')], {}, path.join(folder, 'worker.log'));

/* -------------------------------- the player -------------------------------- */

/** What the two say they can play. The low rate makes the server convert the picture. */
const deviceProfile = (surround) => ({
  videoCodecs: ['h264'], tenBitCodecs: [], audioCodecs: ['aac', 'mp3', ...surround], multichannelAudioCodecs: surround, containers: ['mp4'],
  videoRange: { hdr10: false, hdr10Plus: false, hlg: false, dolbyVision: false, hdrDisplay: false }, supportsHls: true, maxWidth: 1920, maxOutputHeight: 1080, player: 'html5', maxAudioChannels: surround.length ? 6 : 2, maxBitrate: 700,
});
const PLAYERS = [{ name: 'movable', surround: [], ext: 'ts' }, { name: 'fixed', surround: ['ac3'], ext: 'm4s' }];

/** Plays a film as the web app does, without a picture: 30 s in hand, one part at a time. It keeps what it has loaded. */
class Viewer {
  /** One for each time that the film was opened: { id, conversion, init, urls, parts }. */
  sessions = [];
  /** Where and for how long the picture stood still, in seconds. The start isn't one. */
  stops = [];
  /** The answers "start again": where the player was, what it still had, and where the new session began. */
  startedAgain = [];
  errors = [];
  position = 0;
  /** The film is being opened: there is no session yet that could show something, or that its place could be reported to. */
  starting = true;
  closed = false;

  constructor(server, item, { name, surround, ext }) {
    Object.assign(this, { server, item, name, surround, ext });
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
    const body = { startMs: Math.round(from * 1000), tracksFrom: 'none', midFilmSize: true, deviceProfile: deviceProfile(this.surround), subtitleFormats: ['srt'] };
    const { info, conversion } = await this.server.play(this.item, body, this.headers);
    let url = new URL(info.url, this.server.base).href;
    let list = await this.text(url);
    const variant = list.split('\n').findIndex((line) => line.startsWith('#EXT-X-STREAM-INF'));
    if (variant >= 0) {
      url = new URL(list.split('\n')[variant + 1], url).href;
      list = await this.text(url);
    }
    const urls = list.split('\n').filter((line) => line && !line.startsWith('#')).map((line) => new URL(line, url).href);
    const ext = path.extname(new URL(urls[0]).pathname).slice(1);
    if (info.method !== 'transcode' || ext !== this.ext) throw new Error(`${this.name} got ${info.method} in .${ext} parts instead of converted .${this.ext} parts`);
    const header = list.match(/#EXT-X-MAP:URI="([^"]+)"/)?.[1];
    const init = header ? Buffer.from(await (await this.get(new URL(header, url).href)).arrayBuffer()) : null;
    this.sessions.push({ id: info.sessionId, item: info.itemId, durationMs: info.durationMs, conversion, urls, init, parts: new Map() });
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

  async loadPart(n) {
    const { parts, urls } = this.session;
    const request = (this.request = new AbortController());
    const alreadyStood = this.standing;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      request.abort();
    }, FIRST_BYTE_MS);
    try {
      const r = await this.get(urls[n], request.signal);
      clearTimeout(timer);
      const bytes = Buffer.from(await r.arrayBuffer());
      if (!bytes.length) throw new Error('it is empty');
      parts.set(n, bytes);
    } catch (e) {
      // The web app asks again. That is only a fault when the picture stood still all the while (a stop is noted anyway).
      if (late && !alreadyStood) return;
      if (!e.startAgain) throw new Error(`part ${n}: ${late ? `nothing within ${FIRST_BYTE_MS / 1000} s` : e.message}`);
      await this.startAgain();
    } finally {
      clearTimeout(timer);
    }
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
    if (this.session) await this.server.call('DELETE', `/playback/sessions/${this.session.id}`, undefined, this.headers).catch(() => {});
  }

  /** What was loaded, each session with its own header: how many pictures it has, and how often the decoder complains. */
  async decode(folder) {
    const all = { parts: 0, pictures: 0, decoderErrors: 0 };
    for (const [i, { init, parts }] of this.sessions.entries()) {
      if (!parts.size) continue;
      const file = path.join(folder, `${this.name}-${i + 1}.${init ? 'mp4' : 'ts'}`);
      fs.writeFileSync(file, Buffer.concat([...(init ? [init] : []), ...[...parts.keys()].sort((a, b) => a - b).map((n) => parts.get(n))]));
      const { out } = await convert('ffprobe', ['-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]);
      const { err } = await convert('ffmpeg', ['-nostdin', '-i', file, '-map', '0:v:0', '-f', 'null', '-']);
      all.parts += parts.size;
      all.pictures += parseInt(out, 10) || 0;
      // (Where two runs meet, the output can say "non monotonically increasing dts": that is no fault of the film.)
      all.decoderErrors += err.split('\n').filter((line) => /^\[[^\]]*h264/.test(line)).length;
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
    const { code, err } = await convert('ffmpeg', ['-nostdin', '-y', ...args]);
    if (code !== 0) throw new Error(`the film could not be made: ${err.slice(-500)}`);
  };
  // A short stretch is encoded, and then repeated without encoding it again.
  const stretch = path.join(folder, 'stretch.mkv');
  await ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000', '-t', '20',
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
  await until(async () => (await server.worker()).report, 200, 'the worker\'s hardware test');
  await worker.stop();
  await server.stop();
  return { folder, item, key };
}

/** How a film should come through this case: it stays with its worker, moves to the server, or starts again there. */
function expected({ seconds, film }, name) {
  if (seconds <= 30 && !film?.startsWith('little')) return 'stays';
  return name === 'fixed' && film?.endsWith('other') ? 'starts again' : 'moves';
}

/** What is wrong with a film: `was` is what goes to the output, `server` what its log said of the film from the drop on. */
function faults(viewer, was, should, server) {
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
  count('errors', was.errors.length, 0);
  count('pictures', was.pictures, was.wanted);
  count('decoder errors', was.decoderErrors, 0);
  return wrong.length ? [`${was.name}: ${wrong.join(', ')}`] : [];
}

/** One case: two films from a worker, the line broken and mended, and what came of it as a line of JSON. */
async function breakLine(base, one) {
  const { how, seconds, film } = one;
  const title = [how, seconds, film].filter(Boolean).join(':');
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
    programs.push(server);
    server.headers = await server.signIn('drops-admin');
    between = new GoBetween(server.port);
    await between.listen();
    const worker = startWorker(folder, between.port, base.key);
    programs.unshift(worker);
    await until(async () => (await server.worker()).online, 60, 'the worker\'s connection');
    // The server's own processor comes after the list. With "Higher quality" the worker's encoder writes another header than that.
    const target = { id: 'garage', enabled: true, hwAccel: 'none', workerId: (await server.worker()).id, encoderProfile: film?.endsWith('other') ? 'quality' : 'default' };
    await server.call('PUT', '/settings', { transcoding: { mode: 'advanced', hwAccel: 'none', maxConcurrent: 4, preset: 'ultrafast', softwareFallback: true, targets: [target] } });

    for (const player of PLAYERS) {
      viewers.push(new Viewer(server, base.item, player));
      await viewers.at(-1).start();
    }
    const little = film?.startsWith('little');
    const ready = () => viewers.map((v) => round(v.ready()));
    await until(() => ready().every((s) => s >= (little ? LITTLE_S : READY_S)) && (little || viewers.every((v) => v.position >= PLAYED_S)), 60, 'enough film');
    // Without these the case would show nothing: both films come from the worker, and with little ready it isn't too much.
    const at = [worker, server].map((p) => p.converters().length);
    if (at[0] !== 2 || at[1] !== 0) throw new Error(`the worker has ${at[0]} converters and the server ${at[1]}, instead of 2 and 0`);
    if (little && Math.max(...ready()) > LITTLE_S + 2 * PART_S) throw new Error(`more than a little film is ready: ${ready().join(' and ')} s`);

    say(`${title}: the line breaks, with ${ready().join(' and ')} s ready`);
    const change = viewers.map((v) => v.nextToMake());
    const known = server.lines.length;
    const broken = performance.now();
    between.break(how);
    if (seconds > CONVERTERS_GONE_S) {
      await wait(CONVERTERS_GONE_S, broken);
      const still = worker.converters().length;
      if (still) why.push(`the worker still has ${still} converters ${CONVERTERS_GONE_S} s after the line broke`);
    }
    await wait(seconds, broken);
    // (One part can have been on its way.) Without this a line that wasn't broken at all would look like a film that stayed.
    if (viewers.some((v, i) => v.runs() === 1 && v.nextToMake() > change[i] + 1)) why.push('the worker\'s parts still arrived while the line was broken');
    await between.mend();
    const mended = performance.now();
    say(`${title}: the line is back, with ${ready().join(' and ')} s ready`);
    await wait(AFTER_S, mended);
    const beyond = () => viewers.every((v, i) => v.session.parts.has(change[i] + AFTER_PARTS - 1));
    await until(beyond, 60, 'the film after the change').catch((e) => why.push(e.message));
    if (seconds > CONVERTERS_GONE_S && worker.converters().length) why.push(`the worker converts again after ${seconds} s without a server`);

    films = viewers.map((v) => ({ name: v.name, sessions: v.sessions.length, startAgain: v.startedAgain.length, runs: v.runs() }));
    const words = viewers.map((v) => server.lines.slice(known).filter((line) => v.sessions.some((s) => line.includes(s.conversion)))
      .map((line) => line.match(/(run from part|the run from part|ended the run|[^:]*; continued on).*$/)?.[0].trim()).filter(Boolean));
    await Promise.all(viewers.map((v) => v.close()));
    const left = () => programs.flatMap((p) => p.converters()).length;
    await until(() => !left(), 10, 'the end of the converters').catch(() => {});
    convertersLeft = left();
    if (convertersLeft) why.push(`${convertersLeft} converters are left`);

    for (const [i, v] of viewers.entries()) {
      const { parts, pictures, decoderErrors } = await v.decode(folder);
      Object.assign(films[i], { stops: v.stops, errors: v.errors, parts, pictures, wanted: parts * PART_PICTURES, decoderErrors });
      why.push(...faults(v, films[i], expected(one, v.name), words[i]));
    }
  } catch (e) {
    why.push(e.message);
  } finally {
    await Promise.all(viewers.map((v) => v.close()));
    for (const p of programs) await p.stop();
    between?.close();
  }
  if (over) return;
  if (why.length) process.exitCode = 1;
  console.log(JSON.stringify({ how, seconds, film, films, convertersLeft, ok: !why.length, why: why.join('; ') }));
}

/* ------------------------------------- */

let program;
let work;
const converter = (name) => (program.folder ? path.join(program.folder, name) : name);

async function main() {
  if (process.platform !== 'linux') throw new Error('This script finds converters through /proc, so it runs on Linux only');
  program = findProgram();
  if (options.work) fs.mkdirSync(options.work, { recursive: true });
  work = fs.mkdtempSync(path.join(path.resolve(options.work ?? os.tmpdir()), 'worker-drops-'));
  say(`Making the film and pairing a worker in ${work}`);
  const base = await prepare(path.join(work, 'base'));
  const waiting = [...wanted];
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
    while (waiting.length && !over) await breakLine(base, waiting.shift());
  }));
}

/** Nothing of ours stays, also when it is broken off. */
async function end() {
  while (running.size) await Promise.all([...running].map((p) => p.stop()));
  if (work && !options.work) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    over = new Error('broken off');
    void end().finally(() => process.exit(130));
  });
}
await main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
}).finally(end);
if (over) process.exitCode = 130;
process.exit();
