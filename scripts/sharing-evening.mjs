#!/usr/bin/env node
/**
 * One evening of films with three computers: a real server without a graphics card and two real workers by command, "Garage PC" and "Attic PC". Each has a
 * processor core of its own, as separate computers have, and the players have the fourth. Between the server and Attic PC stands a go-between that is that
 * computer's line. The films have 360 lines, so that one core makes them several times as fast as they play.
 *
 * First each computer measures how fast it is, and then makes one film alone, until that has corrected its figure: for such small films the speed test says
 * far too little. Then come ten films, one after the other and five at once, the way the web app plays them, with skips, a pause in Admin, a line that
 * slows down to half and a computer that is shut down and comes back. At the end the line is as fast as before, each computer makes one film alone once more,
 * and nothing may be left.
 *
 * What happens goes to the error output, and at the end one JSON verdict to the output: each criterion with what was measured and its limit. One that
 * could not be judged isn't met. The exit code is 1 when one isn't met.
 *
 * It runs what lies in server/dist, takes under 8 minutes, and needs a quiet machine: every figure is about time. So it waits for one before it begins, at most
 * for two minutes; the verdict says how long that was, and whether it was quiet then (`machine`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Conversions, figuresHold, keptToLimit, lineFigures, nothingLeft, noticedSlower, quietMachine } from './lib/evening.mjs';
import { h264, makeOnce, run, sameFilm, surround } from './lib/films.mjs';
import { GoBetween } from './lib/goBetween.mjs';
import { errorsOf, FilmServer, Player } from './lib/player.mjs';
import { cleanEnv, convertersOf, findProgram, halt, round, runScript, say, startWorker, until, wait } from './lib/programs.mjs';

const USAGE = `npm run build && node scripts/sharing-evening.mjs [options]

Options
  --ffmpeg <folder>   where ffmpeg and ffprobe are (default: those of MEDIAMAX_FFMPEG, else build/ffmpeg, else the installed ones)
  --work <folder>     keep the logs and films in a new folder in here (default: a temporary folder, removed at the end)
  --help`;

const { values: options } = readOptions();
function readOptions() {
  try {
    return parseArgs({ options: { ffmpeg: { type: 'string' }, work: { type: 'string' }, help: { type: 'boolean' } } });
  } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`);
    process.exit(1);
  }
}

/* -------------------------------- the limits -------------------------------- */

/** No picture stops for longer than the longest start of the evening took, and so many seconds more. */
const LONGER_THAN_A_START_S = 2;
/**
 * A skip may take so many seconds more than that: on a computer with four films it takes one to two seconds longer than a start there. (The film has to be
 * opened at another place, and nobody has enough in hand to make room.)
 */
const SKIP_LONGER_S = 2;
/**
 * So many films this server may convert at once. Only films that are playing may come on top of that, and new ones of a device that has a place here. With two it
 * would never have to say no: while a computer is away the other one takes three of the five films comfortably.
 */
const AT_ONCE_HERE = 1;
/** With half its speed the line has at most this part of the lowest figure from before. (Seen in eleven evenings: 0.52 to 0.65 times.) */
const SLOWER_LINE = 0.75;
/** So long the line stays as fast as it is until films have shown how fast that is, which they do while they wait for it. */
const LINE_SHOWN_WITHIN_S = 30;
/** A film alone is no further from its computer's figure than this part of it: what the rule of who gets a film counts on (server/src/services/share.ts). */
const FIGURES_WITHIN = 0.25;
/** After every film is over: so long until no converter, file or connection may be left. */
const GONE_WITHIN_S = 10;
/**
 * So much more memory than after the first films a program may have at the end, after a rest of at most `REST_S`. What JavaScript has goes up and down by about
 * 20 MB; the films of the evening are some hundred. Garage PC's is another program from the moment on when it is there again, and is held against what that has
 * then. (What its first one had grown by when it was shut down, in the first half minute of the evening, nobody sees.)
 */
