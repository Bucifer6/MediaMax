#!/usr/bin/env node
/**
 * Measures conversions: how long viewers wait when films are converted for them, one alone and several at once, and how fast
 * this computer is at it. The results are in docs/PERFORMANCE.md, "Conversions, measured" and "Who converts a film, measured".
 *
 *   npm run build && node scripts/conversion-rig.mjs start skip --ffmpeg <folder with ffmpeg and ffprobe>
 *
 * It starts a server of its own (a built checkout, or an unpacked release: --root) in a temporary folder, makes its own films
 * and plays them as the web app does with hls.js. One line of JSON per check goes to the output, what happens meanwhile to
 * the error output. Compare two versions only in turn and on a quiet machine: `busyElsewhere` says how many cores others used.
 *
 * `must` is what a check asks for and `ok` whether that was so; null: there is nothing to hold it against. The exit code is 1
 * when a check failed or could not be made.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { h264, makeOnce, run, sameFilm, surround } from './lib/films.mjs';
import { FilmServer, PART_S, Player } from './lib/player.mjs';
import { cleanEnv, findProgram, halt, pids, round, running, runScript, say, stat, until, wait } from './lib/programs.mjs';
import { sleep } from './screenshots/lib/server.mjs';

const HELP = `node scripts/conversion-rig.mjs <check...> [options]

Checks
  start        a film starts beside three others that are each 20 s ahead of their viewers
  skip         far ahead, back, to the end of the converted part and just beyond the converter, ten times
  copy         a 4K HDR film with a 1080p copy, in a browser that only plays H.264
  skipper      one viewer skips every 5 s beside three others, with and without making room
  encoder-105  a converter that is a little faster than the film, with and without the faster setting (not on Windows)
  encoder-09   a converter that is a little slower than the film, with and without the faster setting (not on Windows)
  remember     films one after another on a converter that is too slow, then on one that is fast again (not on Windows)
  together     three viewers with different qualities: one skips while another starts
  ending       every player is closed and the server is stopped while a film is paused (not on Windows)
  speed        how fast each device converts a minute of each kind of film, against the figure by which films are given to it
  all          all of them

Options
  --root <folder>       the checkout (built) or unpacked release to measure (default: this checkout)
  --ffmpeg <folder>     where its ffmpeg and ffprobe are (default: beside a release, build/ffmpeg, else the installed ones)
  --films <folder>      keep the test films here and use them again (default: a temporary folder; they take 5 GB,
                        16 GB where one file can't have several names, and those of speed 1 GB)
  --work <folder>       where the server keeps its data and its log (default: a temporary folder, removed at the end)
  --keys, --signals     pause converters in this way (default: as the server does here)
  --test <words>        more for VIBE_CONVERSION_TEST: no-room, no-keep-up
  --minutes <n>         how long the long checks play (default: 5, encoder checks 10)
  --rounds <n>          rounds of skip (default: 10)
  --pairs <n>           skipper: so many times with and without making room, in turn (default: 1)
  --setting <preset>    encoder checks and remember: only with this speed setting (veryfast: with the faster setting left)
  --auto                remember: the player's quality is Auto
  --server <url> --user <name> --password <password>
                        a server that runs already, with the films of --films in a library. Only start, skip, copy, skipper
                        (without comparing) and together; start and skip also need --transcodes <its transcode folder>
  --help`;

const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'];
/** With these there is no faster setting left. */
const NO_FASTER = ['ultrafast', 'superfast'];
const TEST_WORDS = ['no-room', 'no-keep-up'];

const { values: options, positionals } = readOptions({
  allowPositionals: true,
  options: {
    ...Object.fromEntries(['root', 'ffmpeg', 'films', 'work', 'test', 'minutes', 'rounds', 'pairs', 'setting', 'server', 'user', 'password', 'transcodes'].map((o) => [o, { type: 'string' }])),
    ...Object.fromEntries(['keys', 'signals', 'auto', 'help'].map((o) => [o, { type: 'boolean' }])),
  },
});

function readOptions(known) {
  try {
    const read = parseArgs(known);
    checkValues(read.values);
    return read;
  } catch (e) {
    console.error(`${e.message.split('. ')[0]}. See --help`);
    process.exit(1);
  }
}

/** Refused before anything starts: with a value like these a check would wait for ever, or pass without having measured anything. */
function checkValues(given) {
  for (const [name, whole] of [['minutes', false], ['rounds', true], ['pairs', true]]) {
    if (given[name] === undefined) continue;
    const n = Number(given[name]);
    if (!(n > 0 && n < Infinity) || (whole && !Number.isInteger(n))) throw new Error(`--${name} takes a ${whole ? 'whole ' : ''}number above 0, not "${given[name]}"`);
  }
  if (given.setting !== undefined && !PRESETS.includes(given.setting)) throw new Error(`--setting takes one of ${PRESETS.join(', ')}, not "${given.setting}"`);
  const unknown = given.test?.split(',').filter((word) => !TEST_WORDS.includes(word)) ?? [];
  if (unknown.length) throw new Error(`--test takes ${TEST_WORDS.join(' and ')}, not "${unknown.join(',')}"`);
}

const WINDOWS = process.platform === 'win32';
const LINUX = process.platform === 'linux';
const sum = (list) => list.reduce((a, b) => a + b, 0);

/* ------------------------------ the converters ------------------------------ */

