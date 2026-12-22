import fs from 'node:fs';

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
