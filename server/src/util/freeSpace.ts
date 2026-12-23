import fs from 'node:fs';
import path from 'node:path';

/** Free bytes on the disk that holds a folder. An object, so that tests can put their own answer in its place. */
export const freeSpace = {
  /** `Infinity` when the system can't say: not knowing is no reason to refuse. */
  bytes(dir: string): number {
    try {
      const st = fs.statfsSync(dir);
      return st.bavail * st.bsize;
    } catch {
      return Infinity;
    }
  },
};

/** Bytes of all files under `dir` (missing entries count as 0). */
export function dirBytes(dir: string): number {
  let n = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += dirBytes(p);
    else if (e.isFile()) {
      try {
        n += fs.statSync(p).size;
      } catch {
        /* removed meanwhile */
      }
    }
  }
  return n;
}
