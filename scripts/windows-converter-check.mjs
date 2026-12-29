#!/usr/bin/env node
/**
 * Checks what Vibe expects of the ffmpeg it ships, on a real machine: that a conversion can be paused and resumed with
 * keys on its standard input (Windows has no SIGSTOP), ended while paused, and stopped exactly at a finished part, and
 * that a speed test ends with a key and says what it has used. Runs on GitHub's Windows machine (ci.yml, "Windows
 * converter checks"), because a pass on Linux says nothing about Windows.
 *
 *   node scripts/windows-converter-check.mjs --ffmpeg build/ffmpeg/ffmpeg.exe
 *
 * Node builtins only: it runs without npm ci. It prints one line per check, `PASS|FAIL|INFO <n> <name>: <measured>`,
 * with the converter's last output and its files under a FAIL, and goes on after one, so that a single run tells
 * everything. Waits go on past the time a check allows, so that a FAIL also says how late it was. Exit code 0 when no
 * check failed, 1 otherwise.
 *
 * Check 5 starts this script again (--hold <folder> --film <file> [--detached]) as a stand-in for Vibe.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const PART_SECONDS = 4;
const PAUSED_LINE = 'Transcoding is paused';
/** The frame rates of check 6, as ffmpeg writes them. */
const RATES = { 24: '24', 23.976: '24000/1001', 25: '25', 29.97: '30000/1001' };

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const ffmpeg = path.resolve(arg('ffmpeg') ?? '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ms = (n) => (n === null ? 'none' : `${n} ms`);

/** Milliseconds until `test` holds, or null when it doesn't within `limit`. (0 is a real answer: compare with null.) */
async function waitFor(test, limit, every = 20) {
  const start = performance.now();
  for (;;) {
    if (test()) return Math.round(performance.now() - start);
    if (performance.now() - start >= limit) return null;
    await sleep(every);
  }
}

/* ------------------------------ the converter ------------------------------ */

/** What buildArgs (server/src/services/transcoder.ts) writes for the picture of a 1080p H.264 film: libx264 veryfast. */
function videoArgs(fps) {
  const gop = String(Math.round(fps * PART_SECONDS));
  return [
    '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level', '4.1',
    '-b:v', '8000k', '-maxrate', '8000k', '-bufsize', '16000k',
    '-force_key_frames', `expr:gte(t,n_forced*${PART_SECONDS})`, '-sc_threshold', '0', '-g', gop, '-keyint_min', gop,
  ];
}

/**
 * The whole command for such a film, in MPEG-TS parts. Without -nostdin, which would switch the keys off. `parts` ends the
 * run after that many parts.
 */
function converterArgs(film, folder, { from = 0, parts = null, fps = 24 }) {
  const start = (from * PART_SECONDS).toFixed(3);
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    ...(from ? ['-ss', start] : []),
    '-i', film, '-map', '0:v:0', '-map', '0:1', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
    ...videoArgs(fps),
    '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
    ...(parts ? ['-t', String(parts * PART_SECONDS)] : []),
    ...(from ? ['-output_ts_offset', start] : []),
    '-max_muxing_queue_size', '2048', '-f', 'hls', '-hls_time', String(PART_SECONDS), '-hls_segment_type', 'mpegts',
    '-start_number', String(from), '-hls_segment_filename', path.join(folder, 'seg%d.ts'),
    '-hls_list_size', '0', '-hls_playlist_type', 'event', '-hls_flags', 'independent_segments+temp_file',
    path.join(folder, 'ff.m3u8'),
  ];
}

/** Programs started here and not ended yet: whatever stops this script, none is left behind. */
const running = new Set();
process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL');
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));

/** Starts a conversion the way Vibe does (its working folder is the folder of the parts), with its input open for keys. */
function convert(film, folder, options = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const child = spawn(ffmpeg, converterArgs(film, folder, options), { stdio: ['pipe', 'ignore', 'pipe'], cwd: folder, detached: !!options.detached });
  const run = { child, folder, output: '', ended: null };
  running.add(child);
  child.stderr.setEncoding('utf8').on('data', (text) => { run.output += text; });
  child.stdin.on('error', () => {}); // it ended before it read the key: `ended` tells
  child.on('error', (e) => { run.output += `${e.message}\n`; run.ended ??= e.code ?? 'error'; running.delete(child); });
  child.on('exit', (code, signal) => { run.ended ??= code ?? signal; running.delete(child); });
  return run;
}

