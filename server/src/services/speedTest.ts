/**
 * One speed test: how fast this computer makes a film with one command, in times its playing speed. The film is a noisy picture of two
 * seconds that comes again and again, for a clean one reads far too fast. It is made on this computer, once.
 *
 * A conversion that begins here ends the test, and whatever makes its picture: beside a film it would read about half. What other
 * programs have used of the processor meanwhile is told with the figure.
 *
 * It imports neither `transcoder.ts` nor `hwdetect.ts`, which both need it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SpeedFigure } from '@mediamax/shared';
import { config } from '../config.js';
import { logger } from '../util/log.js';
import { belowNormal } from '../util/lowPriority.js';
import { renameWithRetry } from '../util/renameRetry.js';
import { askTool, type ToolResult } from '../util/tool.js';

const log = logger('speed');

/**
 * So many seconds of `film` are enough, but not before `leastMs`: on a fast card the start would weigh too much. At `mostMs` the test
 * is over, whatever is there. `endMs`: how long the converter may take to end when it is asked to. (Tests shorten them.)
 */
export const speedTiming = { film: 10, leastMs: 5000, mostMs: 15_000, endMs: 3000 };

/** The computer's processor time so far, all threads together, in ms; tests put their own in. */
export const cpuTimes = {
  // (Without `irq`: interrupts are no program's, and on Windows they are a part of `sys`.)
  busy: (): number => os.cpus().reduce((sum, { times }) => sum + times.user + times.nice + times.sys, 0),
  threads: (): number => os.cpus().length,
};

const ownMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};
/** (Also where the system tells no times: then it is 0.) */
export const fraction = (n: number) => Math.min(1, Math.max(0, n || 0));
/** How much of the processor other programs have used, 0 to 1. `all`: what it could do in that time, `busyMs`: what it has done, `ownMs` and `converterMs`: this program's part of it, and its converters'. */
export const othersPart = (all: number, busyMs: number, ownMs: number, converterMs: number): number => fraction((busyMs - ownMs - converterMs) / all);
/**
 * Watches the processor from now on. Call what this gives to hear for how long that has been, in ms, and how much of the processor other programs have used in
 * that time, 0 to 1. `converterMs`: what a converter of this one has used of it.
 */
export function watchOthers(): (converterMs?: number) => { ms: number; others: number } {
  const [begun, busy, own] = [performance.now(), cpuTimes.busy(), ownMs()];
  return (converterMs = 0) => {
    const ms = performance.now() - begun;
    return { ms, others: othersPart(ms * cpuTimes.threads(), cpuTimes.busy() - busy, ownMs() - own, converterMs) };
  };
}

interface Options {
  /** At the priority of a worker's films. */
  below?: boolean;
  /** Calls it off. */
  stop?: AbortSignal;
  /** The folder in which the converter runs: that of its picture (speedPicture). */
  folder?: string;
}

/** Aborted by the next conversion that begins. */
let untilConversion = new AbortController();

/** A film's conversion begins on this computer, one that stood still goes on, or the computer is to have its rest (worker/guest.ts rests): a test that is running, or the making of its picture, ends without a figure. */
export function conversionBegins(): void {
  untilConversion.abort();
  untilConversion = new AbortController();
}

/** Aborted when that happens the next time. (For another test that has to give way to films: worker/main.ts testLine.) */
export const nextConversion = (): AbortSignal => untilConversion.signal;

/** What the converter puts before its words: which part of it says them, with an address, and their level. People have no use for it. */
const MARKS = /^(?:\[[^\]]+ @ (?:0x)?[0-9a-f]+\] )*(?:\[(?:error|fatal|panic)\] )?/i;

/**
 * Why a test has failed, from what its converter has said when it marks each line with its level (`-loglevel +level+…`): its first errors, as people read
 * them. Those after them only come of the first, and FFmpeg 8 has eight of these when an encoder can't be opened. Where it tells of none, what others have
 * said last: the system when it couldn't be started, a driver that took it along. (Some drivers say a great deal before that, at each start.) Empty: nobody has
 * said anything.
 */
export function firstErrors(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => /\[(error|fatal|panic)\]/.test(l));
  const others = lines.filter((l) => !/\[(info|warning|q)\]|^Last message repeated/.test(l));
  const said = [...new Set((errors.length ? errors : others).map((l) => l.replace(MARKS, '')))];
  return errors.length ? said.slice(0, 4).join(' | ').slice(0, 500) : said.slice(-4).join(' | ').slice(-500);
}

/** What a converter that has been ended gets to be gone. */
const GOING_MS = 2000;
/** So much of the end of what a converter says is kept: its own times are the last of it. */
const TAIL = 8000;

