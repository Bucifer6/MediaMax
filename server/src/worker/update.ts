/**
 * How Vibe Worker comes to a newer version of itself. The server says which one, and that is always its own. This program may not change what is installed: it
 * writes the version into a file and starts a task of Windows, which has all rights and does the rest by a script of its own (update-vibe-worker.ps1). That runs
 * twice: once to fetch the release and compare it with its checksum, while films go on, and once to install it, when the server says that it is a good moment. What came of it stands
 * in the program folder, where only administrators write, so that it still counts after a restart. The task only reads what it was asked for, and knows by its id whether it has had that
 * already: this program clears it away.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { logger } from '../util/log.js';
import { compareSemver } from '../util/semver.js';

const log = logger('update');

export type UpdateState = 'fetching' | 'fetched' | 'installing' | 'gone' | 'offline' | 'failed';
/**
 * What the task leaves behind, {app}\updates\result.json. `reason`: gone: the release isn't there, or has no Vibe Worker in it. offline: it couldn't be fetched. checksum: what was fetched is
 * another file than the release says. setup: the setup program failed. `installed`: the version that Windows lists as installed after that. It is an older one than this program when setup broke off
 * while it copied: vibe-worker.exe is the first file.
 */
export type UpdateResult = { ok: boolean; version: string; step: 'fetch' | 'install'; reason: null | 'gone' | 'offline' | 'checksum' | 'setup'; message: string; at: string; installed: string };

/**
 * (start) `againMs`: after a release that wasn't there, or no way to it. `afterFailureMs`: after one that went wrong, of which somebody was told. `lookMs`: how often it looks what has
 * come of the task. `fetchMs`: the task has an hour, and after that nothing more comes. `installMs`: by then setup has ended this program, or it never will.
 */
export const updateTiming = { againMs: 4 * 3_600_000, afterFailureMs: 24 * 3_600_000, lookMs: 2000, fetchMs: 65 * 60_000, installMs: 10 * 60_000 };

const TASK = 'Vibe Worker updater';
/** The script takes no other either. */
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]{1,40})?$/;
const REASONS = ['gone', 'offline', 'checksum', 'setup'];
const MOST_BYTES = 64 * 1024;
const SAID_NOTHING = 'The task that updates has said nothing';

type Step = UpdateResult['step'];

/** What the task is asked for. It also looks for it when Windows starts. */
const requestFile = () => path.join(config.dataDir, 'update-request.json');
/** What it was asked for isn't to be done later, at a moment for which nobody has given his word. */
function clearRequest(): void {
  try {
    fs.rmSync(requestFile(), { force: true });
  } catch (e) {
    log.warn(`The request to the task that updates can't be taken back: ${(e as Error).message}`);
  }
}

const isNewer = (version: string) => compareSemver(version, config.version) > 0;
/** Something went wrong, and this program is newer than what Windows lists: files of the version before lie beside it. */
const isHalf = (last: UpdateResult) => !last.ok && compareSemver(config.version, last.installed) > 0;
/** That version isn't installed here, or not all of it. */
const isDue = (last: UpdateResult) => isNewer(last.version) || (last.version === config.version && isHalf(last));
/** What the server hears of a result. */
function stateOf({ ok, step, reason }: UpdateResult): UpdateState {
  if (ok) return 'fetched';
  // (Whatever it was: the installation was begun, and the server waits for a word.)
  if (step === 'install' || (reason !== 'gone' && reason !== 'offline')) return 'failed';
  return reason;
}