/** Sends the pause key(s) and waits for the converter's answer: milliseconds, or null without one. */
function pause(run, { keys = 'p', limit = 10_000 } = {}) {
  const from = run.output.length;
  run.child.stdin.write(keys);
  return waitFor(() => run.output.includes(PAUSED_LINE, from), limit);
}

async function end(run) {
  if (run.ended === null) run.child.kill('SIGKILL');
  return waitFor(() => run.ended !== null, 10_000);
}

/**
 * Names and sizes in a folder, by default of the parts only: a playlist held open here could keep ffmpeg from replacing
 * it on Windows. Read through a handle, because a Windows folder listing shows the size of an open file late.
 */
function sizes(folder, only = /^seg/) {
  const found = [];
  for (const name of fs.readdirSync(folder).filter((n) => only.test(n)).sort(byNumber)) {
    try {
      const fd = fs.openSync(path.join(folder, name), 'r');
      try {
        found.push([name, fs.fstatSync(fd).size]);
      } finally {
        fs.closeSync(fd);
      }
    } catch (e) {
      if (e.code !== 'ENOENT') found.push([name, e.code]); // ENOENT: finished meanwhile (seg3.ts.tmp is now seg3.ts)
    }
  }
  return found;
}
const byNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const bytes = (folder) => sizes(folder).reduce((sum, [, size]) => sum + (Number(size) || 0), 0);
const finished = (folder) => fs.readdirSync(folder).filter((n) => /^seg\d+\.ts$/.test(n));

/** Watches a folder for `limit` ms: how long after the start its files last changed, or null when they never did. */
async function lastChange(folder, limit) {
  const start = performance.now();
  let last = null;
  let seen = String(sizes(folder));
  while (performance.now() - start < limit) {
    await sleep(100);
    const now = String(sizes(folder));
    if (now !== seen) last = Math.round(performance.now() - start);
    seen = now;
  }
  return last;
}

function nextChange(folder, limit) {
  const before = String(sizes(folder));
  return waitFor(() => String(sizes(folder)) !== before, limit);
}

/* --------------------------------- reporting -------------------------------- */

let failures = 0;
/** This run's temporary folder, and how many converters it has started there. */
let work = '';
let runs = 0;

/** What a check found. `note`: a measured value. `problem`: a reason to fail. `detail`: lines printed under a FAIL. */
class Findings {
  notes = [];
  problems = [];
  details = [];
  note(text) { this.notes.push(text); }
  problem(text) { this.problems.push(text); }
  detail(title, text) { this.details.push(`${title}:`, ...text.trimEnd().split('\n').slice(-12).map((l) => `  ${l.trimEnd()}`)); }
  describe(run) {
    this.detail(`converter (${run.ended === null ? 'running' : `ended: ${run.ended}`}), last output`, run.output || '(nothing)');
    this.files(run.folder);
  }
  files(folder) {
    if (!fs.existsSync(folder)) return this.detail('files', '(folder deleted)');
    const all = sizes(folder, /./).map(([name, size]) => `${name} ${size}`);
    this.detail(`files in ${path.basename(folder)} (${all.length})`, `${all.length > 12 ? '… ' : ''}${all.slice(-12).join(', ')}`);
  }
}

async function check(n, name, body, { required = true } = {}) {
  const found = new Findings();
  try {
    await body(found);
  } catch (e) {
    found.problem(e.message);
    found.detail('error', e.stack ?? String(e));
  }
  const failed = found.problems.length > 0;
  if (failed && required) failures++;
  console.log(`${!required ? 'INFO' : failed ? 'FAIL' : 'PASS'} ${n} ${name}: ${[...found.problems, ...found.notes].join('; ')}`);
  if (failed) for (const line of found.details) console.log(`       ${line}`);
}

const info = (n, name, text) => console.log(`INFO ${n} ${name}: ${text}`);