const root = path.resolve(options.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

/** How the server in --root is started, and where its converters are. */
const program = () => findProgram(root, options.ffmpeg);
const converter = (name) => program().converter(name);

/** Whether the converter pauses when it is told so with a key. */
async function knowsKeys() {
  const p = spawn(converter('ffmpeg'), ['-hide_banner', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=128x72:rate=24', '-t', '20', '-f', 'null', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
  let said = '';
  p.stderr.on('data', (d) => (said += d));
  p.stdin.on('error', () => {});
  await sleep(1500);
  p.stdin.write('p');
  for (let i = 0; i < 40 && !said.includes('Transcoding is paused'); i++) await sleep(100);
  p.kill('SIGKILL');
  return said.includes('Transcoding is paused');
}

/**
 * A script that stands in for the converter of a slower machine: a film is read, and so converted, no faster than `speeds` say.
 * It always ends with `exec` of the real one, so signals, keys and the end reach that.
 */
class SlowConverter {
  constructor(folder) {
    if (WINDOWS) throw new Error('this check needs a slower converter, which is a script for /bin/sh: it can\'t be made on Windows');
    this.file = path.join(folder, 'slow-converter');
    this.speeds = path.join(folder, 'slow-converter.speeds');
    fs.writeFileSync(this.file, `#!/bin/sh
film= size=1080 preset=own
for a in "$@"; do
  case "$a" in
    hls) film=yes ;;
    superfast) preset=superfast ;;
    *scale=-2:720*) size=720 ;;
    *scale=-2:480*) size=480 ;;
  esac
done
speed=$(sed -n "s/^$preset $size //p" "${this.speeds}")
if [ -n "$film" ] && [ -n "$speed" ]; then
  n=$#
  while [ "$n" -gt 0 ]; do
    a=$1; shift; n=$((n - 1))
    [ "$a" = -i ] && set -- "$@" -readrate "$speed"
    set -- "$@" "$a"
  done
fi
exec "${converter('ffmpeg')}" "$@"
`, { mode: 0o755 });
  }

  /**
   * `base`: the speed of a 1080p picture with the server's own setting; null: as fast as it can. What is won with superfast and
   * with a smaller picture is what was measured with the real one. `ownIsSuperfast`: then there is nothing to win with that.
   */
  set(base, ownIsSuperfast) {
    const lines = [];
    for (const [preset, faster] of [['own', 1], ['superfast', ownIsSuperfast ? 1 : 1.4]]) {
      for (const [size, smaller] of [[1080, 1], [720, 1.36], [480, 1.8]]) if (base) lines.push(`${preset} ${size} ${round(base * faster * smaller, 3)}`);
    }
    fs.writeFileSync(this.speeds, lines.join('\n') + '\n');
  }
}

/* -------------------------------- the films -------------------------------- */

/** All of the same length, so that a place in one is there in each. The four are one file under four names. */
const FILMS = ['Rig Alpha', 'Rig Bravo', 'Rig Charlie', 'Rig Delta'];
const FILM_MINUTES = 40;
const TWO_COPIES = 'Rig Echo';
/** For `speed`: a minute each of what a device's figure is another one for (deviceSpeed.ts speedFactors). */
const KINDS = { hd: 'Rig Foxtrot', hd40: 'Rig Golf', hd50: 'Rig Hotel', hdHdr: 'Rig India', uhd: 'Rig Juliett', uhdHdr: 'Rig Kilo' };
/** Those that the checks need which are asked for (main). */
const titles = [];
/** Goes up when the films are made another way, so that a folder of --films that was made before is made again. */
const FILMS_VERSION = 2;

/** Vibe takes a film for HDR only by these marks, and some converters leave them out of the file they write. */
function checkHdr(file) {
  const [picture] = JSON.parse(run(converter('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_transfer,color_primaries', '-of', 'json', file])).streams;
  for (const [field, wanted] of [['color_transfer', 'smpte2084'], ['color_primaries', 'bt2020']]) {
    if (picture[field] !== wanted) throw new Error(`${path.basename(file)} has no HDR mark (${field} ${picture[field] ?? 'unknown'})`);
  }
}

const HD = '1920x1080';
const UHD = '3840x2160';
const hdr = (mbits) => ['-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-preset', 'ultrafast', '-b:v', `${mbits}M`, '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc',
  '-x265-params', 'log-level=error:keyint=48:hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400'];
/** The shipped converter keeps the encoder's colour options only when the pictures it is given say the same. */
const HDR_MARKS = 'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc';

const makeFilms = (folder) => makeOnce(converter, folder, 'made.txt', `Films for scripts/conversion-rig.mjs, version ${FILMS_VERSION}. Test pictures, nothing else.\n`, (film, file) => {
  film(FILM_MINUTES, file(FILMS[0]), HD, 8, h264('ultrafast', 12, 14), surround);
  for (const title of FILMS.slice(1)) sameFilm(file(FILMS[0]), file(title));
  film(5, file(TWO_COPIES, ' - 2160p'), UHD, 4, hdr(25), surround, HDR_MARKS);
  checkHdr(file(TWO_COPIES, ' - 2160p'));
  film(5, file(TWO_COPIES, ' - 1080p'), HD, 4, h264('ultrafast', 12, 14), ['-c:a', 'aac', '-ac', '2', '-b:a', '192k']);
});

/** In the way of the pictures with which a device is tested (speedTest.ts speedPictures), so that the kind is what makes the difference. */
const makeKinds = (folder) => makeOnce(converter, folder, 'made-speed.txt', 'Films for "scripts/conversion-rig.mjs speed", version 1. Test pictures, nothing else.\n', (film, file) => {
  film(1, file(KINDS.hd), HD, 8, h264('faster', 10, 20), surround);
  film(1, file(KINDS.hd40), HD, 16, h264('faster', 40, 60), surround);
  film(1, file(KINDS.hd50), HD, 8, h264('faster', 15, 30), surround, '', 50);
  film(1, file(KINDS.hdHdr), HD, 16, hdr(12), surround, HDR_MARKS);
  film(1, file(KINDS.uhd), UHD, 16, ['-pix_fmt', 'yuv420p', '-c:v', 'libx265', '-preset', 'ultrafast', '-b:v', '40M', '-x265-params', 'log-level=error:keyint=48'], surround);
  film(1, file(KINDS.uhdHdr), UHD, 16, hdr(40), surround, HDR_MARKS);
  for (const title of [KINDS.hdHdr, KINDS.uhdHdr]) checkHdr(file(title));
});

/* -------------------------------- processes -------------------------------- */

/** The converters that write into this folder: { pid, args, still }. `still`: it is stopped by a signal (null: can't be seen here). */
function converters(folder) {
  let all = [];
  if (LINUX) {
    for (const pid of pids()) {
      try {
        all.push({ pid, args: fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' '), still: stat(pid)?.state === 'T' });
      } catch { /* it has just ended */ }
    }
  } else if (WINDOWS) {
    const list = run('powershell', ['-NoProfile', '-Command', 'ConvertTo-Json @(Get-CimInstance Win32_Process -Filter "Name=\'ffmpeg.exe\'" | Select-Object ProcessId, CommandLine)']);
    all = JSON.parse(list || '[]').map((p) => ({ pid: p.ProcessId, args: p.CommandLine ?? '', still: null }));
  } else {
    all = run('ps', ['-axww', '-o', 'pid=,state=,args=']).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: Number(m[1]), args: m[3], still: m[2].startsWith('T') }));
  }
  return all.filter((p) => p.pid !== process.pid && / -f hls /.test(p.args) && p.args.includes(folder));
}
const convertsPicture = (p) => / -c:v (?!copy)\S+/.test(p.args);

