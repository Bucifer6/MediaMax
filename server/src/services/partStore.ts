import fs from 'node:fs';
import path from 'node:path';

/** How far past the newest known part to look for the next one: a worker's upload can get lost. */
const LOOK_AHEAD = 4;

/**
 * The finished parts in the folder of one film conversion. The converter writes a part as `seg7.ts.tmp` and gives it its
 * name when it is complete (`-hls_flags temp_file`, see buildArgs), and a worker's upload is a `.part` file until it has
 * arrived in full (routes/workers.ts). So a part under its own name is finished, and there is no need to wait for the one
 * after it. Not for live TV, which is written without `temp_file`.
 */
export class PartStore {
  /** The first of the empty parts that were found: the converter leaves those when the disk is full or the film is over. */
  emptyAt: number | null = null;
  get sawEmpty(): boolean {
    return this.emptyAt !== null;
  }
  /** Parts seen finished. They are not looked at again before the next refresh(); all others are, each time. */
  private known = new Set<number>();
  /**
   * Parts that should be gone but may still be there, because Windows doesn't delete a file that somebody has open: the
   * number and the time of that file. They don't count until a newer one has taken its place.
   */
  private unwanted = new Map<number, number>();

  constructor(private readonly dir: string, private readonly ext: 'ts' | 'm4s') {}

  path(n: number): string {
    return path.join(this.dir, `seg${n}.${this.ext}`);
  }

  /** List the folder (at a run's start and end). */
  refresh(): void {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      /* gone, or not readable now: has() looks for each part */
    }
    const before = this.known;
    this.known = new Set();
    for (const name of names) {
      const m = name.match(/^seg(\d+)\.(ts|m4s)$/);
      if (!m || m[2] !== this.ext) continue;
      const n = Number(m[1]);
      if (before.has(n)) this.known.add(n);
      else this.look(n);
    }
  }

  has(n: number): boolean {
    return this.known.has(n) || this.look(n);
  }

  /** The newest finished part of a run from `from` that stops before `stopBefore`; `from` - 1 when it has none yet. */
  newest(from: number, stopBefore: number | null): number {
    const end = stopBefore ?? Infinity;
    let newest = from - 1;
    for (const n of this.known) if (n > newest && n < end) newest = n;
    for (let n = newest + 1; n <= newest + LOOK_AHEAD && n < end; n++) if (this.has(n)) newest = n;
    return newest;
  }

  /** Its size in bytes, 0 when it isn't there. */
  size(n: number): number {
    return this.stat(n)?.size ?? 0;
  }

  /** Throw a part away, so that it is made again. */
  drop(n: number): void {
    this.known.delete(n);
    const file = this.stat(n);
    if (!file) return;
    this.unwanted.set(n, file.mtimeMs);
    try {
      fs.rmSync(this.path(n), { force: true });
      this.unwanted.delete(n);
    } catch {
      /* still being sent (Windows): look() tries again */
    }
  }

  /** Look for a part on disk. */
  private look(n: number): boolean {
    const file = this.stat(n);
    if (!file) return false;
    // An fMP4 part without any film still has its headers.
    const empty = file.size < (this.ext === 'm4s' ? 100 : 1);
    if (empty) this.emptyAt = Math.min(n, this.emptyAt ?? n);
    if (empty || this.unwanted.get(n) === file.mtimeMs) {
      this.drop(n);
      return false;
    }
    this.unwanted.delete(n);
    this.known.add(n);
    return true;
  }

  private stat(n: number): fs.Stats | undefined {
    try {
      return fs.statSync(this.path(n), { throwIfNoEntry: false });
    } catch {
      return undefined; // on its way out (Windows)
    }
  }
}