/** Runs `use` with a converter that is ended afterwards, whatever happens. Describes it when something was wrong. */
async function withConverter(found, film, use, options) {
  const run = convert(film, path.join(work, `run ${++runs}`), options);
  const before = found.problems.length;
  try {
    await use(run);
  } catch (e) {
    found.problem(e.message);
    found.detail('error', e.stack ?? String(e));
  } finally {
    if (found.problems.length > before) found.describe(run);
    if ((await end(run)) === null) found.problem(`converter ${run.child.pid} did not end`);
  }
}

/* ------------------------------- test films ------------------------------- */

/** Runs the converter to its end. Answers what it has said: only errors, unless `args` ask for more. */
function runToEnd(what, args) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL' });
  if (r.status !== 0) throw new Error(`Could not make ${what}: ${r.error?.message ?? r.signal ?? `exit ${r.status}`} ${r.stderr?.trim().split('\n').slice(-5).join(' | ') ?? ''}`);
  return r.stderr;
}

const films = new Map();

/** Makes a film the first time it is asked for: several checks use the same ones. */
function makeFilm(name, args) {
  if (!films.has(name)) {
    const file = path.join(work, `${name}.mkv`);
    runToEnd(name, [...args(), file]);
    films.set(name, file);
  }
  return films.get(name);
}

/** A 1080p H.264 film with sound, at one of RATES. */
const testFilm = (fps, seconds = 48) => makeFilm(`film ${fps} fps ${seconds} s`, () => [
  '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=${RATES[fps]}`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', String(seconds), '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-b:v', '4000k', '-maxrate', '4000k', '-bufsize', '8000k', '-g', '48', '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
]);

/** Ten minutes, so that no check sees the end of it: twenty seconds, copied thirty times. */
const longFilm = () => makeFilm('long film', () => ['-stream_loop', '-1', '-i', testFilm(24, 20), '-t', '600', '-map', '0', '-c', 'copy']);

/* --------------------------------- checks 1 to 4 -------------------------------- */

/** A paused converter still writes what it had in hand: files count as standing still from here on. */
const SETTLE_MS = 2000;

async function checkPause(found) {
  await withConverter(found, longFilm(), async (run) => {
    const first = await waitFor(() => bytes(run.folder) > 0, 30_000);
    if (first === null) return found.problem('no file within 30 s of the start');
    const before = bytes(run.folder);
    await sleep(3000);
    const grown = bytes(run.folder) - before;
    found.note(`before: files grew ${Math.round(grown / 1024)} KB in 3 s`);
    if (grown <= 0) found.problem('files did not grow before the key, so standing still would prove nothing');

    const answered = await pause(run);
    if (answered === null) found.problem(`no "${PAUSED_LINE}" within 10 s of p`);
    else if (answered > 2000) found.problem('the pause line took more than 2 s');
    const settled = await lastChange(run.folder, SETTLE_MS);
    const moved = await lastChange(run.folder, 10_000);
    if (moved !== null) found.problem(`files still changed ${moved + SETTLE_MS} ms after that`);
    found.note(`pause line: ${ms(answered)} after p`);
    found.note(`last file change in the next 2 s: ${ms(settled)}`);
    found.note(`then ${moved === null ? 'no change' : 'changes'} for 10 s`);
    if (answered === null) {
      // Which of the two is it: no key arrives, or this ffmpeg knows no pause key? Every ffmpeg ends on q.
      run.child.stdin.write('q');
      const quit = await waitFor(() => run.ended !== null, 10_000);
      found.note(quit === null ? 'q did not end it either: no key reaches it' : `q ended it after ${quit} ms: keys reach it, but it has no pause key`);
    }
  });
}

let newlineResult = 'not measured';

async function checkResume(found) {
  await withConverter(found, longFilm(), async (run) => {
    if ((await waitFor(() => bytes(run.folder) > 0, 30_000)) === null) return found.problem('no file within 30 s of the start');
    const paused = [];
    const resumed = [];
    for (let i = 1; i <= 3; i++) {
      paused.push(await pause(run));
      await sleep(SETTLE_MS);
      const moved = await lastChange(run.folder, 1000);
      if (paused.at(-1) === null || moved !== null) found.problem(`time ${i}: not paused before u`);
      const change = nextChange(run.folder, 20_000);
      run.child.stdin.write('u');
      resumed.push(await change);
      if (resumed.at(-1) === null || resumed.at(-1) > 10_000) found.problem(`time ${i}: no file changed within 10 s of u`);
      await sleep(1000);
    }
    found.note(`first change after u: ${resumed.map(ms).join(', ')}`);
    found.note(`pause line after p: ${paused.map(ms).join(', ')}`);

    // Every key except p resumes, a line end too: Vibe must send the bare letter.
    const answered = await pause(run, { keys: 'p\n' });
    await sleep(SETTLE_MS);
    const moved = await nextChange(run.folder, 10_000);
    newlineResult = answered === null ? 'no pause line, so nothing to measure' : `pause line after ${ms(answered)}, then ${moved === null ? 'no file changed for 10 s: it stays paused' : 'files kept changing: it does not stay paused'}`;
  });
}