/** CPU seconds that a server and its converters have used so far. null: can't be seen here. */
function cpuUsed(pid) {
  const own = LINUX && stat(pid);
  if (!own) return null;
  const children = pids().map(stat).filter((s) => s?.parent === pid);
  return { server: own.cpu, converters: own.ended + sum(children.map((c) => c.cpu + c.ended)) };
}
const cpuOfMachine = () => sum(os.cpus().map(({ times }) => times.user + times.nice + times.sys + times.irq)) / 1000;

/* -------------------------------- the server -------------------------------- */

/** What is started and made here, to be ended and removed whatever happens. */
const work = path.resolve(options.work ?? fs.mkdtempSync(path.join(os.tmpdir(), 'conversion-rig-')));
const films = path.resolve(options.films ?? path.join(work, 'films'));
const ADMIN = { username: 'admin', password: 'conversion-rig-1' };

class Server extends FilmServer {
  /** Starts one that knows the films. `preset`: its speed setting. `test`: for VIBE_CONVERSION_TEST. `converter`: in place of its own. */
  static async start({ preset = 'veryfast', test = [], converter: slow = null } = {}) {
    const s = new Server();
    if (options.server) {
      s.base = options.server.replace(/\/$/, '');
      s.account = { username: options.user, password: options.password };
      s.transcodes = options.transcodes && path.resolve(options.transcodes);
      await s.meet();
      return s;
    }
    s.account = ADMIN;
    const words = [...(options.keys ? ['keys'] : []), ...(options.signals ? ['signals'] : []), ...(options.test?.split(',') ?? []), ...test];
    s.words = words.join(',');
    await s.launch(program(), {
      data: path.join(work, 'data'), transcodes: path.join(work, 'transcodes'), log: path.join(work, 'server.log'),
      env: { ...cleanEnv(), ...(slow ? { VIBE_FFMPEG: slow } : {}), ...(words.length ? { VIBE_CONVERSION_TEST: s.words } : {}) },
      onLine: (line) => s.note(line),
      onDeath: (e) => (halt.why = e),
    });
    try {
      // One that doesn't read this (before 1.0.57) would be measured as it is, and the result would say otherwise.
      if (words.length && !s.lines(/VIBE_CONVERSION_TEST=/).length) throw new Error(`this server doesn't know VIBE_CONVERSION_TEST=${s.words}: that takes 1.0.57 or later`);
      await s.setUp(preset);
      await s.meet();
      return s;
    } catch (e) {
      // Nobody else knows it yet, and the next check begins with the same data.
      await s.stop();
      throw e;
    }
  }

  signIn(device) {
    return super.signIn(device, `Conversion rig, ${device}`);
  }

  /** The first time: an administrator and a library with the films. Always: the settings that are measured. */
  async setUp(preset) {
    const { setupRequired: isNew } = await this.call('GET', '/system/info', undefined, {});
    if (isNew) await this.call('POST', '/setup', { serverName: 'Conversion rig', ...ADMIN }, {});
    this.headers = await this.signIn('rig-admin');
    await this.call('PUT', '/settings', { transcoding: { mode: 'basic', hwAccel: 'none', targets: [], maxConcurrent: 8, preset }, updates: { autoCheck: false, autoInstall: false }, trickplay: { enabled: false } });
    if (!isNew) return;
    await this.addFilms('Conversion rig', films, titles.length);
  }

