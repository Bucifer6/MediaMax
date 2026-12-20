import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const min = order[(config.logLevel as Level) ?? 'info'] ?? 20;
const ring: string[] = [];
const logFile = path.join(config.logDir, 'vibe.log');
let stream: fs.WriteStream | null = null;

/**
 * Size limits: vibe.log moves to vibe.log.1 (.1 → .2 …) once it passes `maxBytes`, and only `keep` old files are kept,
 * so the log never takes more than (keep + 1) × maxBytes (40 MB by default) however long the server runs.
 */
const limits = { maxBytes: 10 * 1024 * 1024, keep: 3 };
let size = 0;

function open() {
  try {
    size = fs.statSync(logFile).size;
  } catch {
    size = 0;
  }
  try {
    // Open the file now, not when the stream gets round to it: a burst of lines can reach the limit before an
    // asynchronous open, and the rename would then miss the file.
    const s = fs.createWriteStream(logFile, { fd: fs.openSync(logFile, 'a') });
    // A failing log file (disk full, folder removed) must not turn into an uncaught exception that is logged again.
    s.on('error', () => {
      if (stream === s) stream = null;
    });
    stream = s;
  } catch {
    stream = null;
  }
}

/** Move vibe.log aside (vibe.log.1, older ones shift up, the oldest beyond `keep` is deleted) and start a new one. */
function rotate() {
  const old = stream;
  stream = null;
  try {
    fs.rmSync(`${logFile}.${limits.keep}`, { force: true });
    for (let i = limits.keep - 1; i >= 1; i--) {
      if (fs.existsSync(`${logFile}.${i}`)) fs.renameSync(`${logFile}.${i}`, `${logFile}.${i + 1}`);
    }
    // The open stream keeps writing its last lines to the renamed file (open files can be renamed on every OS here).
    if (limits.keep > 0) fs.renameSync(logFile, `${logFile}.1`);
    else fs.rmSync(logFile, { force: true });
  } catch {
    /* a file in use or a read-only folder: keep logging where we can */
  }
  old?.end();
  open();
}

open();
if (size > limits.maxBytes) rotate();

/** Tests: smaller limits. */
export function _setLogLimits(l: Partial<typeof limits>) {
  Object.assign(limits, l);
}
/**
 * Node's crash reports (report.<date>.<time>.<pid>….json, written into the logs folder on a fatal error, see watchdog.ts)
 * are a few MB each and nothing else removes them: keep the newest `keep`. Returns how many were deleted.
 */
export function pruneCrashReports(keep = 5, dir = config.logDir): number {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((f) => /^report\..+\.json$/.test(f));
  } catch {
    return 0;
  }
  const byAge = names
    .map((f) => {
      try {
        return { f, at: fs.statSync(path.join(dir, f)).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((x): x is { f: string; at: number } => !!x)
    .sort((a, b) => b.at - a.at);
  let n = 0;
  for (const { f } of byAge.slice(keep)) {
    try {
      fs.rmSync(path.join(dir, f), { force: true });
      n++;
    } catch {
      /* in use: next time */
    }
  }
  return n;
}

/*
 * The console can go away while the server keeps running: the tray app that started it (and reads its output) quits
 * before setup stops the server during an update, or a terminal is closed. Writes then fail with EPIPE, emitted as an
 * 'error' event; without a listener that is an uncaught exception, which is logged, which writes to the console again,
 * and so on: an update filled vibe.log with ~100,000 lines in 16 seconds. Stop using the console once it has failed;
 * the log file keeps everything.
 */
let consoleOpen = true;
for (const s of [process.stdout, process.stderr]) s.on('error', () => (consoleOpen = false));

function toConsole(level: Level, line: string) {
  if (!consoleOpen) return;
  try {
    (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
  } catch {
    consoleOpen = false;
  }
}

function write(level: Level, scope: string, msg: string, extra?: unknown) {
  if (order[level] < min) return;
  let line = `${new Date().toISOString()} [${level.toUpperCase()}] ${scope}: ${msg}`;
  if (extra !== undefined) {
    line += ' ' + (extra instanceof Error ? extra.stack ?? extra.message : safeJson(extra));
  }
  ring.push(line);
  if (ring.length > 2000) ring.shift();
  toConsole(level, line);
  if (stream) {
    stream.write(line + '\n');
    size += Buffer.byteLength(line) + 1;
    if (size > limits.maxBytes) rotate();
  }
}

function safeJson(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function logger(scope: string) {
  return {
    debug: (m: string, e?: unknown) => write('debug', scope, m, e),
    info: (m: string, e?: unknown) => write('info', scope, m, e),
    warn: (m: string, e?: unknown) => write('warn', scope, m, e),
    error: (m: string, e?: unknown) => write('error', scope, m, e),
  };
}

export const recentLogLines = (n: number) => ring.slice(-n);
