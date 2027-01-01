/**
 * What conversion-rig.mjs, worker-drops.mjs, sharing-evening.mjs and worker-whole-way.mjs share: starting Vibe from a checkout or a release, talking to its
 * server, and ending everything again, however the script itself ends.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, sleep } from '../screenshots/lib/server.mjs';

export const say = (text) => console.error(`${new Date().toISOString().slice(11, 19)}  ${text}`);
export const round = (n, digits = 1) => Number(n.toFixed(digits));

/** `why`: set when nothing can go on, so that nobody goes on waiting. `forGood`: the script itself ends, so nothing is started any more. */
export const halt = { why: null, forGood: false };

/** Waits until `test` gives something, looking often. */
export async function until(test, seconds, what) {
  const end = performance.now() + seconds * 1000;
  for (;;) {
    if (halt.why) throw halt.why;
    const it = await test();
    if (it) return it;
    if (performance.now() > end) throw new Error(`${what}: not within ${seconds} s`);
    await sleep(25);
  }
}
/** Until so many seconds after `since` (performance.now). */
export const wait = (seconds, since = performance.now()) => until(() => performance.now() >= since + seconds * 1000, seconds + 60, 'waiting');

/* -------------------------------- programs -------------------------------- */

const EXE = process.platform === 'win32' ? '.exe' : '';

/** How Vibe in `root` is started, and `converter`: where its ffmpeg and ffprobe are (`ffmpeg`: the folder that was asked for). */
export function findProgram(root, ffmpeg) {
  const built = path.join(root, 'server/dist/index.js');
  const packed = path.join(root, `vibe${EXE}`);
  const shipped = path.join(root, 'build/ffmpeg');
  const asked = ffmpeg && path.resolve(ffmpeg);
  const from = (folder) => ({ converter: (name) => (folder ? path.join(folder, name + EXE) : name) });
  if (fs.existsSync(built)) return { root, command: process.execPath, before: ['--disable-warning=ExperimentalWarning', built], ...from(asked ?? (fs.existsSync(path.join(shipped, `ffmpeg${EXE}`)) ? shipped : null)) };
  if (fs.existsSync(packed)) return { root, command: packed, before: [], ...from(asked ?? root) };
  throw new Error(`${root} is neither a checkout that was built (npm run build) nor an unpacked release`);
}

/** This computer's environment with nothing of another Vibe, and without what `also` matches. */
export const cleanEnv = (also = null) => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VIBE|KINORA|MEDIAMAX)_/i.test(name) && !also?.test(name)));

/** Linux only. All process ids. */
export const pids = () => fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(Number);

/** Of /proc/<pid>/stat: its state, parent and group, and the CPU seconds that it and its ended children have used. */
export function stat(pid) {
  try {
    const all = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const f = all.slice(all.lastIndexOf(')') + 2).split(' ');
    return { state: f[0], parent: Number(f[1]), group: Number(f[2]), cpu: (Number(f[11]) + Number(f[12])) / 100, ended: (Number(f[13]) + Number(f[14])) / 100 };
  } catch {
    return null;
  }
}

/** What was started here and has to be ended: everything in it has a `stop`. */
export const running = new Set();

/** A server or a worker that was started here. `died`: set when it ended without having been asked to. */
export class Program {
  died = null;

  /**
   * `name`: what it is called when it dies. `log`: the file that gets what it writes, `onLine` each line of it.
   * `ownGroup` (not on Windows): what it starts is found and ended also when it has died and left that behind.
   */
  constructor({ root, command, before }, args, { name, env, log, onLine, onDeath = () => {}, ownGroup = false }) {
    if (halt.forGood) throw halt.why;
    this.child = spawn(command, [...before, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], detached: ownGroup });
    this.ownGroup = ownGroup;
    running.add(this);
    const file = fs.createWriteStream(log, { flags: 'a' });
    for (const stream of [this.child.stdout, this.child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8').on('data', (text) => {
        file.write(text);
        const lines = (rest + text).split('\n');
        rest = lines.pop();
        lines.forEach(onLine);
      });
    }
    this.child.once('close', () => file.end());
    this.gone = new Promise((resolve) => {
      const ended = (how) => {
        if (!this.stopping) {
          this.died = new Error(`${name} ended by itself (${how}): see ${log}`);
          onDeath(this.died);
        }
        resolve();
      };
      this.child.once('exit', (code, signal) => ended(signal ?? code));
      this.child.on('error', (e) => this.child.pid === undefined && ended(e.message)); // it could not be started
    });
  }

  stop() {
    return (this.stopping ??= this.end());
  }

  async end() {
    this.child.kill('SIGTERM');
    const slow = setTimeout(() => this.child.kill('SIGKILL'), 15_000); // a server gives itself 10 s
    await this.gone;
    clearTimeout(slow);
    if (this.ownGroup && this.child.pid) {
      try {
        process.kill(-this.child.pid, 'SIGKILL');
      } catch { /* nothing is left of it, as it should be */ }
    }
    running.delete(this);
  }
}

/** A worker by command, for the server that it reaches at this port. `data`: its folder, `env`: the rest of its environment. Everything else: see Program. */
export function startWorker(program, { port, key, data, env, ...how }) {
  return new Program(program, ['worker', '--server', `http://127.0.0.1:${port}`, '--key', key, '--ffmpeg', program.converter('ffmpeg'), '--data', data], {
    name: 'the worker', onLine: () => {}, ownGroup: true, ...how, env: { ...env, NODE_ENV: 'production', VIBE_LOG_LEVEL: 'debug', VIBE_FFPROBE: program.converter('ffprobe') },
  });
}

