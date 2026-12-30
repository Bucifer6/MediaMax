/**
 * Whether a film's file can be read fast enough. When a conversion doesn't keep up, a slow disk or network share can be the
 * reason: a smaller picture would be of no use then. So some of the file is read, at a place where the converter hasn't been
 * yet (what it has read would come out of memory).
 */
import fs from 'node:fs';
import path from 'node:path';

const MB = 1024 ** 2;
/** Read this much at a time; and what is less than that at the end of a file says nothing. */
const PIECE = MB;
/** Fast enough: this many times as fast as the film plays. The converter needs some of that for itself while this is read. */
const ENOUGH = 2;

interface OpenFile {
  stat(): Promise<{ size: number }>;
  read(into: Uint8Array, offset: number, length: number, at: number): Promise<{ bytesRead: number }>;
  close(): Promise<void>;
}
/** How a file is read here, for how long and how much of it at most. An object, so that tests can put their own disk in its place. */
export const disk = {
  open: (file: string): Promise<OpenFile> => fs.promises.open(file, 'r'),
  ms: 1500,
  bytes: 64 * MB,
  now: () => performance.now(),
};

/**
 * The folders of reads that have not come back in time. Each of them keeps a thread of the pool (threadpool.ts), so nobody
 * is sent there again before it has.
 */
const late = new Set<{ folder: string }>();

export type Reading = 'fine' | 'slow';
/** 'gone': it can't be opened, or read. 'end': there is nothing to test, for too little is left there, or its size or length isn't known. */
export type FileReading = Reading | 'gone' | 'end';

/**
 * Reads the file from `at` on. The answer is there after `disk.ms`, whatever the disk does; a read that comes back later
 * closes the file then.
 */
function read(file: string, place: (size: number) => { at: number; need: number }, stop?: AbortSignal): Promise<FileReading> {
  const folder = path.dirname(file);
  if (stop?.aborted || [...late].some((l) => l.folder === folder)) return Promise.resolve('slow');
  const me = { folder };
  let over = false;
  /** What there is to say so far: nothing has been read yet. */
  let soFar = (): Reading => 'slow';
  const reads = async (): Promise<FileReading> => {
    const handle = await disk.open(file);
    try {
      const { size } = await handle.stat();
      const { at, need } = place(size);
      if (!(size - at >= PIECE)) return 'end';
      // (No more than a second of film at a time, or there would be too few of them to tell the speed by.)
      const piece = Buffer.allocUnsafe(Math.max(1, Math.min(PIECE, Math.ceil(need))));
      const begun = disk.now();
      const passed = () => disk.now() - begun;
      let bytes = 0;
      soFar = () => (bytes >= (ENOUGH * need * passed()) / 1000 ? 'fine' : 'slow');
      while (!over && bytes < disk.bytes && passed() < disk.ms) {
        const { bytesRead } = await handle.read(piece, 0, piece.length, at + bytes);
        if (!bytesRead) break;
        bytes += bytesRead;
      }
      return soFar();
    } finally {
      await handle.close();
    }
  };
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      over = true;
      late.add(me);
      resolve(soFar());
    };
    const timer = setTimeout(end, disk.ms);
    stop?.addEventListener('abort', end, { once: true });
    void reads().catch(() => 'gone' as const).then((answer) => {
      clearTimeout(timer);
      stop?.removeEventListener('abort', end);
      late.delete(me);
      resolve(answer);
    });
  });
}

/** What can't be tested counts as fine. (When it can't be opened, or read, the converter will say what is wrong with it.) */
export const orFine = (is: FileReading): Reading => (is === 'slow' ? 'slow' : 'fine');

/** Whether the file gives twice this many bytes a second, from this byte on. `stop` ends it: the answer means nothing then. */
export const testReading = (file: string, atByte: number, needBytesPerSec: number, stop?: AbortSignal): Promise<FileReading> =>
  read(file, () => ({ at: atByte, need: needBytesPerSec }), stop);

/** The same for a film of this length, from this second of it on, for one who needn't know when it couldn't be tested. */
export const testFilmReading = (file: string, second: number, seconds: number, stop?: AbortSignal): Promise<Reading> =>
  readingOrGone(file, second, seconds, stop).then(orFine);

/** The same for one who has to know that. */
export const readingOrGone = (file: string, second: number, seconds: number, stop?: AbortSignal): Promise<FileReading> =>
  read(file, (size) => ({ at: Math.floor((size * second) / seconds), need: size / seconds }), stop);