async function checkEarlyPause(found) {
  // How long a first part takes when nobody pauses. Watching for less than that would prove nothing.
  let usual = null;
  await withConverter(found, longFilm(), async (run) => {
    usual = await waitFor(() => finished(run.folder).length > 0, 40_000);
    if (usual === null) found.problem('no part within 40 s of the start, without a pause');
  });
  if (usual === null) return;
  const watch = Math.max(5000, 2 * usual);
  found.note(`first part without a pause: ${ms(usual)} after the start`);

  await withConverter(found, longFilm(), async (run) => {
    // The key waits in the pipe until the converter has opened the film, so this can take longer than a pause in play.
    const answered = await pause(run, { limit: 30_000 });
    const before = finished(run.folder);
    if (answered === null) found.problem(`no "${PAUSED_LINE}" within 30 s of the start`);
    else if (before.length) found.problem('a part was finished before the pause line, so this was no pause before the first part');
    found.note(`pause line: ${ms(answered)} after the start`);
    await sleep(SETTLE_MS);
    const moved = await lastChange(run.folder, watch);
    const during = finished(run.folder);
    if (moved !== null) found.problem(`files still changed ${moved + SETTLE_MS} ms after the pause`);
    if (during.length !== before.length) found.problem('a new part appeared while paused');
    found.note(`from 2 s after it: ${moved === null ? 'no change' : 'changes'} for ${ms(watch)}`);
    found.note(`parts at the pause line: ${before.length}, at the end: ${during.length}`);
    run.child.stdin.write('u');
    const next = await waitFor(() => finished(run.folder).length > during.length, 40_000);
    if (next === null) found.problem('no part within 40 s of u');
    else if (next > watch) found.problem('the next part took longer than the files were watched, so standing still proves nothing');
    found.note(`next part: ${ms(next)} after u`);
  });
}

async function checkEndWhilePaused(found) {
  await withConverter(found, longFilm(), async (run) => {
    if ((await waitFor(() => finished(run.folder).length > 0, 40_000)) === null) found.problem('no part within 40 s of the start');
    if ((await pause(run)) === null) found.problem(`not paused: no "${PAUSED_LINE}" within 10 s of p`);
    await sleep(SETTLE_MS);
    if (run.ended !== null) return found.problem(`it ended by itself before the kill: ${run.ended}`);
    run.child.kill('SIGKILL');
    const ended = await waitFor(() => run.ended !== null, 10_000, 5);
    if (ended === null || ended > 2000) found.problem('no exit event within 2 s of SIGKILL');
    found.note(`exit event: ${ms(ended)} after SIGKILL (${run.ended})`);
    let error = null;
    const deleted = await waitFor(() => {
      try {
        fs.rmSync(run.folder, { recursive: true });
        return true;
      } catch (e) {
        error = e.code;
        return !fs.existsSync(run.folder);
      }
    }, 5000, 100);
    if (deleted === null) found.problem(`the folder could not be deleted within 5 s: ${error}`);
    found.note(`folder deleted: ${ms(deleted)} after that${deleted !== null && error ? ` (first refused: ${error})` : ''}`);
  });
}

/* ----------------------- check 5: Vibe killed while paused ----------------------- */

/** The stand-in for Vibe: holds a paused converter until it is killed, or ends both when its input closes. */
async function holdConverter() {
  const run = convert(path.resolve(arg('film')), path.resolve(arg('hold')), { detached: process.argv.includes('--detached') });
  process.stdin.resume().on('end', () => process.exit(0));
  console.log(`converter ${run.child.pid}`);
  await waitFor(() => bytes(run.folder) > 0, 20_000);
  const answered = await pause(run);
  console.log(answered === null ? `not paused\n${run.output}` : `paused ${answered}`);
}