/** Linux only. The converters of a server or a worker (`ownGroup`), each by its command. They are in its group, also when they have outlived it. */
export function convertersOf({ child }) {
  return pids().flatMap((pid) => {
    const seen = stat(pid);
    if (seen?.group !== child.pid || seen.state === 'Z') return [];
    try {
      const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      return command.includes('\0-f\0hls\0') ? command : [];
    } catch {
      return []; // it has just ended
    }
  });
}

/* -------------------------------- a server -------------------------------- */

/** A server and its API. `account`: who signs in there, `headers`: who asks when a call doesn't say. */
export class VibeServer {
  /** Starts one with these folders and waits for its first answer. `env`: the rest of its environment. Everything else: see Program. */
  async launch(program, { data, transcodes, env, ...how }) {
    for (const d of [transcodes, data]) fs.mkdirSync(d, { recursive: true });
    this.transcodes = transcodes;
    this.port = await freePort();
    this.base = `http://127.0.0.1:${this.port}`;
    // No scheduled tasks: they ask services on the internet, and take their time.
    this.program = new Program(program, [], { name: 'the server', ...how, env: {
      VIBE_DATA: data, VIBE_PORT: String(this.port), VIBE_HOST: '127.0.0.1', VIBE_TRANSCODE_DIR: transcodes, VIBE_LOG_LEVEL: 'debug', VIBE_NO_HWDETECT: '1', VIBE_NO_WATCH: '1', VIBE_NO_SCHEDULER: '1',
      VIBE_FFMPEG: program.converter('ffmpeg'), VIBE_FFPROBE: program.converter('ffprobe'), ...env, NODE_ENV: 'production',
    } });
    try {
      await until(async () => {
        if (this.program.died) throw this.program.died;
        return (await fetch(`${this.base}/api/v1/system/info`).catch(() => null))?.ok;
      }, 60, 'the server\'s start');
    } catch (e) {
      await this.stop(); // nobody else knows it yet
      throw e;
    }
  }

  /** Not there when the server wasn't started here. */
  get child() {
    return this.program?.child;
  }

  async stop() {
    await this.program?.stop();
  }

  async call(method, route, body, headers = this.headers) {
    const r = await fetch(`${this.base}/api/v1${route}`, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw Object.assign(new Error(`${method} ${route}: ${r.status} ${text.slice(0, 200)}`), { status: r.status, text });
    return text ? JSON.parse(text) : null;
  }

  /** Signs in as this device. Every player does so by itself: the server keeps one playback for each device. */
  async signIn(device, name = device) {
    const about = { 'X-Kinora-Device-Id': device, 'X-Kinora-Device-Name': name, 'X-Kinora-Platform': 'web', 'X-Kinora-Version': '0.1.0', 'Accept-Language': 'en' };
    const { token } = await this.call('POST', '/auth/login', { ...this.account, deviceId: device, deviceName: name, platform: 'web' }, about);
    return { ...about, Authorization: `Bearer ${token}` };
  }

  /**
   * Makes ready a server that was started here, and says whether it was a new one: that gets this name, and `account` as its administrator. Who asks from now on
   * is the administrator. Nothing is to begin by itself beside what is tried here. `settings`: more of them.
   */
  async setUp(name, settings = {}) {
    const { setupRequired: isNew } = await this.call('GET', '/system/info', undefined, {});
    if (isNew) await this.call('POST', '/setup', { serverName: name, ...this.account }, {});
    this.headers = await this.signIn('rig-admin');
    await this.call('PUT', '/settings', { updates: { autoCheck: false, autoInstall: false }, trickplay: { enabled: false }, ...settings });
    return isNew;
  }

  /** A library with the films in this folder. Comes when all of them (`count`) are there. */
  async addFilms(name, folder, count) {
    await this.call('POST', '/libraries', { name, type: 'movies', paths: [folder], fetchMetadata: false });
    await until(async () => !(await this.call('GET', '/libraries')).some((l) => l.scanning || l.itemCount < count), 120, 'the scan of the films');
  }
}

/* ------------------------------- the script ------------------------------- */

/** Runs a script to its end. Nothing of it stays, also when it is broken off or crashes: all that runs is stopped, then comes `cleanUp`, which is waited for. (It can come twice.) */
export async function runScript(main, cleanUp) {
  let exitCode = null;
  const end = async () => {
    while (running.size) await Promise.all([...running].map((one) => one.stop()));
    await cleanUp();
  };
  const breakOff = (why, code) => {
    Object.assign(halt, { why, forGood: true });
    exitCode ??= code;
    void end().finally(() => process.exit(exitCode));
  };
  const brokenOff = () => breakOff(new Error('broken off'), 130);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, brokenOff);
  // A terminal that is closed says so to this script only, not to what runs in a group of its own. It can say it twice (the
  // system, and the shell), and the second time mustn't end the script while it is still ending everything. Nor can anything
  // be written there any more: taken for a crash, that would be written there as well, and so on without end.
  process.on('SIGHUP', () => halt.forGood || brokenOff());
  process.stderr.on('error', () => {});
  for (const crash of ['uncaughtException', 'unhandledRejection']) {
    process.on(crash, (e) => {
      console.error(e);
      breakOff(e instanceof Error ? e : new Error(String(e)), 1);
    });
  }
  await main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  }).finally(end);
  if (exitCode !== null) process.exitCode = exitCode;
  process.exit();
}
