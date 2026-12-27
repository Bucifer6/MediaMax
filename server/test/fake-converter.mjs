// Stands in for the converter (ffmpeg) of a film: makes parts at a set speed instead of from a real film, so a test can
// say how fast it is and what goes wrong. A Node script, because Windows can't start a shell script; start it with
//   converterSpawn.run = (_file, args, o) => spawn(process.execPath, [FAKE, ...args], { ...o, env: { ...process.env, ...env } });
//
// It obeys -ss, -t, -start_number, -hls_time and -preset, and writes what the real one writes: each part as `.tmp` first,
// then under its own name; the list of its parts (the last argument); for fMP4 also the init segment.
//
// In a command for a worker these are addresses, and it sends what it makes there. Like the real one it pays no attention to the
// answers, and ends with an error when nobody is there.
//
// Without -nostdin it reads keys from its input as the FFmpeg that comes with Vibe does: `p` pauses it, and it says so each
// time; every other one lets it go on, a line end and (but on Windows) the end of the input too; `q` ends it. It takes them
// one after the other, once its source is open: here a tenth of a second apart, to keep the tests short. The real one looks at
// its input every half a second and takes one key each time (pause-keys.test.ts).
//
// Environment:
//   FAKE_PART_MS   ms per whole part (100). `100,superfast=60`: another speed with that -preset.
//   FAKE_FIRST_MS  ms before the first part is begun (0)
//   FAKE_SECONDS   where the film really ends (6 hours). Past it: one empty part, 0 s long, and success.
//   FAKE_LOG       a file that gets a line of JSON for each start, finished part and end
//   FAKE_SLOW_AT   `5:1200`: part 5 takes 1200 ms
//   FAKE_HANG_AT   stops working at this part, without ending
//   FAKE_FAIL_AT   ends with an error at this part (0: at once)
//   FAKE_SHORT_AT  `12:1.2`: part 12 is 1.2 s long and the last one, and the run ends with success (its source dropped out)
//   FAKE_LINGER_MS  ms between such a part and the end of the run (0)
//   FAKE_SHORT_CODE  the code with which the run ends after such a part, instead of success (0)
//   FAKE_LIST_MS   ms between a part and the list that has it (0). The real one writes them one right after the other.
//   FAKE_HALF_AT   this part has only half its bytes: the disk filled up meanwhile
//   FAKE_EMPTY_AT  parts from this one on are empty: the disk is full. The run still ends with success, without a word. From
//                  such a part on (a half one too) the list is empty as well: the disk has no room for that either.
//   FAKE_DISK      the folder has room for this many bytes, in blocks of 4096, and a part has 10,000. What doesn't fit is cut
//                  off, without a word: the part, and the list from then on. (The list that was there makes room for another
//                  block: the part after the one that was cut off gets that.)
//   FAKE_SMALL_FITS  1: files under 700 bytes always fit, as in the file table of NTFS. So the list goes on, with whole lengths.
//   FAKE_HEADER    the text of the init segment (fMP4), instead of one that says where the run began
//   FAKE_MESSAGE   what a run says that fails, stops working, is cut short or makes nothing
//   FAKE_OPEN_MS   ms before it reads its keys (0)
//   FAKE_NO_KEYS   1: another FFmpeg, which doesn't know the key for pausing
//   FAKE_SILENT    1: it pauses without a word
//   FAKE_HOLD_MS   its words come in two pieces, so many ms apart, when it says that it is paused (one piece)
//   FAKE_READS     1: it asks for its film as well, when that has an address, and pays no attention to what comes
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name, otherwise = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
const env = process.env;
const setting = (name) => (env[name] === undefined || env[name] === '' ? null : Number(env[name]));

const list = args.at(-1);
const seconds = Number(option('-hls_time', 2));
const first = Number(option('-start_number', 0));
const from = Number(option('-ss', 0));
const length = option('-t') === null ? Infinity : Number(option('-t'));
const film = setting('FAKE_SECONDS') ?? 6 * 3600;
const preset = option('-preset');
const [usual, ...others] = (env.FAKE_PART_MS || '100').split(',');
const partMs = Number(others.map((x) => x.split('=')).find(([name]) => name === preset)?.[1] ?? usual);
const pair = (name) => (env[name] || ':').split(':').map((x) => (x === '' ? null : Number(x)));
const [shortAt, shortSeconds] = pair('FAKE_SHORT_AT');
const [slowAt, slowMs] = pair('FAKE_SLOW_AT');