const system32 = (tool) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', tool);

/** Whether this process id is still our converter. By name too: Windows gives out a free id again at once. */
function converterRuns(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const r = spawnSync(system32('tasklist.exe'), ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 10_000 });
  if (r.status !== 0) return true; // tasklist can't say, but the id is in use and was ours a moment ago
  return r.stdout.toLowerCase().includes(`"${path.basename(ffmpeg).toLowerCase()}"`);
}

/** Kills a stand-in that holds a paused converter, and looks how long the converter lives on. */
async function killHolder(found, detached) {
  const what = detached ? 'control (detached)' : 'converter';
  const helper = spawn(process.execPath, [
    fileURLToPath(import.meta.url), '--ffmpeg', ffmpeg, '--film', longFilm(), '--hold', path.join(work, `run ${++runs}`), ...(detached ? ['--detached'] : []),
  ], { stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  let gone = false;
  for (const stream of [helper.stdout, helper.stderr]) stream.setEncoding('utf8').on('data', (text) => { said += text; });
  helper.stdin.on('error', () => {}); // it is already dead
  helper.on('error', (e) => { said += e.message; gone = true; });
  helper.on('exit', () => { gone = true; });
  const pid = () => Number(/^converter (\d+)/m.exec(said)?.[1] ?? 0);
  const before = found.problems.length;
  try {
    await waitFor(() => gone || /^(not )?paused.*\n/m.test(said), 40_000);
    if (!/^paused/m.test(said)) found.problem(`${what}: not paused before the kill`);
    if (!pid() || !converterRuns(pid())) return found.problem(`${what}: not running before the kill`);
    const start = performance.now();
    const r = spawnSync(system32('taskkill.exe'), ['/F', '/PID', String(helper.pid)], { encoding: 'utf8', timeout: 10_000 });
    if (r.status !== 0) found.problem(`${what}: taskkill failed: ${r.error?.message ?? r.stderr.trim()}`);
    const left = await waitFor(() => !converterRuns(pid()), detached ? 5000 : 15_000);
    const lived = left === null ? null : Math.round(performance.now() - start);
    if (detached) {
      if (lived !== null) found.problem('the detached control went too, so this check proves nothing');
      found.note(`${what}: ${lived === null ? 'still there after 5 s, then ended here' : `gone after ${lived} ms`}`);
    } else {
      if (lived === null || lived > 5000) found.problem('the paused converter was not gone within 5 s of the kill');
      found.note(`paused converter: ${lived === null ? 'still there after 15 s, then ended here' : `gone ${lived} ms after taskkill`}`);
    }
  } finally {
    if (found.problems.length > before) found.detail(`${what}, its holder said`, said || '(nothing)');
    // A holder that still lives ends its converter itself; after the kill only we can.
    helper.stdin.end();
    if ((await waitFor(() => gone, 5000)) === null) helper.kill('SIGKILL');
    if (pid() && converterRuns(pid())) process.kill(pid(), 'SIGKILL');
    if (pid() && (await waitFor(() => !converterRuns(pid()), 5000)) === null) found.problem(`${what} ${pid()} could not be ended`);
  }
}

async function checkVibeKilled(found) {
  await killHolder(found, false);
  await killHolder(found, true);
}

/* ------------------- check 6: a run that ends at a finished part ------------------- */

const partState = (file) => {
  const { size, mtimeNs } = fs.statSync(file, { bigint: true });
  return `${size} bytes, ${mtimeNs}, ${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`;
};

async function convertParts(found, fps, folder, from, parts) {
  const run = convert(testFilm(fps), folder, { from, parts, fps });
  try {
    const took = await waitFor(() => run.ended !== null, 90_000);
    if (run.ended !== 0) {
      found.problem(`${fps} fps: the run from part ${from} ${took === null ? 'was still going after 90 s' : `ended with ${run.ended}`}`);
      found.describe(run);
    }
    return took;
  } finally {
    await end(run);
  }
}

async function checkStopAtPart(found) {
  for (const fps of Object.keys(RATES).map(Number).sort((a, b) => a - b)) {
    try {
      const folder = path.join(work, `parts at ${fps} fps`);
      const kept = [8, 9].map((n) => path.join(folder, `seg${n}.ts`));
      await convertParts(found, fps, folder, 8, 2);
      const missing = kept.filter((f) => !fs.existsSync(f));
      if (missing.length) {
        found.problem(`${fps} fps: ${missing.map((f) => path.basename(f)).join(' and ')} not made, nothing to stop at`);
        continue;
      }
      const names = new Set(fs.readdirSync(folder));
      const before = kept.map(partState);
      const took = await convertParts(found, fps, folder, 5, 3);
      const added = fs.readdirSync(folder).filter((n) => !names.has(n)).sort();
      const changed = kept.filter((f, i) => !fs.existsSync(f) || partState(f) !== before[i]).map((f) => path.basename(f));
      const lengths = [...fs.readFileSync(path.join(folder, 'ff.m3u8'), 'utf8').matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]).toFixed(3));
      const right = String(added) === 'seg5.ts,seg6.ts,seg7.ts';
      if (!right) found.problem(`${fps} fps: wrote ${added.join(', ') || 'nothing new'} instead of seg5.ts, seg6.ts, seg7.ts`);
      if (changed.length) found.problem(`${fps} fps: ${changed.join(' and ')} changed`);
      if (!right || changed.length) found.files(folder);
      found.note(`${fps} fps: ${added.length} new in ${ms(took)}, lengths ${lengths.join(' ')}, 8 and 9 ${changed.length ? 'changed' : 'unchanged'}`);
    } catch (e) {
      found.problem(`${fps} fps: ${e.message}`);
    }
  }
}