/** Runs the converter until it is over or has to give way (`stopped`, which goes on telling). `atWork`: as for askTool. `stuck`: it can't be ended. */
async function convert(args: string[], limitMs: number, o: Options, atWork?: Parameters<typeof askTool>[4]): Promise<ToolResult & { stopped: () => boolean; stuck: boolean }> {
  const stop = AbortSignal.any([untilConversion.signal, ...(o.stop ? [o.stop] : [])]);
  let end = () => {};
  // (A path from here would mean something else in another folder. A name alone is looked up as ever.)
  const ffmpeg = o.folder && /[\\/]/.test(config.ffmpeg) ? path.resolve(config.ffmpeg) : config.ffmpeg;
  const r = await askTool(ffmpeg, ['-hide_banner', ...args], limitMs, TAIL, (p, giveUp) => {
    end = giveUp;
    if (o.below) belowNormal(p);
    atWork?.(p, giveUp);
    if (stop.aborted) giveUp();
    else stop.addEventListener('abort', giveUp);
  }, o.folder);
  stop.removeEventListener('abort', end);
  for (const t = performance.now(); r.stillThere?.() && performance.now() - t < GOING_MS;) await sleep(20);
  return { ...r, stopped: () => stop.aborted, stuck: !!r.stillThere?.() };
}

/* ------------------------------ its pictures ----------------------------- */

/** Both: two seconds, one key picture. */
const FRAMES = 48;
/** So often the list names its picture: that is more film than any test gets through. */
const TIMES = 200;
/** (With one thread the 4K picture took 28 s.) */
const MAKE_MS = 600_000;

/**
 * How each picture is made. The number in its name goes up with every change here, or the old one stays in use. (Tests make smaller ones.)
 *
 * The 4K one takes 0.9 GB of memory. With what x265 does otherwise (pictures that point ahead, a look at the next ones, several at a time) it would be 1.8.
 */
export const speedPictures = {
  fullHd: {
    name: 'speed-fullhd-1',
    make: ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24,noise=alls=8:allf=t', '-pix_fmt', 'yuv420p',
      '-c:v', 'libx264', '-preset', 'faster', '-b:v', '10M', '-maxrate', '20M', '-bufsize', '20M', '-g', String(FRAMES), '-sc_threshold', '0'],
  },
  hdr4k: {
    name: 'speed-4khdr-1',
    make: ['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=24,noise=alls=16:allf=t,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc', '-pix_fmt', 'yuv420p10le',
      '-c:v', 'libx265', '-preset', 'ultrafast', '-b:v', '40M', '-tag:v', 'hvc1',
      '-x265-params', `log-level=error:frame-threads=1:rc-lookahead=0:bframes=0:b-adapt=0:keyint=${FRAMES}:vbv-maxrate=52000:vbv-bufsize=40000:hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400`],
  },
};

/** It is on the disk before it gets its name: what has that is used from now on, and if a computer goes down at full load, it is in the test that comes next. */
async function intoPlace(half: fs.PathLike, picture: fs.PathLike): Promise<void> {
  const file = await fs.promises.open(half, 'r+');
  await file.sync().finally(() => file.close());
  await fs.promises.rename(half, picture);
}

/**
 * The picture for a test, made once on this computer: a list for ffmpeg's `concat` reader. null: ffmpeg couldn't make it. As a rule this
 * one never can, but a full disk, too much time and a program that can't be ended give null as well; the log says which it was. It rejects
 * when the making was broken off (`AbortError`), and with the system's error when its list can't be written or the finished picture not
 * flushed to the disk or renamed: that says nothing about this ffmpeg.
 *
 * Only one may ask for a picture at a time: until it is there, a second one would write into the same half-made file.
 *
 * (A list, for with `-stream_loop` ffmpeg ends its decoder every two seconds and begins with a new one. It is to be read by its plain name, in its folder:
 * ffmpeg finds the picture beside it by the rules for addresses, where a # or ? in the name of a folder would end the path.)
 */
