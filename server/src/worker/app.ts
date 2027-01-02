/**
 * Vibe Worker, the program for another PC, once packaged.ts has settled where it is and what it was started as. It runs once on a computer. So first comes the
 * lock, and only then the parts: as they load they already open its log and its database.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { HwDetectReport } from '@mediamax/shared';
import type { About } from '../services/workers/protocol.js';
import type { Follower } from './follow.js';
import type { Guest } from './guest.js';
import type { PairedServer } from './identity.js';
import type { Joining } from './joining.js';
import type { LoadSample } from './load.js';
import type { LinkNow, ServerAddress, WhyNot, WorkerProgram } from './main.js';
import { folders, how, refuse, trial } from './packaged.js';
import type { CardsThere, KeptPage, PageParts, Pairing } from './pageData.js';
import type { FoundServer, ServerSearch } from './search.js';
import type { WatchState } from './watch.js';
import type { PageAction, ServerProblem, WorkerPage } from './workerPage.js';

type Page = Awaited<ReturnType<typeof import('./page.js').startPage>>;
type Mode = NonNullable<WorkerPage['full']>['mode'];

/** What SQLite says when another one has the lock, when a database can only be read, and when it can't be opened. */
const [SQLITE_BUSY, SQLITE_READONLY, SQLITE_CANTOPEN] = [5, 8, 14];
/** SQLite's own number for an error, without the finer one that can be in it. null: it isn't SQLite's. */
const sqliteCode = (e: unknown) => ((e as { errcode?: number }).errcode ?? 0) & 0xff || null;

/**
 * packaged.ts has looked with a file of its own whether it can write into its folders. What is in there already can be closed to this account all the same, and
 * for an administrator Windows can let such a file through and no database. That is no other fault than there: it ends in the same way. Everything else is thrown.
 */
function refuseWhatIsClosed(e: unknown): never {
  const { code, path: at, message } = e as NodeJS.ErrnoException;
  const sqlite = sqliteCode(e);
  if (sqlite === SQLITE_READONLY || sqlite === SQLITE_CANTOPEN) refuse(`Vibe Worker can't use ${folders.settings}: ${message}`);
  if (at && (code === 'EACCES' || code === 'EPERM')) refuse(`Vibe Worker can't use ${at}: ${message}`);
  throw e;
}

/** How often it looks whether its FFmpeg is still there, and tries again what couldn't begin. */
const LOOK_MS = 60_000;
/** How often it looks at what only time changes. */
const TICK_MS = 1000;
/** The page is open for so long after somebody has last looked at it. */
const PAGE_OPEN_MS = 10_000;
/** For so long after the setup began a server can hear of this computer though nobody looks at the page. */
const QUIET_FOR_MS = 24 * 3_600_000;
/** Setup makes a key of that length. */
const PAGE_KEY_BYTES = 32;
/** What it keeps of its page (pageData.ts KeptPage), in its database. */
const PAGE_ROW = 'workerPage';

/**
 * The lock that says that it runs: a transaction on a file, which nobody else can begin meanwhile. The system lets go of it however this program ends, so nothing
 * stays behind that would keep the next one from starting. null: another one has it.
 */
function onlyOne(): DatabaseSync | null {
  const file = new DatabaseSync(path.join(folders.settings, 'running.db'), { timeout: 0 });
  try {
    // (In a file that can only be read a transaction begins without a lock and without a word. Only what it writes is refused.)
    file.exec('BEGIN EXCLUSIVE; PRAGMA user_version = 1');
    return file;
  } catch (e) {
    file.close();
    if (sqliteCode(e) === SQLITE_BUSY) return null;
    throw e;
  }
}

/**
 * Tries the graphics cards for whoever has started this, in its own account and session, and writes into this file what has come of it: { "cards": […] }
 * (hwdetect.ts tryCards). Code 0 also when a card fails, else 1. Whoever waits for the file finds it whole or not at all.
 */