/* ------------------ check 7: replacing the source while paused ------------------ */

/** [IO.File]::Move, which Sonarr and Radarr use too. The paths go in the environment, so nothing needs quoting. */
function powerShellMove(from, to, overwrite) {
  const script = `try { [IO.File]::Move($env:VIBE_FROM, $env:VIBE_TO${overwrite ? ', $true' : ''}); 'ok' } catch { $e = $_.Exception.GetBaseException(); '{0} 0x{1:X8}' -f $e.GetType().Name, $e.HResult }`;
  const env = { ...process.env, VIBE_FROM: from, VIBE_TO: to };
  // PowerShell 7 first: only its .NET can move over an existing file.
  for (const shell of ['pwsh.exe', 'powershell.exe']) {
    const r = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { env, encoding: 'utf8', timeout: 60_000 });
    if (r.error?.code === 'ENOENT') continue;
    const said = r.stdout?.trim() || r.error?.message || r.stderr?.trim() || `exit ${r.status}`;
    if (said !== 'ok') throw new Error(said);
    return;
  }
  throw new Error('no PowerShell');
}

const REPLACEMENTS = [
  ['rename', (film, aside) => fs.renameSync(film, aside)],
  ['delete', (film) => fs.unlinkSync(film)],
  ['rename over it', (film, _aside, newer) => fs.renameSync(newer, film)],
  ...(windows ? [
    ['PowerShell move', (film, aside) => powerShellMove(film, aside, false)],
    ['PowerShell move over it', (film, _aside, newer) => powerShellMove(newer, film, true)],
  ] : []),
];

async function checkReplaceSource(found) {
  for (const [name, replace] of REPLACEMENTS) {
    const folder = path.join(work, `source for ${name}`);
    const files = ['film.mkv', 'aside.mkv', 'newer.mkv'].map((f) => path.join(folder, f));
    const attempt = () => {
      fs.rmSync(files[1], { force: true });
      fs.writeFileSync(files[2], 'a newer copy');
      try {
        replace(...files);
        return 'ok';
      } catch (e) {
        return e.code ?? e.message;
      }
    };
    fs.mkdirSync(folder);
    fs.copyFileSync(testFilm(24), files[0]);
    await withConverter(found, files[0], async (run) => {
      const answered = await pause(run, { limit: 5000 }); // short: this film is converted in seconds when it isn't paused
      const state = run.ended !== null ? `not open, it ended: ${run.ended}` : answered === null ? 'open, not paused' : 'open';
      const open = attempt();
      await end(run);
      if (open === 'ok') fs.copyFileSync(testFilm(24), files[0]);
      found.note(`${name}: ${state} ${open}, after ending ${attempt()}`);
    });
  }
}

