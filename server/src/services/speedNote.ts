/**
 * A speed test has its device under full load for some seconds, and a computer with a weak power supply or a faulty driver can go down at that. When it is back
 * Vibe starts there by itself, and the same test would begin a minute later, each time again. So each test is noted in the data folder before its converter
 * starts, and the note goes when the test is over, however it ends, and when this program ends in an orderly way. One that is there when the program starts says
 * that the computer went down in the middle. (Or this program was ended hard: nobody can tell.) It counts as a failed test of that device: that isn't tested by
 * itself any more until somebody has the hardware of this computer tested, or it has another driver.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { logger } from '../util/log.js';

const log = logger('speed');

/** A device that is tested: its key, what people call it, and what it is; null: not known. */
export interface NotedDevice { device: string; label: string; name: string | null; driver: string | null; model: string | null }

/** (The key can have characters that no file may have in its name.) */
const NOTE = /^speed-test-.*\.json$/;
const fileOf = (device: string) => path.join(config.dataDir, `speed-test-${device.replace(/[^a-z0-9]+/gi, '-')}.json`);

/** Whether it is gone now. */
const remove = (file: string): boolean => {
  try {
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
};

/** The devices with which this computer went down, as the notes said that were there when the program started. `said`: so has the log. */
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
      const note = JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8')) as NotedDevice;
      if (typeof note.device !== 'string') throw new Error('It names no device');
      found.set(note.device, note);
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
  if (!note.said) log.warn(`This computer went down, or Vibe was ended hard, while it was being tested how fast ${now.label} is. So that isn't tested again by itself, but only when somebody presses "Detect hardware" for this computer or when it has another driver. Films go to it as before`);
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
      await f.writeFile(JSON.stringify(device));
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