export async function speedPicture(kind: 'fullHd' | 'hdr4k', o: Options = {}): Promise<string | null> {
  const { name, make } = speedPictures[kind];
  const dir = path.join(config.cacheDir, 'hwdetect');
  const [picture, half, list] = [`${name}.mp4`, `${name}.tmp.mp4`, `${name}.txt`].map((file) => path.join(dir, file));
  fs.mkdirSync(dir, { recursive: true });
  // (A plain name beside the list: nothing to quote, and ffmpeg takes it without being told that it is safe.)
  fs.writeFileSync(list, `file '${name}.mp4'\n`.repeat(TIMES));
  // (An empty one is none: a power cut can leave it like that where a system names a file before its content is on the disk.)
  if (fs.statSync(picture, { throwIfNoEntry: false })?.size) return list;
  try {
    const r = await convert(['-nostdin', '-loglevel', 'error', '-y', ...make, '-frames:v', String(FRAMES), half], MAKE_MS, o);
    if (r.status === 0) await renameWithRetry(half, picture, { rename: intoPlace });
    // (Also when a conversion has begun while it waited for its name: the picture is there then, but no test may follow now.)
    if (r.stopped()) throw new DOMException(`The making of the picture ${name} was broken off`, 'AbortError');
    if (r.status === 0) return list;
    const why = r.failed ?? (r.timedOut ? 'it took too long' : r.stderr.trim().split('\n').slice(-3).join(' | '));
    log.info(`The picture ${name} for the speed test can't be made: ${why}`);
    return null;
  } finally {
    // (There is none any more when it got its name. What can't be removed now is written over the next time.)
    await fs.promises.rm(half, { force: true }).catch(() => {});
  }
}

/* ------------------------------- the test ------------------------------- */

/**
 * One test. `args`: the whole command, from what it reads (a list of speedPicture) to where it writes (nowhere: `-f null -`), without an
 * end of its own. The figure goes by the converter's last word before it was asked to end, with its start, so one that then has to be ended
 * hard has it too (`others` is 0 then). `ended`: `ok` with a figure; `failed` without; `stopped` when it had to give way, or the computer was asleep meanwhile; `stillThere` when
 * its program can't be ended. `stderr`: the end of what it said, or why it couldn't be started. `maxMb`: the most memory it used, if it says so.
 * `stillThere`: only when it was ended hard, and as askTool gives it: whether its program is there at the moment somebody asks.
 */
export async function runSpeed(args: string[], o: Options = {}): Promise<{ figure: SpeedFigure | null; ended: 'ok' | 'failed' | 'stopped' | 'stillThere'; stderr: string; maxMb: number | null } & Pick<ToolResult, 'stillThere'>> {
  const begun = performance.now();
  const passed = () => performance.now() - begun;
  const used = watchOthers();
  /** At its last word before it was asked to end: seconds of film, and the time since the start. `asked`: why it was. */
  const made = { film: 0, ms: 0, asked: null as 'enough' | 'time' | null };
  /**
   * It should have been over by now. So the computer was asleep: on Windows the clock goes on meanwhile. The time says nothing about its speed then, nor does the
   * little that it had made before.
   */
  const isLate = () => passed() > speedTiming.mostMs + speedTiming.endMs;
  let most: ReturnType<typeof setTimeout> | undefined;
  let hard: ReturnType<typeof setTimeout> | undefined;
  // (`info` and `-benchmark`: its own times are among the last things it says. `+level`: each line says whether it is an error.)
  const r = await convert(['-loglevel', '+level+info', '-benchmark', '-nostats', '-progress', 'pipe:1', ...args], speedTiming.mostMs + speedTiming.endMs, o, (p, giveUp) => {
    const quit = (why: 'enough' | 'time') => {
      made.asked = why;
      clearTimeout(most);
      // (Its input stays open.)
      p.stdin?.write('q');
      hard = setTimeout(giveUp, speedTiming.endMs);
    };
    most = setTimeout(() => (isLate() ? giveUp() : quit('time')), speedTiming.mostMs);
    let rest = '';
    p.stdout?.on('data', (d: string) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        const us = /^out_time_us=(\d+)/.exec(line)?.[1];
        if (us === undefined || made.asked) continue;
        // (When it wakes up a word of the converter can come before the end of its time does.)
        if (isLate()) return giveUp();
        made.film = Number(us) / 1e6;
        made.ms = passed();
        if (made.film >= speedTiming.film && made.ms >= speedTiming.leastMs) quit('enough');
      }
    });
  });
  clearTimeout(most);
  clearTimeout(hard);
  const its = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(r.stderr);
  const others = its ? used((Number(its[1]) + Number(its[2])) * 1000).others : 0;
  const maxKb = /bench: maxrss=(\d+)/.exec(r.stderr)?.[1];
  const stopped = r.stopped() || (!made.asked && isLate());
  const figure = !stopped && made.film > 0 && (made.asked || r.status === 0)
    ? { times: made.film / (made.ms / 1000), at: new Date().toISOString(), others, ...(made.asked === 'time' ? { cutShort: true as const } : {}) } : null;
  return {
    figure, ended: r.stuck ? 'stillThere' : stopped ? 'stopped' : figure ? 'ok' : 'failed', stderr: r.failed ?? r.stderr, maxMb: maxKb === undefined ? null : Math.round(Number(maxKb) / 1024),
    ...(r.stillThere ? { stillThere: r.stillThere } : {}),
  };
}