/* --------------------------- check 8: a speed test --------------------------- */

/** The recipes of server/src/services/speedTest.ts (speedPictures), by their names there. */
const PICTURES = {
  'speed-fullhd-1': ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24,noise=alls=8:allf=t', '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264', '-preset', 'faster', '-b:v', '10M', '-maxrate', '20M', '-bufsize', '20M', '-g', '48', '-sc_threshold', '0'],
  'speed-4khdr-1': ['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=24,noise=alls=16:allf=t,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc', '-pix_fmt', 'yuv420p10le',
    '-c:v', 'libx265', '-preset', 'ultrafast', '-b:v', '40M', '-tag:v', 'hvc1',
    '-x265-params', 'log-level=error:frame-threads=1:rc-lookahead=0:bframes=0:b-adapt=0:keyint=48:vbv-maxrate=52000:vbv-bufsize=40000:hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400'],
};

/** All threads together, in ms: what the computer has done so far, and what this script has. */
const busyMs = () => os.cpus().reduce((sum, { times }) => sum + times.user + times.nice + times.sys, 0);
const ownMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

/** A program that keeps a thread busy, as far as the others let it, and says all the time how many ms of the processor it has had. */
const BUSY = `const fs = require('fs'); const fd = fs.openSync(process.argv[1], 'w');
for (let next = 0; ;) {
  const now = performance.now();
  if (now < next) continue;
  next = now + 50;
  const { user, system } = process.cpuUsage();
  fs.writeSync(fd, String(Math.round((user + system) / 1000)).padStart(12), 0);
}`;

/**
 * One test as runSpeed there does it: `q` once 10 s of film are made and 5 s are over, or after 15 s. `besideMs`: what a busy program beside it has had
 * so far. The answer: what others have had, as a share of the computer and in ms, and what that program has had of it.
 */