  async meet() {
    this.headers ??= await this.signIn('rig-admin');
    this.version = (await this.call('GET', '/system/info')).version;
    const { items } = await this.call('GET', '/items?type=movie&search=Rig&limit=100').then((r) => (r.items.length ? r : this.call('GET', '/items?type=movie&limit=100')));
    for (const { title, id } of items) this.items[title] = id;
    const missing = titles.filter((t) => !this.items[t]);
    if (missing.length) throw new Error(`The server has no ${missing.join(', ')}: add the folder of --films as a library first`);
  }

  /** What is still there after every player has been closed. */
  async leftovers() {
    if (!this.transcodes) return null;
    const left = () => ({ converters: converters(this.transcodes).length, folders: this.folders().length });
    await until(() => !left().converters && !left().folders, 10, 'gone').catch(() => {});
    return left();
  }
}

/* -------------------------------- the checks -------------------------------- */

const minutes = (usual) => Number(options.minutes ?? usual);
const longest = (list) => round(Math.max(0, ...list) / 1000, 2);
const errorsOf = (players) => players.flatMap((p) => p.errors.map((e) => `${p.name}, ${e.at} s: ${e.what}`));

/** Runs a part of a check on a server of its own, and says what was left behind. */
async function withServer(how, use) {
  const server = await Server.start(how);
  const players = [];
  const play = async (name, title, o = {}, from = 0) => {
    const p = new Player(server, name, o);
    players.push(p);
    await p.play(title, from);
    return p;
  };
  try {
    const result = await use(server, play);
    await Promise.all(players.map((p) => p.close()));
    const again = players.flatMap((p) => p.askedAgain.map((a) => ({ who: p.name, ...a })));
    return { ...result, errors: errorsOf(players), ...(again.length ? { askedAgain: again } : {}), left: await server.leftovers() };
  } finally {
    await Promise.all(players.map((p) => p.close().catch(() => {})));
    await server.stop();
  }
}
const nothingLeft = (r) => !r.left || (!r.left.converters && !r.left.folders);
const clean = (r) => !r.errors.length && nothingLeft(r);

