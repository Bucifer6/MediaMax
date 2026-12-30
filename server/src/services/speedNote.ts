/**
 * A speed test has its device under full load for some seconds, and a computer with a weak power supply or a faulty driver can go down at that. When it is back
 * Vibe starts there by itself, and the same test would begin a minute later, each time again. So each test is noted in the data folder before its converter
 * starts, and the note goes when the test is over, however it ends, and when this program ends in an orderly way. One that is there when the program starts says
 * that one of the two ended in the middle: when the computer has started since, that went down. Then it counts as a failed test of that device: it isn't tested by
 * itself any more until somebody has the hardware of this computer tested, or it has another driver. Else only this program was ended hard, as by an update on
 * Windows, the task manager or a container's end: that says nothing about the device.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import { logger } from '../util/log.js';

const log = logger('speed');

/** A device that is tested: its key, what people call it, and what it is; null: not known. */
export interface NotedDevice { device: string; label: string; name: string | null; driver: string | null; model: string | null }

/** (The key can have characters that no file may have in its name.) */
const NOTE = /^speed-test-.*\.json$/;
const fileOf = (device: string) => path.join(config.dataDir, `speed-test-${device.replace(/[^a-z0-9]+/gi, '-')}.json`);

/** What is written: `at` is when its test began. (Those of earlier builds don't say it.) */
type Note = NotedDevice & { at?: string };

/** The clock can have been set by so much since a note was written, and the answer is still right. (No test begins before its program has run for a minute.) */
const CLOCK_MS = 30_000;
/**
 * Whether this computer has started since then. In a container it is the one that this runs on, as it should be. A note from later than now is from before the clock
 * was set back: nobody can tell, nor without a time, and then it counts, or a computer whose clock is wrong at each start would go down again and again.
 * (Windows' fast start-up is no new start. After a crash it is always a real one.)
 */
function startedSince(at: string | undefined): boolean {
  const [now, then] = [Date.now(), Date.parse(at ?? '')];
  return !(then <= now) || now - os.uptime() * 1000 > then - CLOCK_MS;
}

/** Whether it is gone now. */
const remove = (file: string): boolean => {
  try {
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
};

/** The devices with which this computer went down, as the notes say that were there when the program started. `said`: so has the log. */
const found = new Map<string, NotedDevice & { said?: true }>();

/** Reads them. (Called once, before the first test.) */
export function readNotes(): void {
  found.clear();
  let names: string[] = [];
  try {
    names = fs.readdirSync(config.dataDir).filter((f) => NOTE.test(f));
  } catch { /* then there is none */ }
  for (const name of names) {
    try {
      const note = JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8')) as Note;
      if (typeof note.device !== 'string') throw new Error('It names no device');
      if (startedSince(note.at)) {
        found.set(note.device, note);
        continue;
      }
      log.debug(`Vibe was ended hard while it was being tested how fast ${note.label} is. This computer has been on ever since, so that is tested like any other device`);
      remove(path.join(config.dataDir, name));
    } catch {
      // (It wasn't written to its end, so its test hadn't begun.)
      remove(path.join(config.dataDir, name));
    }
  }
}

/** Whether this computer went down when this device was tested, and it is still the same one. The first time that this keeps it from a test the log says so. */
export function wentDownWith(now: NotedDevice): boolean {
  const note = found.get(now.device);
  if (!note || (['name', 'driver', 'model'] as const).some((what) => note[what] && now[what] && note[what] !== now[what])) return false;
  if (!note.said) log.warn(`This computer went down while it was being tested how fast ${now.label} is. So that isn't tested again by itself, but only when somebody presses "Detect hardware" for this computer or when it has another driver. Films go to it as before`);
  note.said = true;
  return true;
}

/** Somebody has the hardware tested: they are tested again as well. */
export function forgetNotes(): void {
  for (const device of found.keys()) remove(fileOf(device));
  found.clear();
}

/** The note of the test that runs just now. (There is only one at a time.) */
let running: string | null = null;
const leave = () => void (running && remove(running));
/** Closing the terminal ends this program without a word, unless somebody else listens for that (as in util/tool.ts). */
const hangUp = () => {
  leave();
  process.off('SIGHUP', hangUp);
  if (process.listenerCount('SIGHUP')) return;
  if (process.platform === 'win32') process.exit();
  else process.kill(process.pid, 'SIGHUP');
};
let listens = false;
/** From the first test on, and not anew for each: a signal that comes just when the last one stops to listen would be lost, and the program would go on. */
function listen(): void {
  if (listens) return;
  listens = true;
  process.on('exit', leave);
  process.on('SIGHUP', hangUp);
}

/**
 * A test of this device begins. It is on the disk when this answers, so that the note is there also after a power cut; it rejects when that can't be. Call what
 * it answers when the test is over.
 */
export async function noteTest(device: NotedDevice): Promise<() => Promise<void>> {
  const file = (running = fileOf(device.device));
  listen();
  try {
    const f = await fs.promises.open(file, 'w');
    try {
      await f.writeFile(JSON.stringify({ ...device, at: new Date().toISOString() } satisfies Note));
      await f.sync();
    } finally {
      await f.close();
    }
  } catch (e) {
    leave();
    running = null;
    throw e;
  }
  return async () => {
    // At once, for the figure is out by now, and a test of the line may be next. (On Windows an antivirus can hold a file for a moment that has just been written.)
    if (!remove(file)) await fs.promises.rm(file, { force: true, recursive: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    running = null;
    found.delete(device.device);
  };
}
