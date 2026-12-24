import fs from 'node:fs';
import path from 'node:path';

/** How a file is looked for, and for how long. An object, so that tests can put their own disk in its place. */
export const diskCheck = {
  stat: (file: string): Promise<fs.Stats> => fs.promises.stat(file),
  /** A disk that is asleep or a share that is away can take a minute or more to answer. */
  waitMs: 4000,
  /** How long the files of a folder that didn't answer in time count as missing. */
  silentMs: 60_000,
};

/** Looks that are still waited for, by file: a prepared start and Play share one. */
const looks = new Map<string, Promise<fs.Stats | null>>();
/** Folders that didn't answer in time, and until when they are left alone. */
const silent = new Map<string, number>();

/** The file's folder didn't answer a moment ago, so nobody waits for it (and leaves another call hanging) again. */
export const diskSilent = (file: string): boolean => (silent.get(path.dirname(file)) ?? 0) > Date.now();

/** A file as it is now, null when it isn't there. On a disk that doesn't answer in time it counts as missing. */
export function lookAt(file: string): Promise<fs.Stats | null> {
  if (diskSilent(file)) return Promise.resolve(null);
  const running = looks.get(file);
  if (running) return running;
  const folder = path.dirname(file);
  const look = new Promise<fs.Stats | null>((resolve) => {
    const timer = setTimeout(() => {
      const now = Date.now();
      for (const [f, until] of silent) if (until <= now) silent.delete(f);
      silent.set(folder, now + diskCheck.silentMs);
      resolve(null);
    }, diskCheck.waitMs);
    timer.unref();
    diskCheck.stat(file).then((stats) => {
      clearTimeout(timer);
      // Also when it comes too late for this look: the disk has woken up.
      silent.delete(folder);
      resolve(stats);
    }, () => {
      // Too late, an error is no answer: a call to a share that is away ends with one.
      clearTimeout(timer);
      resolve(null);
    });
  }).finally(() => looks.delete(file));
  looks.set(file, look);
  return look;
}

/** Whether a file is there (lookAt). */
export const onDisk = async (file: string): Promise<boolean> => (await lookAt(file)) !== null;