async function speedTest(found, what, list, besideMs = () => 0) {
  const [begun, busy, own, beside] = [performance.now(), busyMs(), ownMs(), besideMs()];
  const passed = () => performance.now() - begun;
  const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', '+level+info', '-benchmark', '-nostats', '-progress', 'pipe:1', '-f', 'concat', '-i', list, '-an', ...videoArgs(24), '-f', 'null', '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
  running.add(child);
  let [output, words, ended] = ['', '', null];
  child.stdout.setEncoding('utf8').on('data', (text) => { words += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => { output += text; });
  child.stdin.on('error', () => {}); // it ended before it read the key: `ended` tells
  child.on('error', (e) => { output += `${e.message}\n`; ended ??= e.code ?? 'error'; running.delete(child); });
  child.on('close', (code, signal) => { ended ??= code ?? signal; running.delete(child); });
  try {
    let [film, at] = [0, 0];
    await waitFor(() => {
      const now = Number([...words.matchAll(/^out_time_us=(\d+)\r?\n/gm)].at(-1)?.[1] ?? 0) / 1e6;
      if (now > film) [film, at] = [now, passed()];
      return ended !== null || (film >= 10 && passed() >= 5000);
    }, 15_000);
    if (ended !== null) {
      found.problem(`${what}: it ended before q: ${ended}`);
      found.detail(`${what}, last output`, output || '(nothing)');
      return { others: NaN, othersMs: NaN, busyMs: NaN };
    }
    child.stdin.write('q');
    const quit = await waitFor(() => ended !== null, 10_000);
    const [whole, used, busyHad] = [passed(), busyMs() - busy - (ownMs() - own), besideMs() - beside];
    const its = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(output);
    const memory = /bench: maxrss=(\d+)/.exec(output)?.[1];
    if (quit === null || quit > 3000) found.problem(`${what}: it did not end within 3 s of q`);
    else if (ended !== 0) found.problem(`${what}: it ended with ${ended}`);
    if (!film) found.problem(`${what}: it made nothing`);
    if (!its || !memory) found.problem(`${what}: it did not say what it has used`);
    if (found.problems.length) found.detail(`${what}, last output`, output || '(nothing)');
    const othersMs = its ? used - (Number(its[1]) + Number(its[2])) * 1000 : NaN;
    const others = othersMs / (whole * os.cpus().length);
    found.note(`${what}: ${film.toFixed(1)} s of film in ${(at / 1000).toFixed(1)} s, so ${(film / (at / 1000)).toFixed(2)} times; end ${ms(quit)} after q; others ${others.toFixed(3)}, ${ms(Math.round(othersMs))}${busyHad ? `, the busy program ${ms(busyHad)}` : ''}; ${Math.round(memory / 1024)} MB`);
    return { others, othersMs, busyMs: busyHad };
  } finally {
    if (ended === null) child.kill('SIGKILL');
    await waitFor(() => ended !== null, 10_000);
  }
}

async function checkSpeedTest(found) {
  const lists = {};
  for (const [name, recipe] of Object.entries(PICTURES)) {
    const file = path.join(work, `${name}.mp4`);
    const start = performance.now();
    const said = runToEnd(name, ['-loglevel', 'info', '-nostats', '-benchmark', ...recipe, '-frames:v', '48', file]);
    const seconds = (performance.now() - start) / 1000;
    const memory = Number(/bench: maxrss=(\d+)/.exec(said)?.[1] ?? NaN) / 1024 ** 2;
    found.note(`${name}: ${(fs.statSync(file).size / 1e6).toFixed(1)} MB, made in ${seconds.toFixed(1)} s with ${memory.toFixed(2)} GB of memory`);
    // (Vibe begins with it when 2 GB are free.)
    if (!(memory < 1.2)) found.problem(`${name}: making it takes more memory than it may`);
    lists[name] = path.join(work, `${name}.txt`);
    fs.writeFileSync(lists[name], `file '${name}.mp4'\n`.repeat(200));
  }
  // (Where a test has gone wrong it has said so, and there is no figure to go by.)
  const alone = await speedTest(found, 'alone', lists['speed-fullhd-1']);
  // (With nothing taken off for the converter it would be nearly all. Some of it is always others: the system checks new files or updates itself.)
  if (alone.others >= 0.5) found.problem('what the converter has used itself counts as used by others');
  const says = path.join(work, 'busy.txt');
  const loop = spawn(process.execPath, ['-e', BUSY, says], { stdio: 'ignore' });
  running.add(loop);
  const hasHad = () => Number(fs.readFileSync(says, 'utf8'));
  try {
    if ((await waitFor(() => fs.existsSync(says) && hasHad() > 0, 10_000)) === null) return found.problem('the busy program did not start');
    // By what that program says itself, not by the test alone: on GitHub's machine something else can be at work in one of the two and not in the other.
    const beside = await speedTest(found, 'beside a busy program', lists['speed-fullhd-1'], hasHad);
    if (beside.busyMs < 1000) found.problem('the busy program had nearly nothing of the processor, so this says nothing');
    else if (beside.othersMs < beside.busyMs / 2) found.problem('the busy program does not show in what others have used');
  } finally {
    loop.kill('SIGKILL');
    running.delete(loop);
  }
}

/* ----------------------------------- main ----------------------------------- */

async function main() {
  const version = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8', timeout: 60_000 });
  if (version.status !== 0) throw new Error(`Cannot run --ffmpeg ${ffmpeg}: ${version.error?.message ?? version.stderr}`);
  // A space in the name, as in many Windows user names.
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe converter check-'));
  process.on('exit', () => {
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      console.log(`Could not remove ${work}: ${e.message}`);
    }
  });
  console.log(`${version.stdout.split('\n')[0].trim()}\n${os.version()} ${os.release()}, ${os.cpus().length} cores, Node ${process.version}\n${work}`);

  await check(1, 'Pause', checkPause);
  await check(2, 'Resume', checkResume);
  info(2, 'Resume, p with a newline', newlineResult);
  await check(3, 'Pause before the first part', checkEarlyPause);
  await check(4, 'End while paused', checkEndWhilePaused);
  if (windows) await check(5, 'Vibe killed while paused', checkVibeKilled);
  else info(5, 'Vibe killed while paused', 'skipped, Windows only');
  await check(6, 'A run that ends at a finished part', checkStopAtPart);
  await check(7, 'Replacing the source while paused', checkReplaceSource, { required: false });
  await check(8, 'A speed test', checkSpeedTest);
  console.log(failures ? `${failures} failed` : 'All required checks passed');
  process.exitCode = failures ? 1 : 0;
}

if (arg('hold')) await holdConverter();
else await main();