const MORE_MEMORY_MB = 50;
const REST_S = 60;
const WHOLE_EVENING_S = 480;

/**
 * What the evening has to show. `judge` adds what was measured and whether that is within the limit. Nothing is added to a criterion that the evening didn't get
 * to: it isn't met.
 */
const criteria = {
  errors: { limit: 'none at any player' },
  stops: { limit: `none longer than the longest start and ${LONGER_THAN_A_START_S} s more` },
  skips: { limit: `at least one, and each answered within the longest start and ${LONGER_THAN_A_START_S + SKIP_LONGER_S} s more` },
  moves: { limit: 'at least one film left Garage PC when it was shut down, and one when it was paused' },
  serverLimit: { limit: `${AT_ONCE_HERE} at once on this server, above that only films that were playing (playingAbove) and new ones of a device that had a place there (placeHereAbove); and another new film that found it full` },
  slowLine: { limit: `the line to Attic PC counts for at most ${SLOWER_LINE} times the lowest figure that films had shown of it before` },
  figures: { limit: `each film alone at the computer that was asked for it (device), ${1 - FIGURES_WITHIN} to ${1 + FIGURES_WITHIN} times that one's figure and, but for Attic PC, what it had to spare (toSpare)` },
  leftOver: { limit: `nothing within ${GONE_WITHIN_S} s, but for one connection of each worker` },
  memory: { limit: `at most ${MORE_MEMORY_MB} MB more than after the first films; at Garage PC than right after it came back, for that is another program` },
  time: { limit: `under ${WHOLE_EVENING_S} s` },
};
const judge = (name, ok, measured) => Object.assign(criteria[name], { ok, measured });
/** The same for what a judge in lib/evening.mjs has said. */
const judged = (name, { ok, ...measured }) => judge(name, ok, measured);

/* -------------------------------- the films -------------------------------- */

/** Source and picture are 360 lines high; the player's connection carries less than the film has, so its picture is converted. */
const FILM_MBITS = 1.5;
const PLAYER_KBPS = 700;
/** The sound included, in both. */
const SOUND_MBITS = 0.448;
/** The first ones have to be longer than what corrects a figure upwards (deviceSpeed.ts figureLimits), and nobody gets to the end of one in the evening. */
const LONG_MINUTES = 10;
/** The last ones are made to the end. (Long enough for a figure: from ten seconds to the next a core of a shared machine is up to a quarter faster or slower.) */
const SHORT_MINUTES = 4;
const numbered = (name, n) => Array.from({ length: n }, (_, i) => `${name} ${i + 1}`);
const FIRST_FILMS = numbered('First Film', 3);
const EVENING_FILMS = numbered('Evening Film', 10);
const LAST_FILMS = numbered('Last Film', 3);
/**
 * What the line to Attic PC carries each way, in bytes a second. A film alone there needs up to 7 times its bitrate: so the line never holds it up, but at half
 * its speed it does.
 */
const LINE_BYTES = ((FILM_MBITS + SOUND_MBITS) * 1e6 / 8) * 8;

function makeFilms(folder) {
  makeOnce(program.converter, folder, 'made.txt', 'Films for scripts/sharing-evening.mjs', (film, file) => {
    // (With the noise of the pictures by which a device is tested: speedTest.ts speedPictures.)
    for (const [minutes, [first, ...others]] of [[LONG_MINUTES, [...FIRST_FILMS, ...EVENING_FILMS]], [SHORT_MINUTES, LAST_FILMS]]) {
      film(minutes, file(first), '640x360', 8, h264('faster', FILM_MBITS, 2 * FILM_MBITS), surround);
      for (const other of others) sameFilm(file(first), file(other));
    }
  });
}

/* ------------------------------ the computers ------------------------------ */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** No proxy: everything here talks to this computer only. */
const env = cleanEnv(/_proxy$/i);
const ADMIN = { username: 'admin', password: 'sharing-evening-1' };

let program;
let work;
/** The processor cores for the server, Garage PC, Attic PC and the players. */
let cores;

