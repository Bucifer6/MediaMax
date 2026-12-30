import fs from 'node:fs';
import os from 'node:os';

/** What the system and Node say. (Tests give other answers.) */
const system = {
  /** Of the whole computer, in bytes; */
  free: (): number => os.freemem(),
  total: (): number => os.totalmem(),
  /** and of the group of programs that this one belongs to on Linux, which can have a limit: a container, as a rule. Without one that is 0, or more than there is. */
  limit: (): number => process.constrainedMemory(),
  available: (): number => process.availableMemory(),
  read: (file: string): string => fs.readFileSync(file, 'utf8'),
};

/**
 * So many bytes of files the system keeps in memory for that group (memory.stat). Its limit counts them as used, but whoever wants more gets their place at
 * once: a server that has played some films has all of it full of them. null: not known.
 */
function filesOf(read: typeof system.read): number | null {
  try {
    const groups = read('/proc/self/cgroup');
    // (Before cgroup v2 each kind of limit had groups of its own. Inside a container that is a name from outside, and its own group is at the top.)
    const old = /^\d+:(?:[^:\n]*,)?memory(?:,[^:\n]*)?:(.*)$/m.exec(groups);
    const [top, own] = old ? ['/sys/fs/cgroup/memory', old[1]] : ['/sys/fs/cgroup', /^0::(.*)$/m.exec(groups)?.[1] ?? ''];
    const says = (group: string) => read(`${top}${group.replace(/\/$/, '')}/memory.stat`);
    let stat: string;
    try {
      stat = says(own);
    } catch {
      stat = says('');
    }
    const parts = [...stat.matchAll(old ? /^total_(?:in)?active_file (\d+)$/gm : /^(?:in)?active_file (\d+)$/gm)];
    return parts.length ? parts.reduce((sum, [, bytes]) => sum + Number(bytes), 0) : null;
  } catch {
    return null;
  }
}

/**
 * How much memory programs can still get here, in bytes. null: not known. (macOS: its figure leaves out what the system would give back at once, so it is nearly
 * always small.) A container with a limit gets no more than that, whatever the computer has: beyond it the system ends one of its programs.
 */
export function freeMemoryOf({ platform = process.platform, ...o }: Partial<typeof system> & { platform?: NodeJS.Platform } = {}): number | null {
  const { free, total, limit, available, read } = { ...system, ...o };
  if (platform === 'darwin') return null;
  // (Only Linux has such groups. On Windows Node says the same twice.)
  const most = platform === 'linux' ? limit() : 0;
  if (!most || most > total()) return free();
  const files = filesOf(read);
  return Math.min(free(), files === null ? most : available() + files);
}

/** The same for this computer, as whoever needs it asks. An object, so that tests can put their own answer in its place. */
export const freeMemory = { bytes: (): number | null => freeMemoryOf() };