function readResult(file: string): UpdateResult | null {
  try {
    if (fs.statSync(file).size > MOST_BYTES) return null;
    // (PowerShell 5.1 can begin a file with a byte order mark.)
    const its = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown> | null;
    const { ok, version, step, reason, message, at, installed } = its ?? {};
    if (typeof ok !== 'boolean' || typeof version !== 'string' || !VERSION.test(version) || (step !== 'fetch' && step !== 'install')) return null;
    if (ok ? reason !== null : typeof reason !== 'string' || !REASONS.includes(reason)) return null;
    if (typeof message !== 'string' || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null;
    if (typeof installed !== 'string' || !VERSION.test(installed)) return null;
    return { ok, version, step, reason: reason as UpdateResult['reason'], message, at, installed };
  } catch {
    // (There is none yet, or it is just being written.)
    return null;
  }
}

/** (Windows itself says nothing when its program is ended for being too slow.) */
const SCHTASKS_MS = 60_000;
/** Has Windows do something with a task. By its own program, never by one of that name that lies elsewhere. */
function schtasks(what: '/Run' | '/Query', task: string): Promise<void> {
  const file = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
  return new Promise((done, fail) => {
    execFile(file, [what, '/TN', task], { windowsHide: true, timeout: SCHTASKS_MS }, (e, _out, said) => {
      if (!e) return done();
      fail(new Error(String(said).trim() || (e.killed ? `Windows has not answered in ${SCHTASKS_MS / 1000} s` : e.message)));
    });
  });
}
const runTask = (task: string) => schtasks('/Run', task);
/**
 * Whether the task that updates is there: without it this program can't come to another version. A no needn't last: Windows says the same when it is only too busy to
 * answer, as just after its start. So the log says why, and whoever hears a no asks again later.
 */
export const taskIsThere = (): Promise<boolean> => schtasks('/Query', TASK).then(() => true, (e: Error) => {
  if (process.platform === 'win32') log.info(`This computer can't be asked for a newer version, for the task that updates isn't found: ${e.message}`);
  return false;
});

export class Updates {
  /** What the task is at. */
  private doing: { version: string; step: Step; before: string | null } | null = null;
  /** What came of it last. */
  private last: UpdateResult | null;
  /** Asked for while another version was being fetched. */
  private next: string | null = null;
  private looks?: ReturnType<typeof setInterval>;
  private ends?: ReturnType<typeof setTimeout>;
  private again?: ReturnType<typeof setTimeout>;
  private closed = false;
  /** Setup can have started this program just now, and what came of it isn't written yet. */
  private awaits = false;
  /** The server has said meanwhile that it may be installed. */
  private mayInstall = false;
  private readonly resultFile: string;

  /**
   * `serverVersion`: that of the paired server, by its own word. `stop`: says goodbye to it, because of the update. `say`: what the server is to know, and what went wrong; after 'installing' every other word means that
   * the installation has come to nothing and the worker goes on. `run`: starts a task of Windows. `folder`: where the results are. `busy`: films are being converted here.
   */
  constructor(private readonly o: { serverVersion(): string | null; stop(): Promise<void>; say(s: UpdateState, message?: string): void; run?: (task: string) => Promise<void>; folder?: string; busy?: () => boolean }) {
    this.resultFile = path.join(o.folder ?? path.join(path.dirname(process.execPath), 'updates'), 'result.json');
    this.last = readResult(this.resultFile);
    clearRequest();
    this.awaitResult();
    this.waitAgain();
  }

  /** The version whose update has gone wrong, until it is tried again. */
  get failed(): string | null {
    const { last } = this;
    return !this.doing && last && isDue(last) && stateOf(last) === 'failed' ? last.version : null;
  }

  /** The server says which version there is, and whether it may be installed now. `byHand`: somebody has pressed it, so nothing waits. */
  asked(m: { version: string; install: boolean; byHand?: true }): void {
    const { version } = m;
    if (this.closed) return;
    if (this.awaits) this.look();
    if (!this.takes(version)) return;
    if (this.doing) {
      if (this.doing.version !== version) this.next = version;
      else if (this.doing.step === 'fetch') this.o.say('fetching');
      return;
    }
    const last = this.last?.version === version ? this.last : null;
    if (last && !last.ok && m.byHand !== true && this.restMs(last) > 0) {
      this.o.say(stateOf(last), last.message);
      return;
    }
    if (!last?.ok || last.step !== 'fetch') void this.begin(version, 'fetch');
    else if (m.install !== true) this.o.say('fetched');
    // (When setup breaks off, the task runs it again, and between two of its runs this program is started. What comes of that isn't to be asked for a second time.)
    else if (this.awaits && fs.existsSync(path.join(path.dirname(this.resultFile), 'installing.json'))) {
      this.mayInstall = true;
      this.o.say('installing');
    } else void this.begin(version, 'install');
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.again);
    this.stopLooking();
  }

  private takes(version: unknown): version is string {
    return typeof version === 'string' && VERSION.test(version) && version === this.o.serverVersion() && (isNewer(version) || this.failed === version);
  }

  /** Setup starts the worker before it is through: this one, or when it breaks off early also the one from before. */
  private awaitResult(): void {
    const { last } = this;
    if (!last?.ok || last.step !== 'fetch') return;
    this.awaits = true;
    this.looks = setInterval(() => this.look(), updateTiming.lookMs);
    this.ends = setTimeout(() => {
      const { mayInstall } = this;
      this.stopLooking();
      if (last.version === config.version) this.over({ ...last, ok: false, step: 'install', reason: 'setup', message: SAID_NOTHING, at: new Date().toISOString() });
      // (Nobody was at it, as when the PC went off meanwhile.)
      else if (mayInstall && this.takes(last.version)) this.finish(last.version);
    }, updateTiming.installMs);
    this.looks.unref();
    this.ends.unref();
  }

  private stopLooking(): void {
    this.awaits = this.mayInstall = false;
    clearInterval(this.looks);
    clearTimeout(this.ends);
  }

  /** How long nothing is tried after this one. (By the clock on the wall, which can have been wrong.) */
  private restMs(last: UpdateResult): number {
    const waits = stateOf(last) === 'failed' ? updateTiming.afterFailureMs : updateTiming.againMs;
    return Math.max(0, waits - Math.abs(Date.now() - Date.parse(last.at)));
  }

  private waitAgain(): void {
    clearTimeout(this.again);
    const { last } = this;
    if (!last || last.ok || !isDue(last)) return;
    // Half done, this program is of its server's version, which then asks for nothing: it goes on by itself.
    const alone = last.version === config.version;
    // (Whoever starts long after that is asked by the server anyway. And the task, which starts with Windows too, goes on with what is half done before this does.)
    const rest = this.restMs(last) || (alone ? updateTiming.installMs : 0);
    if (!rest) return;
    this.again = setTimeout(() => {
      if (!this.doing && (alone || this.takes(last.version))) void this.begin(last.version, 'fetch');
    }, rest);
    this.again.unref();
  }

  /** Installs what no server gives its word for, or gave it a while ago, as soon as nothing is converted here. */
  private finish(version: string): void {
    if (!this.o.busy?.()) return void this.begin(version, 'install');
    this.again = setTimeout(() => this.finish(version), updateTiming.lookMs);
    this.again.unref();
  }

  private async begin(version: string, step: Step): Promise<void> {
    clearTimeout(this.again);
    this.stopLooking();
    const mine = { version, step, before: readResult(this.resultFile)?.at ?? null };
    this.doing = mine;
    log.info(step === 'fetch' ? `Vibe Worker ${version} is being fetched` : `Vibe Worker ${version} is being installed`);
    this.o.say(step === 'fetch' ? 'fetching' : 'installing');
    try {
      if (step === 'install') await this.o.stop();
      const file = requestFile();
      fs.writeFileSync(`${file}.part`, JSON.stringify({ version, step, id: randomUUID().replaceAll('-', '') }));
      fs.renameSync(`${file}.part`, file);
      await (this.o.run ?? runTask)(TASK);
    } catch (e) {
      return this.over(this.noResult(`The task that updates can't be started: ${(e as Error).message}`));
    }
    if (this.closed || this.doing !== mine) return;
    this.looks = setInterval(() => this.look(), updateTiming.lookMs);
    this.ends = setTimeout(() => this.over(this.noResult(SAID_NOTHING)), step === 'fetch' ? updateTiming.fetchMs : updateTiming.installMs);
    this.looks.unref();
    this.ends.unref();
  }

  /** The task has left nothing behind, so this counts instead, until a restart. */
  private noResult(message: string): UpdateResult {
    const { version, step } = this.doing!;
    return { ok: false, version, step, reason: step === 'fetch' ? 'offline' : 'setup', message, at: new Date().toISOString(), installed: this.last?.installed ?? config.version };
  }

  private look(): void {
    const { doing } = this;
    const its = readResult(this.resultFile);
    if (!its) return;
    if (!doing) {
      if (its.step !== 'install' || its.at === this.last?.at) return;
      if (!its.ok) return this.over(its);
      this.last = its;
      return this.stopLooking();
    }
    if (its.version !== doing.version || its.step !== doing.step || its.at === doing.before) return;
    // (An installation that has worked ends this program.)
    if (its.ok && its.step === 'install') return;
    this.over(its);
  }

  private over(its: UpdateResult): void {
    this.stopLooking();
    clearRequest();
    if (this.closed) return;
    const { next } = this;
    [this.doing, this.next, this.last] = [null, null, its];
    if (its.ok) log.info(`Vibe Worker ${its.version} is fetched, and waits until nothing is converted here`);
    else log.warn(`Vibe Worker ${its.version} is not ${its.step === 'fetch' ? 'fetched' : 'installed'} (${its.reason}): ${its.message}`);
    this.waitAgain();
    this.o.say(stateOf(its), its.ok ? undefined : its.message);
    if (next && next !== its.version) this.asked({ version: next, install: false });
    else if (its.ok && its.version === config.version) this.finish(its.version);
  }
}