/** The steps that the log tells of, and how the film did before and after the first of them. */
function stepsOf(server, player, since) {
  const steps = server.lines(/: (faster setting from part|picture lowered to|smaller picture \(|faster setting from the next film)/, since).map((l) => ({ at: round((l.at - since) / 1000), what: l.text.replace(/^.*Conversion \S+: /, '') }));
  const all = player.stops();
  const after = steps.length ? player.stops(since + steps[0].at * 1000) : null;
  return { steps, stopsBefore: after ? { stops: all.stops - after.stops, seconds: round(all.seconds - after.seconds) } : all, stopsAfter: after };
}
const smallerSteps = (r) => r.steps.filter((s) => /picture/.test(s.what)).length;

/** Watches the converters of a server: what each run was, and when one stood still. */
function watchConverters(server) {
  const runs = new Map();
  const stood = [];
  const look = () => {
    const now = Date.now();
    for (const { pid, args, still } of converters(server.transcodes)) {
      const id = args.match(/seg%d/) && path.basename(path.dirname(args.match(/-hls_segment_filename (.*?seg%d\.\w+)/)[1]));
      const run = runs.get(pid) ?? { id, from: Number(args.match(/-start_number (\d+)/)[1]), at: now, still: false };
      if (still && !run.still) stood.push({ id, at: now });
      run.still = still;
      runs.set(pid, run);
    }
  };
  const timer = setInterval(look, LINUX ? 100 : 1000);
  return {
    /** What was seen that no line of the log explains. */
    unexplained() {
      clearInterval(timer);
      const near = (at, l) => Math.abs(l.at - at) < 2000;
      return [
        ...[...runs.values()].filter((r) => !server.log.some((l) => near(r.at, l) && l.text.includes(`Conversion ${r.id}: run from part ${r.from}`))).map((r) => `a run of ${r.id} from part ${r.from}`),
        ...stood.filter((s) => !server.log.some((l) => near(s.at, l) && (l.text.includes(`Conversion ${s.id}: paused`) || l.text.includes(`Room: ${s.id} is held`)))).map((s) => `${s.id} stood still`),
      ];
    },
    seen: () => ({ runs: runs.size, stoodStill: LINUX && !options.keys ? stood.length : null }), // (a pause by key can't be seen from outside)
  };
}

/** Three viewers who watch, and one who (`skips`) skips to somewhere else every 5 s. */
async function besideSkipper(test, skips, length) {
  return withServer({ test }, async (server, play) => {
    const others = [];
    for (const [i, title] of FILMS.slice(0, 3).entries()) {
      others.push(await play(`viewer ${i + 1}`, title, { kbps: 4000 }));
      await others[i].goingOn();
    }
    // Until then none of them could make room (16 s).
    const ahead = () => others.map((o) => Math.round(o.madeFrom(Math.floor((o.position + o.inHand()) / PART_S)) * PART_S));
    const waited = server.transcodes && until(() => ahead().every((s) => s >= 20), 240, 'the others').catch(() => say('too slow for the others to get 20 s ahead'));
    await (waited ?? wait(60));
    const othersAheadS = server.transcodes ? ahead() : null;
    const p = await play('skipper', FILMS[3], { kbps: 4000 });
    await p.goingOn();
    const since = Date.now();
    const end = performance.now() + length * 60_000;
    let to = 0;
    while (performance.now() < end) {
      if (!skips) await wait(5);
      else {
        to = (to + 437) % (FILM_MINUTES * 60 - 60);
        await Promise.all([p.skip(to, 5), wait(5)]);
      }
    }
    p.settle(true);
    const stops = others.map((o) => o.stops(since));
    const skipped = p.waits.filter((w) => w.why === 'skip');
    const waits = skipped.map((w) => w.ms);
    return {
      othersAheadS, others: { stops: sum(stops.map((s) => s.stops)), seconds: round(sum(stops.map((s) => s.seconds))), each: stops },
      skipper: skips ? { skips: waits.length, medianS: round(waits.toSorted((a, b) => a - b)[waits.length >> 1] / 1000, 2), longestS: longest(waits), noPictureIn5s: skipped.filter((w) => w.open).length } : p.stops(since),
      held: server.child ? server.lines(/Room: \S+ is held/, since).length : null, steps: server.child ? server.lines(/faster setting from part|picture lowered/).length : null,
    };
  });
}

/** One film alone with a slow converter. `preset`: the server's own; with superfast there is no faster setting left. */
async function slowFilm(speed, preset, length) {
  const slow = new SlowConverter(work);
  slow.set(speed, preset === 'superfast');
  return withServer({ preset, converter: slow.file }, async (server, play) => {
    const since = Date.now();
    const p = await play('viewer', FILMS[0], { kbps: 8000 });
    await wait(length * 60);
    return { setting: preset, minutes: length, watchedS: round(p.watched), firstS: p.firstS(), ...stepsOf(server, p, since) };
  });
}
const settings = () => (options.setting ? [options.setting] : ['veryfast', 'superfast']);

/**
 * What `speed` says of films by how many `times` as fast as their figures they were. A device whose figure is too high gets films that then stutter, so one that
 * is much slower fails. Where it is too low films only go elsewhere until some have shown better: that is named and no more, but beyond 1.6 something
 * must be wrong with the figure.
 */
function judgeFigures(films) {
  const those = (are) => films.filter(({ times }) => are(times)).map(({ device, film, times }) => `${device}, ${film}: ${times} times its figure`);
  return { wrong: those((times) => times < 0.75 || times > 1.6), faster: those((times) => times > 1.25 && times <= 1.6) };
}

const checks = {
  async start() {
    const must = options.keys ? 3.5 : 2.5;
    const result = await withServer({}, async (server, play) => {
      const alone = await play('last', FILMS[3], { kbps: 8000 });
      const aloneS = round((await alone.goingOn()) / 1000, 2);
      await alone.close();
      await server.leftovers();
      const others = [];
      for (const [i, title] of FILMS.slice(0, 3).entries()) {
        const p = await play(`viewer ${i + 1}`, title, { kbps: 8000, parts: 1 });
        await p.goingOn();
        await p.pause();
        others.push(p);
      }
      // Five more than it has asked for: 20 s.
      await until(() => others.every((p) => p.madeFrom(1) >= 5), 120, 'three films that are 20 s ahead');
      const ahead = others.map((p) => p.madeFrom(1) * PART_S);
      const p = await play('last', FILMS[3], { kbps: 8000 });
      return { firstS: round((await p.goingOn()) / 1000, 2), aloneS, othersAheadS: ahead, held: server.child ? server.lines(/Room: \S+ is held/).length : null };
    });
    return { must: `the first part in under ${must} s`, ok: result.firstS < must && clean(result), ...result };
  },

  async skip() {
    const PER_FILM = 4;
    const result = await withServer({}, async (server, play) => {
      const seen = { ahead: [], back: [], toLast: [], edge: [], near: [] };
      const players = [];
      let p = null;
      /** Skips to a place that the player doesn't hold, and that is (`made`) or isn't converted: elsewhere nobody would wait for anything. */
      const skip = async (kind, place, made = false) => {
        const part = Math.floor(place / PART_S);
        if (!p.dead && (p.inHand(place) || p.made().has(part) !== made)) throw new Error(`the skip "${kind}" would say nothing: the player has part ${part} already, or it ${made ? 'isn\'t converted yet' : 'is converted'}`);
        seen[kind].push(round((await p.skip(place, 120)) / 1000, 2));
      };
      const rounds = Number(options.rounds ?? 10);
      for (let i = 0; i < rounds && !p?.dead; i++) {
        if (i % PER_FILM === 0) {
          await p?.close();
          players.push((p = await play('viewer', FILMS[(i / PER_FILM) % FILMS.length], { kbps: 8000 })));
          await p.goingOn();
          await p.watch(4);
        }
        // So far from the last round that nothing is converted there: after that one's three minutes a fast converter goes on
        // to three minutes ahead of what the player holds.
        const place = 260 + (i % PER_FILM) * 500;
        await skip('ahead', place);
        const first = place / PART_S;
        await until(() => p.madeFrom(first) >= 45 || p.dead, 240, 'three minutes that are converted');
        // Long enough there for the converter to get to where the three minutes begin.
        await skip('back', place - 20);
        await p.watch(12);
        await skip('toLast', (first + p.madeFrom(first) - 1) * PART_S + 0.5, true);
        // Over the edge of what was converted before, with whatever it takes to get there.
        const before = p.waits.length;
        await p.watch(9);
        seen.edge.push(longest(p.waits.slice(before).map((w) => w.ms)));
        // As far beyond the part that is being made as the server still waits for instead of beginning there.
        const here = Math.floor(p.position / PART_S);
        await skip('near', (here + p.madeFrom(here) + 3) * PART_S);
        say(`round ${i + 1}: ${Object.entries(seen).map(([kind, all]) => `${kind} ${all.at(-1)}`).join(', ')}`);
      }
      const { edge, ...skips } = seen;
      const waits = players.flatMap((one) => one.waits.slice(1));
      return {
        rounds: edge.length, longestS: longest(waits.map((w) => w.ms)), skips: sum(Object.values(skips).map((all) => all.length)), over5s: waits.filter((w) => w.ms > 5000).length, stops: waits.filter((w) => w.why === 'stop').length,
        ...Object.fromEntries(Object.entries(seen).map(([kind, all]) => [`${kind}S`, all])), runs: server.lines(/: run from part/).length || null,
      };
    });
    return { must: 'no wait over 5 s, no errors', ok: result.longestS <= 5 && clean(result), ...result };
  },

  async copy() {
    const result = await withServer({}, async (server, play) => {
      const before = server.child && cpuUsed(server.child.pid);
      const p = await play('viewer', TWO_COPIES);
      let pictures = 0;
      const end = performance.now() + 30_000;
      while (performance.now() < end) {
        if (server.transcodes) pictures = Math.max(pictures, converters(server.transcodes).filter(convertsPicture).length);
        await wait(0.5);
      }
      const after = server.child && cpuUsed(server.child.pid);
      return { method: p.info.method, pictures: server.transcodes ? pictures : null, converterCpuS: before && round(after.converters - before.converters), firstS: p.firstS(), ...p.stops() };
    });
    return { must: 'no picture is converted', ok: result.method !== 'transcode' && !result.pictures && clean(result), ...result };
  },

  async skipper() {
    if (options.server) return { must: null, ok: null, room: await besideSkipper([], true, minutes(5)) };
    say('nobody skips: whether this machine can carry four films');
    const calm = await besideSkipper(['no-room'], false, Math.min(2, minutes(5)));
    if (calm.others.stops || calm.skipper.stops) return { must: 'four films play without a stop', ok: false, why: 'too slow for this check', calm };
    const without = [];
    const room = [];
    for (let i = 0; i < Number(options.pairs ?? 1); i++) {
      // In turn, and the other way round every second time: a machine is faster and slower from minute to minute.
      for (const makes of i % 2 ? [true, false] : [false, true]) {
        say(`one skips, the others ${makes ? 'make room' : 'don\'t make room'}`);
        (makes ? room : without).push(await besideSkipper(makes ? [] : ['no-room'], true, minutes(5)));
      }
    }
    const stood = (list) => round(sum(list.map((r) => r.others.seconds)));
    // When nobody was ever held, it says nothing about making room.
    const ok = room.some((r) => r.held) ? stood(room) <= stood(without) && [...without, ...room].every(clean) : null;
    return { must: 'the others stop no longer than without making room', ok, othersStoodS: { without: stood(without), room: stood(room) }, calm, without, room };
  },

  async 'encoder-105'() {
    const runs = [];
    for (const preset of settings()) runs.push(await slowFilm(1.05, preset, minutes(10)));
    return { must: 'never a smaller picture', ok: runs.every((r) => !smallerSteps(r) && clean(r)), runs };
  },

  async 'encoder-09'() {
    const runs = [];
    for (const preset of settings()) runs.push(await slowFilm(0.9, preset, minutes(10)));
    const good = (r) => r.stopsAfter?.stops <= 1 && clean(r) && smallerSteps(r) === (NO_FASTER.includes(r.setting) ? 1 : 0);
    return { must: 'at most one more stop after the first step; without the faster setting exactly one smaller picture', ok: runs.every(good), runs };
  },

  async remember() {
    const preset = options.setting ?? 'superfast';
    const slow = new SlowConverter(work);
    slow.set(0.9, preset === 'superfast');
    const result = await withServer({ preset, converter: slow.file }, async (server, play) => {
      const seen = [];
      const watch = async (what, title, seconds) => {
        const since = Date.now();
        const p = await play('viewer', title, options.auto ? { auto: true } : { kbps: 8000 });
        await p.goingOn();
        // The size it begins with: in Auto the first in the list, else the converter's.
        const now = async () => (await server.call('GET', '/sessions')).find((s) => s.id === p.session)?.transcodeInfo;
        const height = async () => (options.auto ? p.levels[p.level].height : (await now())?.height) ?? null;
        const begins = await height();
        await wait(seconds);
        const { steps, stopsBefore } = stepsOf(server, p, since);
        const { stops, seconds: stood } = p.stops();
        const back = server.lines(/plenty to spare/, since).map((l) => `after ${round((l.at - since) / 1000)} s: ${l.text.replace(/^.*plenty to spare/, 'plenty to spare')}`);
        seen.push({ what, firstS: p.firstS(), begins, ends: await height(), steps, stops, seconds: stood, ...(options.auto ? { changes: p.changes } : {}), ...(steps.length ? { stopsBefore } : {}), notes: (await now())?.notes ?? [], why: p.info.reasons ?? [], ...(back.length ? { back } : {}) });
        say(JSON.stringify(seen.at(-1)));
        await p.close();
        await server.leftovers();
      };
      // In Auto the app leaves 1080p by itself, and the server learns from that. Four minutes show whether it tries that size again:
      // 1.0.58 and before did so about 50 s after each way down, and stood still again.
      await watch('first film', FILMS[0], options.auto ? 240 : 120);
      await watch('second film', FILMS[1], 60);
      await watch('third film', FILMS[2], 60);
      slow.set(null);
      await watch('fourth film, the converter is fast again', FILMS[3], 180);
      await watch('fifth film', FILMS[0], 30);
      return { films: seen };
    });
    const [first, second, third, , last] = result.films;
    const stepped = (f) => f.steps.length > 0;
    return {
      must: 'the first film steps down, the next two begin there without a stop or a step, and when the converter is fast again the picture gets its size back',
      setting: preset, auto: !!options.auto, ok: stepped(first) && ![second, third].some((f) => stepped(f) || f.stops) && last.begins >= first.begins && clean(result), ...result,
    };
  },

  async together() {
    const result = await withServer({}, async (server, play) => {
      const seen = server.transcodes && server.child ? watchConverters(server) : null;
      const calm = await play('1080p', FILMS[0], { kbps: 8000 });
      await calm.goingOn();
      const skipping = await play('skipper', FILMS[1], { kbps: 4000 });
      await skipping.goingOn();
      const since = Date.now();
      const end = performance.now() + minutes(5) * 60_000;
      const starts = [];
      const skips = async () => {
        for (let to = 0; performance.now() < end;) {
          to = (to + 437) % (FILM_MINUTES * 60 - 60);
          await skipping.skip(to, 30);
          await wait(8);
        }
      };
      const films = async () => {
        while (performance.now() < end) {
          const p = await play('starter', FILMS[2 + (starts.length % 2)], { kbps: 1500 }, (starts.length * 300) % 2000);
          starts.push(await p.goingOn(30));
          await wait(15);
          await p.close();
          await wait(2);
        }
      };
      await Promise.all([skips(), films()]);
      const waits = skipping.waits.filter((w) => w.why === 'skip').map((w) => w.ms);
      const why = {};
      for (const { text } of server.lines(/run from part|: paused after|: goes on after|is held for|is let go|ended the run|faster setting|picture lowered/, since)) {
        const what = text.match(/run from part .*\((.*)\)$/)?.[1] ?? text.match(/paused|goes on|is held|is let go|ended the run|faster setting|picture lowered/)[0];
        why[what] = (why[what] ?? 0) + 1;
      }
      return {
        calm: calm.stops(since), skips: waits.length, longestSkipS: longest(waits), skipsOver5s: waits.filter((ms) => ms > 5000).length, starts: starts.length, longestStartS: longest(starts), log: server.child ? why : null,
        converters: seen?.seen() ?? null, unexplained: seen?.unexplained() ?? null, warnings: server.child ? server.lines(/^\[(WARN|ERROR)\]/, since).map((l) => l.text.slice(0, 200)) : null,
      };
    });
    return { must: 'no error, nothing left after closing, a line in the log for every run and pause', ok: clean(result) && (result.unexplained ? !result.unexplained.length : null), ...result };
  },

  async ending() {
    if (WINDOWS) throw new Error('on Windows this script can only end the server at once, without its own clearing up: this check can\'t be made there');
    const server = await Server.start();
    try {
      const p = await new Player(server, 'viewer', { kbps: 4000 }).play(FILMS[0]);
      await p.goingOn();
      await p.pause();
      // It pauses by itself when it is three minutes ahead.
      const paused = await until(() => converters(server.transcodes).some((c) => c.still) || server.lines(/: paused after/).length > 0, 240, 'a converter that is paused').then(() => true, () => false);
      const converting = converters(server.transcodes).length;
      const begun = performance.now();
      await server.stop();
      const seconds = round((performance.now() - begun) / 1000, 2);
      const left = await server.leftovers();
      p.closed = true;
      return { must: 'no converter and no folder is left', ok: paused && !left.converters && !left.folders, paused, converting, stoppedInS: seconds, left, errors: p.errors };
    } finally {
      await server.stop();
    }
  },

  async speed() {
    /** `height`: of the picture that is made. `processor`: that alone has speed settings. */
    const kinds = [
      { film: 'Full HD', title: KINDS.hd },
      { film: 'Full HD, faster setting', title: KINDS.hd, preset: 'superfast', processor: true },
      { film: 'Full HD to 720p', title: KINDS.hd, height: 720 },
      { film: 'Full HD, 40 Mbit/s', title: KINDS.hd40 },
      { film: 'Full HD, 50 pictures/s', title: KINDS.hd50 },
      { film: 'Full HD in HDR', title: KINDS.hdHdr },
      { film: '4K to Full HD', title: KINDS.uhd },
      { film: '4K HDR to Full HD', title: KINDS.uhdHdr },
      { film: '4K HDR to 720p', title: KINDS.uhdHdr, height: 720 },
      { film: '4K HDR to 4K', title: KINDS.uhdHdr, height: 2160 },
    ];
    const KBPS = { 720: 4000, 1080: 8000, 2160: 20_000 };
    // (Nothing is to help a film that is slow, nor a player to wait for it: it asks for no part.)
    const result = await withServer({ test: ['no-keep-up'] }, async (server, play) => {
      /** Everything goes to this device, by its figures: only then the server measures them, and says what they are. */
      const only = ({ hwAccel, deviceKey, device, gpuIndex, qsvApi }, preset = 'veryfast') => server.call('PUT', '/settings', { transcoding: {
        mode: 'advanced', balancing: 'automatic', softwareFallback: false, preset, targets: [{ id: 'rig', enabled: true, hwAccel, deviceKey, vaapiDevice: device, gpuIndex, qsvApi }],
      } });
      if (!(await server.call('GET', '/admin/transcoding/load')).balancings?.includes('automatic')) throw new Error('this server doesn\'t measure yet how fast its devices are');
      await only({ hwAccel: 'none' });
      await server.call('POST', '/admin/transcoding/detect');
      say('the hardware test is over; the speed tests begin within a minute');
      const measured = ({ hwAccel, speed, toneMapping }) => speed && (hwAccel === 'none' || !toneMapping.path || speed.hdr4k !== undefined);
      const methods = await until(async () => {
        const { report } = await server.call('GET', '/admin/transcoding/detect');
        const all = report.methods.filter((m) => m.works);
        return all.length && all.every(measured) && all;
      }, 1200, 'the speed tests');
      // (One that failed leaves null. The server then goes by what it assumes of any such device, which says nothing about this one.)
      const failed = methods.flatMap(({ deviceName, hwAccel, speed }) => ['fullHd', 'hdr4k'].filter((film) => speed[film] === null).map((film) => `${deviceName}, ${hwAccel}, ${film}`));
      if (failed.length) throw new Error(`a speed test gave no figure (${failed.join('; ')}): ${server.lines(/^\[WARN\].*can't be measured/).map(({ text }) => text).join('; ')}`);
      const seen = [];
      for (const m of methods) {
        for (const { film, title, preset, processor, height = 1080 } of kinds) {
          if (processor && m.hwAccel !== 'none') continue;
          await only(m, preset);
          const since = Date.now();
          const p = await play('viewer', title, { kbps: KBPS[height], height, parts: 0 });
          const made = await server.madeInOneGo(since, p.info, film, 900);
          await p.close();
          await server.leftovers();
          const { device, ...how } = made;
          seen.push({ device, method: m.hwAccel, film, ...how });
          say(JSON.stringify(seen.at(-1)));
        }
      }
      return { tests: methods.map(({ deviceName, hwAccel, speed }) => ({ device: deviceName, method: hwAccel, ...speed })), films: seen };
    });
    const { wrong, faster } = judgeFigures(result.films);
    return { must: 'no film slower than three quarters of its figure, and none more than 1.6 times as fast', ok: !wrong.length && clean(result), wrong, faster, ...result };
  },
};

/* ------------------------------------- */

async function main() {
  if (options.help || !positionals.length) return console.log(HELP);
  const names = positionals.includes('all') ? Object.keys(checks) : positionals;
  const unknown = names.filter((n) => !checks[n]);
  if (unknown.length) throw new Error(`There is no check ${unknown.join(', ')}. Checks: ${Object.keys(checks).join(', ')}, all`);
  const own = names.filter((n) => !['start', 'skip', 'copy', 'skipper', 'together'].includes(n));
  if (options.server && (own.length || options.keys || options.signals || options.test)) throw new Error(`Only with a server that this script starts itself: ${[...own, options.keys && '--keys', options.signals && '--signals', options.test && '--test'].filter(Boolean).join(', ')}`);
  if (options.keys && !(await knowsKeys())) throw new Error(`${converter('ffmpeg')} can't be paused with keys: use the one that comes with Vibe (--ffmpeg)`);
  fs.mkdirSync(work, { recursive: true });
  const [others, speed] = [names.some((n) => n !== 'speed'), names.includes('speed')];
  titles.push(...(others ? [...FILMS, TWO_COPIES] : []), ...(speed ? Object.values(KINDS) : []));
  if (!options.server) {
    program();
    fs.mkdirSync(films, { recursive: true });
    if (others) makeFilms(films);
    if (speed) makeKinds(films);
  }
  for (const name of names) {
    if (halt.forGood) return;
    say(`${name}: begins`);
    const begun = performance.now();
    const at = new Date().toISOString();
    const machine = cpuOfMachine();
    const me = process.cpuUsage();
    /** By process id. Looked at often, since a server that has ended can't be asked any more. */
    const ours = {};
    const counting = LINUX && !options.server ? setInterval(() => {
      for (const { child: { pid } } of running) {
        const used = cpuUsed(pid);
        if (used) ours[pid] = used.server + used.converters;
      }
    }, 500) : null;
    let result;
    try {
      result = await checks[name]();
    } catch (e) {
      result = { ok: false, failed: e.message };
      if (!halt.forGood) halt.why = null;
    }
    clearInterval(counting);
    const seconds = (performance.now() - begun) / 1000;
    if (!result.ok && result.ok !== null) process.exitCode = 1;
    const { user, system } = process.cpuUsage(me);
    const busyElsewhere = counting && round(Math.max(0, cpuOfMachine() - machine - (user + system) / 1e6 - sum(Object.values(ours))) / seconds, 2);
    console.log(JSON.stringify({ check: name, root: options.server ?? path.basename(root), test: [options.keys && 'keys', options.signals && 'signals', options.test].filter(Boolean).join(','), at, tookS: Math.round(seconds), busyElsewhere, ...result }));
  }
}

await runScript(main, () => {
  if (!options.work) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
});