async function testCards(file: string): Promise<void> {
  try {
    const { db } = await import('../db.js');
    try {
      const { tryCards } = await import('../services/hwdetect.js');
      const cards = await tryCards();
      fs.writeFileSync(`${file}.part`, JSON.stringify({ cards }));
      fs.renameSync(`${file}.part`, file);
    } finally {
      // (Windows keeps the folder of a database that is open.)
      db.raw.close();
    }
  } catch (e) {
    console.error(`The graphics cards could not be tested: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

/** The account in which this runs, as the system names it. null: it doesn't. */
function accountName(): string | null {
  try {
    return os.userInfo().username;
  } catch {
    return null;
  }
}

export async function startApp(): Promise<void> {
  if ('testCards' in how) return testCards(how.testCards);
  let lock: DatabaseSync | null;
  try {
    lock = onlyOne();
  } catch (e) {
    refuseWhatIsClosed(e);
  }
  if (!lock) {
    console.error('Vibe Worker already runs on this computer.');
    process.exitCode = 5;
    return;
  }
  // (Held here as well, or the lock would go as soon as the memory of what nobody uses any more is taken back.)
  process.on('exit', () => lock.close());

  await run(how.run, await loadParts().catch(refuseWhatIsClosed));
}

/** Every part, now that nobody else has its log and its database. */
async function loadParts() {
  const [{ config }, { logger }, main] = await Promise.all([import('../config.js'), import('../util/log.js'), import('./main.js'), import('../db.js')]);
  return {
    config, main, log: logger('worker'),
    settings: await import('../services/settings.js'),
    names: await import('../util/shownName.js'),
    ids: await import('../util/ids.js'),
    misc: await import('../util/misc.js'),
    hardware: await import('../services/hwdetect.js'),
    transcoder: await import('../services/transcoder.js'),
    speed: await import('../services/speedTest.js'),
    follow: await import('./follow.js'),
    guests: await import('./guest.js'),
    keys: await import('./identity.js'),
    joining: await import('./joining.js'),
    ways: await import('./link.js'),
    loads: await import('./load.js'),
    pages: await import('./page.js'),
    data: await import('./pageData.js'),
    searching: await import('./search.js'),
    updating: await import('./update.js'),
    watching: await import('./watch.js'),
  };
}

/** A program that goes to a server, and what finds that again. `id`: another one than this has to begin when anything of it is another. */
interface Going { id: string; follower: Follower; program: WorkerProgram }
/**
 * `anew`: it asks as another computer than it was (identity.ts renewIdentity). `isGone`: the last try where it was asked has shown that nobody answers there, or another
 * server than that one.
 */
type Asking = Pairing & { anew: boolean; isGone?: boolean };
/** Whom somebody wants to ask. */
type Target = Pick<Asking, 'server' | 'at' | 'anew'>;

/** The parts, wired to each other and to the page: what somebody presses there, what the server says, and what Windows says. */
async function run(started: Mode, parts: Awaited<ReturnType<typeof loadParts>>): Promise<void> {
  const { config, log, data, keys, searching, hardware, loads, watching } = parts;
  const { startWorker, workerTiming } = parts.main;
  const now = () => performance.now();
  const messageOf = (e: unknown) => (e as Error).message;
  const failed = new Set<string>();
  /** What can't be stored now: the program goes on with what it knows. (Some of it is tried again every second, and said once.) */
  const tryTo = (what: string, does: () => void) => {
    try {
      does();
      failed.delete(what);
    } catch (e) {
      if (!failed.has(what)) log.warn(`${what}: ${messageOf(e)}`);
      failed.add(what);
    }
  };

  if (process.platform === 'win32') parts.main.raiseToNormal();
  log.debug(`Its folders: ${JSON.stringify(folders)}`);

  const startId = parts.ids.newId();
  const hostname = os.hostname();
  const thisComputer = !!trial.thisComputer;
  let kept = data.readKept(parts.settings.getKv<unknown>(PAGE_ROW, null));
  /** (Stored first: what would be forgotten after a restart doesn't count before it either.) */
  const keep = (news: Partial<KeptPage>) => {
    const next = { ...kept, ...news };
    parts.settings.setKv(PAGE_ROW, { ...parts.misc.objectOr(parts.settings.getKv<unknown>(PAGE_ROW, null)), format: 1, ...next });
    kept = next;
  };
  const nameNow = () => kept.name || hostname;
  /** Setup leaves another word here each time that somebody has chosen there how this runs; an update leaves it as it is (vibe-worker-setup.ps1 Write-Chosen). null: there is none, or it can't be read now. */
  const chosenInSetup = () => {
    try {
      return fs.readFileSync(path.join(folders.program, 'chosen.txt'), 'utf8').trim() || null;
    } catch {
      return null;
    }
  };
  /** The other way to run is waited for, perhaps since before this start. */
  let choice = kept.mode === null || kept.mode === started ? null : parts.ids.newId();
  /** What somebody has chosen in setup since then counts, and nobody is asked for the other way any more. (Setup can be at it while this runs already.) */
  const lookAtSetup = () => {
    const its = kept.mode === null ? null : chosenInSetup();
    if (its === null || its === kept.chosen) return;
    tryTo('That somebody has chosen in setup how it runs could not be stored', () => {
      keep({ mode: null });
      choice = null;
    });
  };
  lookAtSetup();
  /** What the icon of the person at setup has said of the cards in its session. */
  let cardsThere: CardsThere | null = null;

  /** Its FFmpeg is there. */
  let complete = true;
  /** Nothing goes to a server any more: this program or the computer is about to end. */
  let ending = false;
  /** It is just leaving its server for good. */
  let forgetting = false;
  /** Setup is to end it for a newer version, and it has said goodbye for that. */
  let updating = false;
  /** Laid over each hello. `selfUpdate`: setup has made the task that updates (not where this program was only unpacked). */
  const says: { selfUpdate?: true } = {};
  /** Asks for that task as long as it wasn't found: Windows can have been too busy to answer. */
  const lookForTask = async () => {
    if (!says.selfUpdate && (await parts.updating.taskIsThere())) says.selfUpdate = true;
  };
  /** The first time. Only that one is waited for, so that the first line can already say it: Windows can take a minute. */
  let firstLook: Promise<void> | null = null;
  /** Whether the server that it left last has heard of that. */
  let left: { name: string; heard: boolean } | null = null;
  let pairing: Asking | null = null;
  let joins: { stop(): void } | null = null;
  /** How many pairings there were: after each one the line begins anew. */
  let pairings = 0;
  let going: Going | null = null;
  /** Where the last try of this line was refused, for as long as that is what has become of it: there the server is, whatever address is stored. */
  let refusedAt: ServerAddress | null = null;
  /** The server at the address that somebody has typed while none was paired. */
  let chosen: { server: FoundServer; text: string } | null = null;
  /** What somebody has typed. `url`: the paired server is there, by its own word, and the line is tried there. */
  let typed: { text: string; problem: ServerProblem | null; seen: string | null; url: string | null } | null = null;
  let about: About | null = null;
  /** The version of the paired server. */
  let version: string | null = null;
  /** Since when somebody waits for the hardware test, by the clock on the wall. */
  let testBegan: number | null = null;
  /** The computer is about to sleep: until then, by performance.now(), nothing that is found opens a line. */
  let asleepUntil = 0;

  /* ------------------------------ how the computer is used ------------------------------ */

  let lastWatched: WatchState | null = null;
  /** What the icons have said last of Remote Desktop: one Guest takes the place of another, which has heard nothing yet. */
  let overRemote: boolean | null = null;
  /** Who knows it while there is no program for a server. */
  let spare: Guest | null = null;
  const guest = (): Guest => {
    if (going) return going.program.guest;
    if (!spare) {
      spare = new parts.guests.Guest(() => {});
      if (lastWatched) spare.watched(lastWatched);
    }
    return spare;
  };

  let runIds: string[] = [];
  let lastEndedAt: number | null = null;
  /** Tells the program beside this one which converters there are, and whether they are to keep the computer awake. */
  const lookAtRuns = () => {
    const runs = going?.program.runs ?? [];
    const ids = runs.map(({ jobId }) => jobId);
    if (runIds.some((id) => !ids.includes(id))) lastEndedAt = now();
    runIds = ids;
    watch.awake(watching.keepsAwake(runs, lastEndedAt, now()));
    watch.films(runs.flatMap(({ pid }) => pid ?? []));
  };
  let sample: LoadSample | null = null;
  const lookAtLoad = (s: WatchState | null) => {
    // (What a test uses would look like others' work.)
    if (!s || going?.program.testing) {
      sample = null;
      return guest().load(null);
    }
    const { user, system } = process.cpuUsage();
    const { busy, threads } = parts.speed.cpuTimes;
    const next: LoadSample = { at: now(), busyMs: busy(), threads: threads(), ownMs: (user + system) / 1000, films: new Map(s.cpu) };
    const runs = going?.program.runs ?? [];
    guest().load(sample && loads.loadBetween(sample, next, (pid) => runs.some((r) => r.pid === pid && r.onCard)));
    sample = next;
  };

  /* ---------------------------------- the line ---------------------------------- */

  /*
   * What a pairing does to the server that is stored, step by step:
   *   asking, waiting   Nothing goes to the stored server.
   *   trying            The word may have been lost, so the line goes to the server that was asked. In there: that is the yes. Not known there: it has broken off.
   *   approved          The server that was asked is the stored one from now on, and the line goes there.
   *   all else          Nobody has said yes, so the stored server stays what it was, and the line goes to it again with the keys that this computer has there: by itself, for
   *                     it can be back any time, here or at another address. The page goes on showing the last word, until somebody presses something or the stored server
   *                     lets this computer in. Without a stored server the last word is all there is.
   */

  /** The server to which the line goes. (What was asked counts only while that is tried: a note of it can be left that couldn't be taken off.) */
  const itsServer = () => (pairing?.now.state === 'trying' ? keys.askedServer() : null) ?? keys.pairedServer();
  const wanted = (): string | null => {
    if (!complete || ending || updating || pairing?.now.state === 'asking' || pairing?.now.state === 'waiting') return null;
    const its = itsServer();
    return its && [pairings, its.id, its.key, keys.identity().publicKey].join(' ');
  };

  const storeAddress = (at: ServerAddress) => tryTo('The new address of the server could not be stored', () => {
    const asked = pairing?.now.state === 'trying' ? keys.askedServer() : null;
    const its = keys.pairedServer();
    if (asked) keys.noteAsked({ ...asked, at });
    else if (its) keys.keepServer({ ...its, at });
  });

  /** How a try has ended at the address that somebody has typed for the paired server. */
  const triedTyped = (url: string, how: 'in' | 'refused' | 'unreachable') => {
    if (how === 'in') typed = null;
    if (!typed || typed.url !== url) return;
    const link = going?.program.link;
    if (how === 'unreachable') typed.problem = 'nothing';
    else if (link?.state !== 'refused') typed.problem = null;
    else if (link.why === 'otherAddress') [typed.seen, typed.problem] = [link.says ?? '', null];
    // (All else the line itself says.)
    else if (!(typed.problem = data.lineProblem(link.why))) typed = null;
  };

  /** The line has tried the address at which a server was asked: whether that one is still there. */
  const triedAsked = (url: string, how: 'in' | 'refused' | 'unreachable') => {
    if (pairing?.at.url !== url) return;
    const link = going?.program.link;
    if (how !== 'refused' || link?.state !== 'refused' || link.why !== 'changed') pairing.isGone = how === 'unreachable';
    // (The line looks for the key that is stored. The server that was asked can have another one, and then this says nothing of it. Before it has shown a code its key
    // isn't known here, and only where the paired server is stored that is the one that was meant.)
    else if (pairing.key === null ? url === keys.pairedServer()?.at.url : pairing.key === itsServer()?.key) pairing.isGone = true;
  };

  let saidOfLink: string | null = null;
  /** It isn't let in again before somebody does something. Nothing else in the log says what to do. */
  const sayRefusal = (link: LinkNow) => {
    if (link.state === 'connected') saidOfLink = null;
    if (link.state !== 'refused' || !data.asksAnew(link) || link.why === saidOfLink) return;
    saidOfLink = link.why;
    const name = itsServer()?.name ?? 'The server';
    const what: Partial<Record<WhyNot, string>> = {
      removed: `${name} doesn't let this computer help any more: an administrator has removed it.`,
      unknown: `${name} doesn't know this computer.`,
      changed: `What answers at the address of ${name} has another key, so it may be another server.`,
      taken: `Another computer has the line to ${name}, with the same pairing as this one.`,
    };
    log.warn(`${what[link.why]} It helps again when somebody presses "Ask again" on the page of Vibe Worker and an administrator approves that.`);
  };

  let refusedVersion = false;
  /** The two don't understand each other. Which one is too old only its version says. */
  const lookUpVersion = (link: LinkNow) => {
    const is = link.state === 'refused' && link.why === 'version';
    const its = keys.pairedServer();
    if (is && !refusedVersion && its) {
      searching.serverAt(its.at.url).then((s) => {
        version = s.version;
      }, () => {
        // (The next refusal asks again.)
        refusedVersion = false;
      });
    }
    refusedVersion = is;
  };

  const NOTE_STAYS = 'What was asked of the server can\'t be taken off what is stored';
  /** What was asked has no yes, and nobody can say any more what has become of it. */
  const giveUpAsked = () => {
    if (pairing?.now.state !== 'trying') return;
    log.info(`${pairing.server.name} has not approved what was asked of it before the line broke off`);
    Object.assign(pairing, { now: { state: 'brokenOff' }, since: Date.now() });
    // (The stored server can be the one that was asked, and then its line would stay as refused as it is.)
    pairings++;
    tryTo(NOTE_STAYS, keys.forgetAsked);
    settle();
  };
  const lookAtAsked = () => {
    const link = going?.program.link;
    if (pairing && !isRunning(pairing) && link?.state === 'connected') {
      log.info(`${itsServer()?.name ?? 'The server'} has let this computer in again`);
      endPairing();
    }
    if (pairing?.now.state !== 'trying') return;
    const asked = keys.askedServer();
    if (link?.state === 'connected' && asked) {
      const { until: _until, keys: _keys, ...server } = asked;
      // (What can't be stored is tried again at the next look.)
      tryTo('The server that has approved this computer could not be stored', () => {
        keys.keepServer(server);
        pairing = null;
        log.info(`${server.name} has approved this computer`);
      });
    } else if (!asked) giveUpAsked();
    else if (link?.state === 'refused' && (link.why === 'unknown' || link.why === 'removed')) giveUpAsked();
  };

  const onChanged = () => {
    const link = going?.program.link;
    if (link) {
      if (link.state !== 'connected') {
        // (A line has just ended. A server that comes to a newer version ends it, too, and at the next one it wants to know.)
        if (about) void lookForTask();
        about = null;
      }
      lookAtAsked();
      // (While it is only tried whether it was approved, a no is no news.)
      if (pairing?.now.state !== 'trying') sayRefusal(link);
      lookUpVersion(link);
    }
    lookAtRuns();
  };

  const onAbout = (m: About) => {
    about = m;
    version = m.version;
    // (A server that has this version already asks for nothing, so it couldn't know that not all of it is here.)
    if (version === config.version && updates.failed === version) going?.program.say({ type: 'update.state', state: 'failed' });
    const [server, name] = [parts.names.shownName(m.server), parts.names.shownName(m.name)];
    const its = keys.pairedServer();
    tryTo('The names that the server says could not be stored', () => {
      if (its && server && server !== its.name) keys.keepServer({ ...its, name: server });
      if (name && name !== kept.name) keep({ name });
    });
  };

  const begin = async (id: string) => {
    const follower = parts.follow.followServer({
      paired: itsServer,
      keep: storeAddress,
      program: () => ({
        lostMs: going?.program.lostMs ?? null,
        tryNow: () => {
          if (now() >= asleepUntil) going?.program.tryNow();
        },
      }),
    });
    try {
      if (firstLook) void lookForTask();
      await (firstLook ??= lookForTask());
      const program = await startWorker({
        server: follower.server,
        // (By the time that somebody asks, the one that was asked can be the paired one.)
        way: parts.ways.provenWay(itsServer),
        tried: (at, how) => {
          follower.tried(at, how);
          refusedAt = how === 'refused' ? at : null;
          triedAsked(at.url, how);
          triedTyped(at.url, how);
        },
        says,
        changed: onChanged,
        hears: (m) => {
          if (m.type === 'about') onAbout(m);
          else if (m.type === 'update') updates.asked(m);
        },
      });
      going = { id, follower, program };
      spare?.close();
      spare = null;
      if (lastWatched) program.guest.watched(lastWatched);
      if (typed?.url) follower.typed({ url: typed.url, found: false, typed: typed.text });
    } catch (e) {
      follower.close();
      log.error(`The line to the server can't begin: ${messageOf(e)}`);
    }
  };
  const end = async (why?: Parameters<WorkerProgram['stop']>[0]) => {
    const was = going;
    if (!was) return;
    [going, about, saidOfLink, refusedAt] = [null, null, null, null];
    was.follower.close();
    await was.program.stop(why);
  };

  let settling = Promise.resolve();
  let [settles, unsettled] = [false, false];
  const settleAll = async () => {
    try {
      while (unsettled && !forgetting) {
        unsettled = false;
        const id = wanted();
        if (going && going.id !== id) {
          await end();
          unsettled = true;
        } else if (id && !going) {
          await begin(id);
          unsettled = wanted() !== id;
        }
      }
    } catch (e) {
      log.error(`The line to the server: ${messageOf(e)}`);
    } finally {
      settles = false;
    }
  };
  /** Sees to it that what goes to a server is what is wanted now. One step after the other: a program has ended before the next one begins. */
  const settle = () => {
    unsettled = true;
    if (settles) return;
    settles = true;
    settling = settleAll();
  };

  const updates = new parts.updating.Updates({
    serverVersion: () => version,
    stop: () => {
      updating = true;
      return end('update');
    },
    say: (state, message) => {
      going?.program.say({ type: 'update.state', state, ...(message ? { message } : {}) });
      if (state === 'installing' || !updating) return;
      // Nothing has come of the installation, so it goes on helping as it is.
      updating = false;
      settle();
    },
    busy: () => !!going?.program.runs.length,
  });

  /* --------------------------------- the pairing --------------------------------- */

  const isRunning = ({ now: { state } }: Pairing) => state === 'asking' || state === 'waiting' || state === 'trying';
  /** Whatever has become of it, nothing of it is left. */
  const endPairing = () => {
    if (!pairing) return;
    const was = joins;
    [pairing, joins] = [null, null];
    tryTo(NOTE_STAYS, () => {
      try {
        was?.stop();
      } finally {
        keys.forgetAsked();
      }
    });
  };
  const hears = (mine: Asking, says: Joining) => {
    if (pairing !== mine) return;
    const wasAsking = mine.now.state === 'asking';
    Object.assign(mine, { now: says, since: Date.now() });
    const asked = says.state === 'waiting' ? keys.askedServer() : null;
    // (Where the paired server was another one can answer: whoever looks for its Admin has to know which one it is.)
    if (asked) Object.assign(mine, { server: data.storedServer(asked, asked.id === mine.server.id ? mine.server.version : null), key: asked.key });
    if (says.state === 'approved') {
      [pairing, joins, testBegan, version] = [null, null, null, null];
      log.info(`${mine.server.name} has approved this computer`);
    } else if (says.state === 'brokenOff' && keys.askedServer()) mine.now = { state: 'trying' };
    // (Once it had shown a code only the time is over, as when this computer was asleep. That says nothing of the server.)
    else if (says.state === 'brokenOff' ? wasAsking : says.state === 'refused' && says.why === 'another') mine.isGone = true;
    else if (says.state === 'refused' && !data.refusal(says.why)) log.warn(`${mine.server.name} doesn't let this computer ask, with a word that isn't known here: ${says.why}`);
    // (Before its line begins again: that is one of the computer that it was.)
    if (pairing && !isRunning(mine)) tryTo(NOTE_STAYS, keys.forgetAsked);
    settle();
  };
  const ask = ({ server, at, anew }: Target) => {
    // The page names this server, so only this one may answer. But where the paired one is stored it can have been set up anew, and has another id since then.
    const serverId = keys.pairedServer()?.at.url === at.url ? undefined : server.id;
    endPairing();
    pairings++;
    typed = null;
    const mine: Asking = { server: { ...server, checking: false, problem: null }, key: null, at, anew, now: { state: 'asking' }, since: Date.now() };
    pairing = mine;
    if (anew) keys.renewIdentity();
    // (The line to the paired server is over from here on.)
    settle();
    try {
      const its = parts.joining.join({ at, name: nameNow(), serverId }, (says) => hears(mine, says));
      if (pairing === mine) joins = its;
    } catch (e) {
      endPairing();
      settle();
      throw e;
    }
  };
  /** The paired server is asked anew, at this address. It stays the paired one until there is a yes. */
  const askPaired = (its: PairedServer, at: ServerAddress, anew: boolean) => ask({ server: data.storedServer({ ...its, at }, version), at, anew });

  /* --------------------------------- the search --------------------------------- */

  let search: { how: 'page' | 'quiet'; name: string; its: ServerSearch } | null = null;
  const lookAtSearch = () => {
    const wants = keys.pairedServer() || ending ? null
      : (page?.askedAgoMs() ?? Infinity) < PAGE_OPEN_MS ? 'page'
      : !pairing && kept.setupAt !== null && Math.abs(Date.now() - kept.setupAt) < QUIET_FOR_MS ? 'quiet' : null;
    const name = nameNow();
    if (search && search.how === wants && search.name === name) return;
    search?.its.stop();
    search = wants && { how: wants, name, its: searching.searchServers({ how: wants, name }) };
  };

  /* -------------------------------- the hardware -------------------------------- */

  let lastReport: HwDetectReport | null = null;
  /** (Without its FFmpeg none would count, and the stored one would be thrown away for that.) */
  const report = () => (complete ? (lastReport = parts.transcoder.getDetectReport(false)) : lastReport);

  /** `asked`: somebody has pressed it. */
  const testAgain = async (asked: boolean) => {
    look();
    settle();
    if (!complete) return;
    testBegan = Date.now();
    try {
      await hardware.detectHardware(undefined, { asked });
    } catch (e) {
      log.warn(`The hardware test failed: ${messageOf(e)}`);
    }
    hardware.lookAtSpeeds();
  };
  const lookAtTest = () => {
    if (!going || pairing || !complete) return;
    if (!data.isUntested(report())) {
      if (!hardware.hardwareTestRunning()) testBegan = null;
      return;
    }
    testBegan ??= Date.now();
    const again = data.testsAgain(source, Date.now());
    if (!again) return;
    if (again === 'all') return void testAgain(false);
    testBegan = Date.now();
    hardware.measureAgain(again);
    // (A card that couldn't be measured keeps its time.)
    hardware.lookAtSpeeds({ anew: false });
  };

  const look = () => {
    const there = fs.existsSync(config.ffmpeg);
    if (there === complete) return;
    complete = there;
    const name = path.basename(config.ffmpeg);
    if (there) log.info(`${name} is there again`);
    else log.error(`A part of Vibe Worker is missing (${name}). A virus scanner may have removed it. Run the setup program again.`);
  };

  /* ----------------------------------- the page ---------------------------------- */

  const stepNow = () => data.stepOf(kept, pairing, keys.pairedServer());
  const source: PageParts = {
    version: config.version, startId, hostname, thisComputer,
    started, kept: () => kept, mode: () => kept.mode ?? started, choice: () => choice, person: () => watch.person, guest,
    search: () => (search?.how === 'page' ? { sinceMs: search.its.since(), found: search.its.found() } : null),
    chosen: () => chosen?.server ?? null, typed: () => typed, pairing: () => pairing, paired: keys.pairedServer,
    program: () => going?.program ?? null, about: () => about, serverVersion: () => version,
    complete: () => complete, report, detecting: hardware.hardwareTestRunning, testBegan: () => testBegan,
    keptFromTest: (device) => {
      const its = report();
      return !!its && hardware.keptFromSpeedTest(its, device);
    },
    remote: () => hardware.remoteDesktop.now() === true, cardsThere: () => cardsThere, sleepAfterS: () => watch.sleepAfterS,
    left: () => left, updateFailed: () => updates.failed,
  };

  /** The computer is about to sleep: over once the goodbye is out. The line comes back when it is awake, or by itself when nobody says that. */
  const leaveForSleep = async (ms = workerTiming.asleepMs) => {
    asleepUntil = Math.max(asleepUntil, now() + ms);
    await going?.program.leave('sleep', ms);
  };
  /**
   * The icon of a session says how the computer is used there, and that it is about to sleep or to be shut down: in the background the program beside this one may not
   * hear of that. Every account may say so. So the line is only left for a while in both cases, for longer when it is shut down, and it comes back by itself.
   */
  const session = async (body: unknown) => {
    const report = data.readSession(body);
    if (report) {
      guest().report(report);
      overRemote = guest().remote;
    }
    if (report?.going) await leaveForSleep(report.going === 'shutdown' ? workerTiming.shutdownMs : undefined);
    return data.sessionAnswer(source);
  };

  const cards = (body: unknown) => {
    const works = data.readCards(body);
    if (works) cardsThere = data.cardsThere(works, report());
  };

  /** Somebody has typed where the server is. */
  const goTo = async (text: string) => {
    const mine: NonNullable<typeof typed> = { text, problem: null, seen: null, url: null };
    typed = mine;
    chosen = null;
    // (An address that was typed before counts no more.)
    going?.follower.typed(null);
    const found = await searching.serverAt(text).catch((e: unknown) => {
      if (e instanceof searching.AddressError) return e;
      // (Nobody asks there any more, whatever has gone wrong.)
      mine.problem = 'nothing';
      throw e;
    });
    // (Somebody has typed another one meanwhile, or gone on.)
    if (typed !== mine) return;
    if (found instanceof searching.AddressError) return void (mine.problem = data.ADDRESS_PROBLEMS[found.code] ?? 'nothing');
    const at: ServerAddress = { url: found.url, found: false, typed: text };
    const its = keys.pairedServer();
    const problem = data.problemOf(found, thisComputer) ?? (its && found.id !== its.id ? 'another' : null);
    if (pairing) {
      if (problem) return void (mine.problem = problem);
      if (its) return askPaired(its, at, pairing.anew);
      if (pairing.server.id === found.id) return ask({ server: data.seenServer(found, thisComputer), at, anew: pairing.anew });
      // It is another one, so that is for somebody to say.
      endPairing();
    }
    if (!its) {
      [chosen, typed] = [{ server: found, text }, null];
      return;
    }
    if (problem) return void (mine.problem = problem);
    mine.url = found.url;
    asleepUntil = 0;
    going?.follower.typed(at);
  };

  const connect = (key: unknown) => {
    const keyOf = (s: FoundServer) => data.seenServer(s, thisComputer).key;
    const byHand = chosen && keyOf(chosen.server) === key ? chosen : null;
    const server = byHand ? byHand.server : search?.its.found().find((s) => keyOf(s) === key);
    if (!server || server.state === 'checking' || data.problemOf(server, thisComputer)) return;
    ask({ server: data.seenServer(server, thisComputer), at: { url: server.url, found: !byHand, ...(byHand && { typed: byHand.text }) }, anew: false });
  };

  const goOn = () => {
    if (pairing?.now.state === 'otherAddress' && !pairing.at.found) {
      ask({ ...pairing, at: { ...pairing.at, agreed: true } });
    } else if (typed?.url && typed.seen !== null) {
      typed.seen = null;
      asleepUntil = 0;
      going?.follower.typed({ url: typed.url, found: false, agreed: true, typed: typed.text });
    }
  };
  const stop = () => {
    if (pairing) {
      if (pairing.now.state === 'otherAddress') chosen = null;
      typed = null;
      endPairing();
      settle();
    } else if (typed) {
      typed = null;
      going?.follower.typed(null);
    }
  };
  const askAgain = () => {
    // (By a second press none is begun anew.)
    if (pairing && isRunning(pairing)) return;
    const its = keys.pairedServer();
    const link = going?.program.link;
    const where = data.asksAgainAt(its && refusedAt && link ? data.refusedBy(link) : null, pairing && { typed: pairing.at.typed !== undefined, isGone: !!pairing.isGone });
    if (its && refusedAt && where === 'refused') {
      // (If that is where it has asked already, what somebody has typed and agreed to for it goes on counting.)
      const at = pairing?.at.url === refusedAt.url ? pairing.at : refusedAt;
      askPaired(its, at, (link?.state === 'refused' && link.why === 'taken') || !!pairing?.anew);
    } else if (pairing) ask(pairing);
  };

  const forget = async () => {
    const server = keys.pairedServer();
    if (!server || forgetting) return;
    [forgetting, left] = [true, null];
    try {
      endPairing();
      await settling;
      const was = going;
      [going, about, version, typed, chosen, testBegan, refusedAt] = [null, null, null, null, null, null, null];
      was?.follower.close();
      left = { name: server.name, heard: await parts.ways.leaveForGood(was?.program ?? null) };
      keep({ at: 'hardware', setupAt: Date.now() });
    } finally {
      forgetting = false;
      settle();
    }
  };

  const act = (what: PageAction, body: Record<string, unknown>): Promise<void> | void => {
    switch (what) {
      case 'name': return stepNow() === 'welcome' ? keep({ name: parts.names.shownName(body.name) || hostname }) : undefined;
      case 'search':
        if (stepNow() !== 'server') return;
        [chosen, typed] = [null, null];
        return search?.its.ask();
      case 'address': return stepNow() === 'welcome' || (pairing && isRunning(pairing)) || typeof body.text !== 'string' ? undefined : goTo(body.text.trim());
      case 'connect': return stepNow() === 'server' ? connect(body.key) : undefined;
      case 'goOn': return goOn();
      case 'stop': return stop();
      case 'askAgain': return askAgain();
      case 'test': return keys.pairedServer() ? testAgain(true) : undefined;
      case 'onlyWhenUnused':
        if (typeof body.on === 'boolean') guest().onlyWhenUnused = body.on;
        return;
      case 'continue': {
        const at = data.goesOnTo(stepNow(), body.step);
        return at ? keep({ at }) : undefined;
      }
      case 'mode':
        if (body.mode !== 'background' && body.mode !== 'tray') return;
        keep({ mode: body.mode === started ? null : body.mode, chosen: chosenInSetup(), ...(body.mode === 'background' && body.stays === true && { stays: data.cardsThatStay(source) }) });
        choice = parts.ids.newId();
        return;
      case 'forget': return forget();
    }
  };

  let page: Page | null = null;
  let opens = false;
  /** Why there is none, as the log has said. */
  let noPage: string | null = null;
  /** Without its page it can't be set up, but it helps its server all the same. So it goes on, and tries again. */
  const openPage = async () => {
    if (page || opens) return;
    opens = true;
    let opened: Page | null = null;
    try {
      const file = path.join(folders.key, 'page.key');
      const key = fs.readFileSync(file);
      if (key.length < PAGE_KEY_BYTES) throw new Error(`${file} has no key in it`);
      opened = await parts.pages.startPage({
        files: path.join(folders.program, 'pages'), key, startId, act, report, session, cards,
        state: (access) => {
          lookAtSearch();
          return data.workerPage(source, access);
        },
        pause: (on) => {
          guest().paused = on;
        },
      });
      fs.writeFileSync(path.join(folders.page, 'page.json'), JSON.stringify({ port: opened.port, startId }));
      page = opened;
      noPage = null;
    } catch (e) {
      void opened?.close();
      const why = messageOf(e);
      if (why !== noPage) log.error(`Its page can't be shown: ${why}. Vibe Worker goes on without it, and tries again every minute. If that doesn't help, run the setup program again.`);
      noPage = why;
    } finally {
      opens = false;
    }
  };

  /* ---------------------------------- it begins ---------------------------------- */

  /** The one goodbye, from the moment at which this program is to end. */
  let goodbye: Promise<void> | null = null;
  const sayGoodbye = (why?: 'shutdown') => {
    ending = true;
    if (!why) updates.close();
    return (goodbye ??= end(why));
  };
  /**
   * Somebody can stop Windows from shutting down after this program has heard of it. Then it helps again, a while later. In the background it hears of it only when
   * nobody can any more, but what comes then can take long.
   */
  let stays: ReturnType<typeof setTimeout> | undefined;
  const shutDown = () => {
    const look = () => {
      if (watch.ends) return void (stays = setTimeout(look, TICK_MS).unref());
      [ending, goodbye] = [false, null];
      log.info('This computer goes on, and so does Vibe Worker');
      settle();
    };
    clearTimeout(stays);
    stays = setTimeout(look, started === 'tray' ? workerTiming.cancelledMs : workerTiming.shutdownMs).unref();
    return sayGoodbye('shutdown');
  };
  /** It says goodbye, and the program is over. (When Windows shuts down it may have said it already, or be at it.) */
  const leave = (why: string) => {
    clearTimeout(stays);
    if (!goodbye) log.info(`Vibe Worker ends, for ${why}`);
    void sayGoodbye().finally(() => process.exit(0));
  };
  // (Setup can give it another one, and Windows other cards with that.)
  const account = accountName();
  hardware.runsAs.now = () => account;
  if (started === 'tray') {
    // It runs in the session of the person whose icon has started it, so that icon knows of the desktop. null: it hasn't said anything yet.
    hardware.remoteDesktop.now = () => guest().remote ?? overRemote;
    // The icon holds this open for as long as it is there: however it goes, this ends.
    const gone = () => leave('its icon is gone');
    process.stdin.once('end', gone).once('close', gone).once('error', gone).resume();
  }

  look();
  await openPage();
  const watch = new watching.Watch({
    state: (s) => {
      lastWatched = s;
      guest().watched(s);
      lookAtRuns();
      lookAtLoad(s);
    },
    sleep: () => leaveForSleep(),
    wake: () => {
      asleepUntil = 0;
      going?.program.comeBack();
    },
    shutdown: shutDown,
    quit: () => leave('the setup program wants it to'),
  });

  if (!keys.pairedServer() && kept.setupAt === null) tryTo('When the setup began could not be stored', () => keep({ setupAt: Date.now() }));
  if (kept.mode === started) tryTo('That it runs as chosen could not be stored', () => keep({ mode: null }));
  log.info(`Vibe Worker ${config.version} runs ${started === 'tray' ? 'in the tray' : 'in the background'}`);

  const asked = keys.askedServer({ over: true });
  if (asked) {
    if (asked.keys) keys.renewIdentity(asked.keys);
    pairing = { server: data.storedServer(asked, null), key: asked.key, at: asked.at, anew: !!asked.keys, now: { state: 'trying' }, since: Date.now() };
  }
  lookAtAsked();
  settle();

  setInterval(() => {
    lookAtSetup();
    lookAtAsked();
    lookAtSearch();
    lookAtTest();
    lookAtRuns();
  }, TICK_MS).unref();
  // (It also keeps the program up.)
  setInterval(() => {
    look();
    settle();
    void openPage();
  }, LOOK_MS);

  // As the server does it (index.ts): one film or one press that goes wrong is no reason to end all others. What goes wrong before this ends the program.
  process.on('uncaughtException', (e) => log.error('Uncaught exception', e));
  process.on('unhandledRejection', (e) => log.error('Unhandled rejection', e));
}