const log = (event, more = {}) => {
  if (env.FAKE_LOG) fs.appendFileSync(env.FAKE_LOG, `${JSON.stringify({ event, pid: process.pid, from: first, at: Date.now(), ...more })}\n`);
};
const disk = setting('FAKE_DISK');
const smallFits = !!setting('FAKE_SMALL_FITS');
const BLOCK = 4096;
/** What fits on the disk of it. */
function fitting(file, body) {
  if (disk === null || (smallFits && body.length < 700)) return body;
  const dir = path.dirname(file);
  const used = fs.readdirSync(dir).reduce((sum, name) => sum + Math.ceil(fs.statSync(path.join(dir, name)).size / BLOCK) * BLOCK, 0);
  const free = Math.max(0, Math.floor((disk - used) / BLOCK) * BLOCK);
  return body.length > free ? body.slice(0, free) : body;
}
/** What it has sent: each is over when the answer is there. */
const sent = [];
const send = (address, body) => new Promise((resolve) => {
  const request = http.request(address, { method: 'PUT', agent: false }, (answer) => answer.resume());
  sent.push(new Promise((over) => request.on('close', over)));
  request.on('error', (e) => void end(1, e.message)).end(body, resolve);
});
/** Written under another name first, so that nobody reads half a file. */
const write = (file, whole) => {
  if (/^http:/.test(file)) return send(file, whole);
  const body = fitting(file, whole);
  fs.writeFileSync(`${file}.tmp`, body);
  for (let tries = 0; ; tries++) {
    try {
      return fs.renameSync(`${file}.tmp`, file);
    } catch (e) {
      // Windows doesn't put a file in the place of one that somebody is just reading.
      if (process.platform !== 'win32' || tries === 100) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
};

let paused = false;
if (!args.includes('-nostdin')) {
  const keys = [];
  process.stdin.on('data', (d) => keys.push(...String(d)));
  process.stdin.on('error', () => {});
  if (process.platform !== 'win32') process.stdin.on('end', () => keys.push(''));
  setTimeout(() => setInterval(() => {
    if (!keys.length) return;
    const key = keys.shift();
    log('key', { key });
    if (key === 'q') return void end(0);
    paused = key === 'p' && !env.FAKE_NO_KEYS;
    if (!paused || env.FAKE_SILENT) return;
    const line = '\nTranscoding is paused. Press [u] to resume.\n';
    const hold = setting('FAKE_HOLD_MS');
    process.stderr.write(hold === null ? line : line.slice(0, 20));
    if (hold !== null) setTimeout(() => process.stderr.write(line.slice(20)), hold);
  }, 100).unref(), setting('FAKE_OPEN_MS') ?? 0).unref();
}

/** Works for this long, not counting paused time (a stopped process doesn't get to count either). */
async function work(ms) {
  for (let left = ms; left > 0 || paused; ) {
    const step = paused ? 20 : Math.min(20, left);
    const t = performance.now();
    await new Promise((r) => setTimeout(r, step));
    // A timer comes late: what it took counts, but never more than a little of a long stop.
    if (!paused) left -= Math.min(performance.now() - t, 40);
  }
}

const entries = [];
let diskFull = false;
async function writeList(ended) {
  await write(list, diskFull ? '' : ['#EXTM3U', '#EXT-X-VERSION:6', `#EXT-X-TARGETDURATION:${Math.ceil(seconds)}`, `#EXT-X-MEDIA-SEQUENCE:${first}`, '#EXT-X-PLAYLIST-TYPE:EVENT',
    '#EXT-X-INDEPENDENT-SEGMENTS', ...entries.flatMap(([n, s]) => [`#EXTINF:${s.toFixed(6)},`, path.basename(partFile(n))]), ...(ended ? ['#EXT-X-ENDLIST'] : []), ''].join('\n'));
}
const partFile = (n) => option('-hls_segment_filename', 'seg%d.ts').replace('%d', String(n));

async function end(code, message = env.FAKE_MESSAGE) {
  if (message) process.stderr.write(`${message}\n`);
  log('end', { code });
  process.exitCode = code;
  // The last words have to get out before the process does, and what it has sent needs a moment to arrive.
  await new Promise((r) => process.stderr.write('', r));
  await Promise.race([Promise.all(sent), new Promise((r) => setTimeout(r, 200))]);
  process.exit(code);
}

if (env.FAKE_READS) http.get(option('-i'), { agent: false }, (film) => film.on('error', () => {}).resume()).on('error', () => {});
log('start', { ss: from, t: Number.isFinite(length) ? length : null, seconds, preset, args });
const until = Math.min(film, from + length);
async function convert() {
  await work(setting('FAKE_FIRST_MS') ?? 0);
  for (let n = first, at = from; at < until - 0.001 || n === first; n++, at += seconds) {
    if (setting('FAKE_FAIL_AT') !== null && n >= setting('FAKE_FAIL_AT')) return end(1, env.FAKE_MESSAGE || 'Conversion failed!');
    if (setting('FAKE_HANG_AT') !== null && n >= setting('FAKE_HANG_AT')) {
      if (env.FAKE_MESSAGE) process.stderr.write(`${env.FAKE_MESSAGE}\n`);
      for (;;) await work(1000);
    }
    const whole = Math.max(0, Math.min(seconds, until - at));
    const long = n === shortAt ? shortSeconds : whole;
    await work(n === slowAt ? slowMs : (partMs * long) / seconds);
    const noRoom = setting('FAKE_EMPTY_AT') !== null && n >= setting('FAKE_EMPTY_AT');
    const half = n === setting('FAKE_HALF_AT');
    const empty = long === 0 || noRoom;
    diskFull ||= noRoom || half;
    if (n === first && option('-hls_segment_type') === 'fmp4') await write(path.join(path.dirname(list), option('-hls_fmp4_init_filename', 'init.mp4')), env.FAKE_HEADER ?? `init of the run from ${first} `.padEnd(200, '.'));
    // Says which run made it.
    const body = `part ${n} of the run from ${first} by ${process.pid} `.padEnd(disk === null ? 400 : 10_000, '.');
    await write(partFile(n), empty ? '' : half ? body.slice(0, 200) : body);
    entries.push([n, long]);
    log('part', { part: n, seconds: long, empty });
    await work(setting('FAKE_LIST_MS') ?? 0);
    await writeList(false);
    if (n === shortAt || long === 0) {
      await writeList(true);
      await work(setting('FAKE_LINGER_MS') ?? 0);
      return end(setting('FAKE_SHORT_CODE') ?? 0);
    }
  }
  await writeList(true);
  return end(0, '');
}
await convert();