/** A program that has this core alone. (It is the program itself that gets the signals: taskset is gone when it has begun.) */
const onCore = (core) => ({ ...program, command: 'taskset', before: ['-c', String(core), program.command, ...program.before] });

/** Those that this script may use. */
function coresHere() {
  const [, list] = fs.readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(\S+)$/m);
  return list.split(',').flatMap((range) => {
    const [from, to = from] = range.split('-').map(Number);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
}

/** A computer that converts. `device`: how its processor is called in the log (deviceSpeed.ts filmShows), `workerId`: null is this server. */
class Computer {
  /** What its program has written, line by line. */
  said = [];

  constructor(name, workerId) {
    Object.assign(this, { name, workerId, device: `${workerId ? `worker:${workerId}` : 'local'}:cpu` });
  }

  /** In MB: what its program has in memory. */
  memory() {
    return Number(fs.readFileSync(`/proc/${this.program.child.pid}/status`, 'utf8').match(/^VmRSS:\s+(\d+) kB$/m)[1]) / 1024;
  }

  /** The speed test has said how fast it is, or that it can't. (Then it counts by what is assumed of any processor.) */
  hasMeasured() {
    return this.said.some((line) => /The speed of .* with a Full HD film (is|can't be measured)/.test(line));
  }
}

class Worker extends Computer {
  constructor({ worker, key }, core, port) {
    super(worker.name, worker.id);
    Object.assign(this, { key, core, port, folder: path.join(work, worker.name) });
  }

  async start() {
    this.program = startWorker(onCore(this.core), {
      port: this.port, key: this.key, data: this.folder, env, name: this.name, log: path.join(work, `${this.name}.log`), onLine: (line) => this.said.push(line),
      onDeath: (e) => (halt.why = e),
    });
    await until(async () => (await server.call('GET', '/admin/workers')).find((w) => w.id === this.workerId).online, 60, `the connection of ${this.name}`);
  }
}

/** The server, and which computer has each conversion, by its log. */
class Server extends FilmServer {
  conversions = new Conversions({ computerOf, here: HERE, converters: () => convertersOf(this.program) });

  static async start() {
    const it = new Server();
    it.account = ADMIN;
    await it.launch(onCore(cores[0]), {
      data: path.join(work, 'data'), transcodes: path.join(work, 'transcodes'), env, log: path.join(work, 'server.log'), onLine: (line) => it.note(line),
      onDeath: (e) => (halt.why = e), ownGroup: true,
    });
    return it;
  }

  note(line) {
    super.note(line);
    here?.said.push(line);
    this.conversions.note(line);
  }

  /** Films go to this computer alone. */
  only({ workerId }) {
    const target = { id: 'only', enabled: true, hwAccel: 'none', ...(workerId ? { workerId } : {}) };
    return this.settings({ mode: 'advanced', balancing: 'automatic', softwareFallback: false, targets: [target] });
  }

  /** As most people have it: Basic mode, and whoever may help does. */
  everybody() {
    return this.settings({ mode: 'basic', targets: [] });
  }

  settings(transcoding) {
    return this.call('PUT', '/settings', { transcoding: { hwAccel: 'none', maxConcurrent: AT_ONCE_HERE, ...transcoding } });
  }
}

/** The connections that a process has now, each by its two ports. */
function connectionsOf(pid) {
  const its = new Set(fs.readdirSync(`/proc/${pid}/fd`).map((fd) => {
    try {
      return fs.readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/)?.[1];
    } catch {
      return null; // it has just been closed
    }
  }));
  const port = (address) => parseInt(address.split(':')[1], 16);
  const LISTENS = '0A';
  // (Without IPv6 there is only the first of the two.)
  const lists = ['tcp', 'tcp6'].map((kind) => `/proc/${pid}/net/${kind}`).filter((file) => fs.existsSync(file));
  return lists.flatMap((file) => fs.readFileSync(file, 'utf8').trim().split('\n').slice(1)).map((line) => line.trim().split(/\s+/))
    .filter((f) => f[3] !== LISTENS && its.has(f[9])).map((f) => ({ own: port(f[1]), other: port(f[2]) }));
}

const HERE = 'this server';
/** Whose a device is, by its name in the log: a worker's have its name in front, this server's have none. */
const computerOf = (device) => [garage, attic].find((worker) => device.startsWith(`${worker?.name} `))?.name ?? HERE;

let server;
let line;
/** This server, Garage PC and Attic PC, as computers that convert. */
let here;
let garage;
let attic;
let computers = [];

/** Starts all three. Comes when each has measured how fast it is, and the lines to the two workers are known. */
async function startAll(films) {
  server = await Server.start();
  here = new Computer(HERE, null);
  here.program = server.program;
  await server.setUp('Evening');
  await server.everybody();
  const titles = [...FIRST_FILMS, ...EVENING_FILMS, ...LAST_FILMS];
  await server.addFilms('Films', films, titles.length);
  await server.meet();
  // (All of them now: what a sign-in leaves in the server's memory has nothing to do with films.)
  for (let i = 1; i <= AT_ONCE; i++) devices.push(await server.signIn(`tv-${i}`));
  const tested = server.call('POST', '/admin/transcoding/detect');

  line = new GoBetween(server.port, LINE_BYTES, { together: true });
  await line.listen();
  const pair = async (name, core, port) => new Worker(await server.call('POST', '/admin/workers', { name }), core, port);
  garage = await pair('Garage PC', cores[1], server.port);
  attic = await pair('Attic PC', cores[2], line.port);
  computers = [here, garage, attic];
  for (const worker of [garage, attic]) {
    await worker.start();
    await server.call('PATCH', `/admin/workers/${worker.workerId}`, { use: 'auto' });
    // (Each line is tested 20 s after its worker has come. One at a time: a second one in that moment would wait for a minute.)
    if (worker === garage) await wait(5);
  }
  await tested;
  say('Every computer measures how fast it is, a minute after its start');
  await until(() => computers.every((c) => c.hasMeasured()) && [garage, attic].every((w) => lineFiguresOf(w).length), 200, 'the speed tests');
}

/** What the server has gone by for the line to a worker until now (lineFigures). */
const lineFiguresOf = ({ name }) => lineFigures(server.log, name);

/* -------------------------------- the evening -------------------------------- */

/** So many watch at the same time, each at a device of their own. Whoever comes later takes the one that has just become free. */
const AT_ONCE = 5;
/** What each device has got when it signed in. */
const devices = [];
/** Every player that there has been. */
const players = [];
/** Those of the evening, in the order in which they come. */
const viewers = [];
/** Each skip: { viewer, s, answered, from, to }. */
const skipped = [];
/** What became of the films at Garage PC each time that it couldn't have them any more: { left, stayed }. */
const moved = {};
/** What the program of each computer had in memory after the first films, in MB; that of Garage PC when it was there again. */
let memoryWas;
/** What the server has counted on for the line to Attic PC while that was as fast as ever (lineFigures). */
let lineWas;

function newPlayer(name, device, how) {
  const p = new Player(server, name, { kbps: PLAYER_KBPS, headers: devices[device], ...how });
  players.push(p);
  return p;
}

/** Plays one of these films on each computer, for a player that takes every part as soon as it is there. `begun`: hears of each at once. */
async function onePerComputer(titles, begun = () => {}) {
  const theirs = [];
  for (const [i, computer] of computers.entries()) {
    await server.only(computer);
    const since = Date.now();
    const p = newPlayer(titles[i], i, { hand: Infinity });
    theirs.push(p);
    await p.play(titles[i]);
    begun(computer, p, since);
  }
  await server.everybody();
  return theirs;
}

/** What films have shown of this computer since then, and by that its figure, as the log says it. (All films here are of one kind, and that has one figure.) */
const shownBy = ({ device }, since = 0) => server.lines(/A film shows .* counts now/, since).filter(({ text }) => text.includes(` at ${device},`));

/** One film alone on each computer, all at the same time, until it has corrected its figure. */
async function firstFilms() {
  const since = Date.now();
  const theirs = await onePerComputer(FIRST_FILMS);
  const shown = (computer) => shownBy(computer, since)[0];
  await until(() => computers.every(shown), 200, 'three films that correct the figures');
  for (const c of computers) say(`${c.name}: ${shown(c).text.replace(/^.*A film/, 'a film')}`);
  await Promise.all(theirs.map((p) => p.close()));
  server.conversions.end();
}

/**
 * The same again, to the end of the films: how fast each was made (`shown`), and by whom (`device`), against the figure that the computer that was `asked` for it
 * has after the evening. `toSpare`: what the server went by when it gave the film there. (Attic PC has less of that than its figure: the line still counts as
 * slow as it was, until films wait for it again.)
 */
async function lastFilms() {
  // (Else it is the line that says how fast the film is made there, and not the computer.)
  line.bytesPerSecond = LINE_BYTES;
  const made = [];
  const begun = (computer, p, since) => {
    const figure = Number(shownBy(computer).at(-1).text.match(/([\d.]+)x counts now/)[1]);
    made.push(server.madeInOneGo(since, p.info, `the last film of ${computer.name}`, 120)
      .then(({ device, figure: toSpare, shown }) => ({ asked: computer.name, device: computerOf(device), figure, toSpare, shown, times: round(shown / figure, 2) })));
  };
  const theirs = await onePerComputer(LAST_FILMS, begun);
  const figures = await Promise.all(made);
  await Promise.all(theirs.map((p) => p.close()));
  return figures;
}

const watching = () => viewers.filter((v) => !v.closed);
const placeOf = (v) => server.conversions.places.get(v.conversion);
const watchingAt = ({ name }) => watching().filter((v) => placeOf(v) === name);
/** For what may take too long: then it is as it is. */
const unlessHalted = (e) => {
  if (halt.why) throw e;
};

async function comes() {
  const n = viewers.length;
  const v = newPlayer(`viewer ${n + 1}`, n % AT_ONCE);
  viewers.push(v);
  const before = server.conversions.choices.length;
  await v.play(EVENING_FILMS[n]);
  v.conversion = (await until(() => server.conversions.choices.slice(before).find((c) => !c.from), 10, 'who gets the film')).id;
  await v.goingOn(60);
  say(`${v.name} comes: a picture after ${v.firstS()} s, from ${placeOf(v)}; ${watching().length} watch`);
}

/** Whoever has watched for longest goes, and somebody else comes. */
async function changes() {
  const [v] = watching();
  await v.close();
  server.conversions.end(v.conversion);
  say(`${v.name} goes`);
  await comes();
}

/** Five minutes ahead: nothing is made there yet. */
async function skips(v) {
  const from = placeOf(v);
  const s = round((await v.skip(v.position + 300, 60)) / 1000, 2);
  skipped.push({ viewer: v.name, s, answered: !v.standing, from, to: placeOf(v) });
  say(`${v.name} skips: a picture after ${s} s, from ${placeOf(v)}${from === placeOf(v) ? '' : `, no longer from ${from}`}`);
}

/** Something happens to Garage PC, so that its films have to go. Comes when it has none any more, or after half a minute, with what became of them (`moved`). */
async function garageIs(what, happens) {
  await until(() => watchingAt(garage).length, 5, `a film at ${garage.name}`);
  say(`${garage.name} is ${what}`);
  const before = server.conversions.choices.length;
  await happens();
  await until(() => !watchingAt(garage).length, 30, 'gone').catch(unlessHalted);
  const [left, stayed] = [server.conversions.choices.slice(before).filter(({ from, to }) => from === garage.name && to !== from).length, watchingAt(garage).length];
  say(`Films that have left it: ${left}, that are still there: ${stayed}`);
  return { left, stayed };
}

const pause = (paused) => server.call('PATCH', `/admin/workers/${garage.workerId}`, { paused });

/**
 * While Garage PC is away Attic PC has four films, and one core makes them only a little faster than they play. Whoever skips when Garage PC is back can go on
 * there.
 */
async function evening() {
  for (let i = 0; i < AT_ONCE; i++) {
    await comes();
    await wait(2);
  }
  await skips(viewers[0]);
  await skips(viewers[2]);

  moved.afterShutDown = await garageIs('shut down', () => garage.program.stop());
  await changes();
  await wait(10);
  await garage.start();
  memoryWas[garage.name] = memoryNow()[garage.name];
  say(`${garage.name} is there again`);
  await skips(viewers[3]);
  await changes();
  await wait(5);

  moved.afterPause = await garageIs('paused in Admin', () => pause(true));
  await changes();
  await wait(10);
  await pause(false);
  say(`${garage.name} goes on`);
  await skips(viewers[5]);
  await changes();
  await wait(5);

  // (Last, when nobody has to go to Attic PC any more: at half its speed the line would carry four films only just.)
  await until(() => lineFiguresOf(attic).some(({ byFilms }) => byFilms), LINE_SHOWN_WITHIN_S, 'a figure of the line from films').catch(unlessHalted);
  lineWas = lineFiguresOf(attic);
  line.bytesPerSecond /= 2;
  say(`The line to ${attic.name} carries half as much from now on (the server counts on ${lineWas.at(-1).mbps} Mbit/s)`);
  await changes();
  await skips(viewers[7]);
  await skips(viewers[9]);
  // (The figure of a line goes by the last ten times that it was looked at, every five seconds: lineTiming in server/src/services/workers/line.ts.)
  await wait(60);
}

/* -------------------------------- the verdict -------------------------------- */

/** `choices`: those of the evening. `most`: so many conversions this server had at once, by the converters that were there. */
function judgeEvening(choices, most) {
  const starts = viewers.map((v) => v.firstS());
  const longestStartS = Math.max(...starts);
  const stops = viewers.flatMap((v) => v.waits.filter(({ why }) => why === 'stop').map(({ ms }) => ({ viewer: v.name, s: round(ms / 1000, 2) })));
  const longestS = Math.max(0, ...stops.map(({ s }) => s));
  judge('stops', !starts.includes(null) && longestS <= longestStartS + LONGER_THAN_A_START_S, { longestS, longestStartS, starts, stops });
  const skipWithinS = longestStartS + LONGER_THAN_A_START_S + SKIP_LONGER_S;
  judge('skips', skipped.length > 0 && skipped.every(({ s, answered }) => answered && s <= skipWithinS), { longestS: Math.max(...skipped.map(({ s }) => s)), longestStartS, all: skipped });
  judge('moves', Object.values(moved).every(({ left }) => left > 0), moved);

  judged('serverLimit', keptToLimit(choices, HERE, most, AT_ONCE_HERE));
  judged('slowLine', noticedSlower(lineWas, lineFiguresOf(attic).at(-1).mbps, SLOWER_LINE));
}

/** What is still there of the films. */
function leftOver() {
  const [mine, its] = [connectionsOf(process.pid), connectionsOf(server.program.child.pid)];
  const own = new Set(mine.filter((c) => c.other === server.port).map((c) => c.own));
  const ofEach = (count) => Object.fromEntries(computers.map((c) => [c.name, count(c)]));
  return {
    converters: ofEach((c) => convertersOf(c.program).length),
    // (A worker's converters work in this folder of its own.)
    files: ofEach((c) => (c === here ? server.folders() : fs.readdirSync(path.join(c.folder, 'worker-jobs'))).length),
    // (This script asks the server things, and keeps those connections a while. The go-between's to the server count as the line.)
    connections: {
      ...Object.fromEntries([garage, attic].map((w) => [w.name, connectionsOf(w.program.child.pid).length])),
      'this server': its.filter((c) => !own.has(c.other)).length, 'the line to Attic PC': line.lines.size,
    },
  };
}

const memoryNow = () => Object.fromEntries(computers.map((c) => [c.name, Math.round(c.memory())]));

/** The least that each program has had in memory within so many seconds, or until `enough`. */
async function restingMemory(seconds, enough = () => false) {
  const least = memoryNow();
  await until(() => {
    const now = memoryNow();
    for (const name of Object.keys(least)) least[name] = Math.min(least[name], now[name]);
    return enough(least);
  }, seconds, 'resting').catch(unlessHalted);
  return least;
}

async function main() {
  if (options.help) return console.log(USAGE);
  if (process.platform !== 'linux') throw new Error('This script gives each computer a processor core of its own and looks through /proc, so it runs on Linux only');
  cores = coresHere();
  if (cores.length < 4) throw new Error(`This script needs 4 processor cores, one for each computer and one for the players, and may use ${cores.length}`);
  const asked = process.env.MEDIAMAX_FFMPEG;
  program = findProgram(root, options.ffmpeg ?? (asked && path.dirname(asked)));
  const machine = await quietMachine();
  if (!machine.quiet) say(`After ${machine.waitedS} s other programs still use ${machine.othersPercent} % of the processor: the evening begins all the same, and its figures can be wrong`);
  const begun = performance.now();
  const passed = () => Math.round((performance.now() - begun) / 1000);
  if (options.work) fs.mkdirSync(options.work, { recursive: true });
  work = fs.mkdtempSync(path.join(path.resolve(options.work ?? os.tmpdir()), 'sharing-evening-'));
  const films = path.join(work, 'films');
  makeFilms(films);
  run('taskset', ['-a', '-c', '-p', String(cores[3]), String(process.pid)]);

  let failed = null;
  try {
    await startAll(films);
    say(`${passed()} s: one film alone on each computer`);
    await firstFilms();
    memoryWas = await restingMemory(5);

    say(`${passed()} s: the evening begins`);
    const first = server.conversions.choices.length;
    let most = 0;
    const counting = setInterval(() => (most = Math.max(most, convertersOf(server.program).length)), 200);
    try {
      await evening();
    } finally {
      clearInterval(counting);
      await Promise.all(viewers.map((v) => v.close()));
    }
    judgeEvening(server.conversions.choices.slice(first), most);

    say(`${passed()} s: one film alone on each computer again`);
    const figures = await lastFilms();
    judge('figures', figures.length === computers.length && figuresHold(figures, FIGURES_WITHIN, attic.name), figures);

    await until(() => nothingLeft(leftOver()), GONE_WITHIN_S, 'gone').catch(() => {});
    const left = leftOver();
    judge('leftOver', nothingLeft(left), left);
    const isBack = (now) => Object.entries(now).every(([name, mb]) => mb <= memoryWas[name] + MORE_MEMORY_MB);
    const memoryIs = await restingMemory(REST_S, isBack);
    judge('memory', isBack(memoryIs), { beforeMb: memoryWas, afterMb: memoryIs });
  } catch (e) {
    failed = e.message;
  }
  line?.close();
  const errors = errorsOf(players);
  if (viewers.length) judge('errors', !errors.length, errors);
  judge('time', passed() < WHOLE_EVENING_S, passed());
  const ok = !failed && Object.values(criteria).every((c) => c.ok);
  if (!ok) process.exitCode = 1;
  const all = Object.fromEntries(Object.entries(criteria).map(([name, c]) => [name, { ok: false, measured: 'not judged', ...c }]));
  const seen = viewers.map((v) => ({ viewer: v.name, startS: v.firstS(), from: server.conversions.choices.filter((c) => c.id === v.conversion).map((c) => c.to) }));
  console.log(JSON.stringify({ ok, ...(failed ? { failed } : {}), tookS: passed(), machine, criteria: all, viewers: seen }));
}

await runScript(main, () => {
  if (work && !options.work) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
});
