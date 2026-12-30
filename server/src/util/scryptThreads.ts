/**
 * The keys of passwords and PINs (scrypt), worked out on a few threads of their own.
 *
 * Each of them takes 16 MB for about 40 ms. On Linux the C library gives that back to the thread that had it and not to the system, and crypto.scrypt runs on
 * whichever thread of the pool is free: with the server's 64 threads (threadpool.ts) about 1 GB stayed in use once each had had its turn. Here one thread is
 * enough as long as they come one after the other, and there are never more than a few. And the pool stays free for files.
 */
import crypto from 'node:crypto';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { logger } from './log.js';

const log = logger('auth');

const COST = { N: 16384, r: 8, p: 1 };
/** So many at most. */
export const MOST_THREADS = Math.min(4, os.availableParallelism());

interface Wanted {
  secret: string;
  salt: Buffer;
  len: number;
  resolve: (key: Buffer) => void;
  reject: (e: Error) => void;
}
interface KeyThread { worker: Worker; waiting: Map<number, Wanted> }

// Plain JS so it runs from both the TypeScript sources (tests) and the build without a separate file.
const SRC = `
const { parentPort } = require('node:worker_threads');
const { scryptSync } = require('node:crypto');
parentPort.on('message', ({ id, secret, salt, len, cost }) => {
  try {
    parentPort.postMessage({ id, key: scryptSync(secret, salt, len, cost) });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});`;

const threads: KeyThread[] = [];
let last = 0;

/** An object, so that tests can put their own `start` in its place. */
export const keyThreads = {
  /** (They need nothing of this program's: neither its environment nor what it was started with.) */
  start: () => new Worker(SRC, { eval: true, name: 'passwords', execArgv: [], env: {} }),
  /** Tests only. */
  end: async () => void (await Promise.all(threads.map(({ worker }) => worker.terminate()))),
};

/** Without a thread: just as quick, but the memory stays in use. */
function inPool({ secret, salt, len, resolve, reject }: Wanted) {
  try {
    crypto.scrypt(secret, salt, len, COST, (e, key) => (e ? reject(e) : resolve(key)));
  } catch (e) {
    reject(e as Error); // it is no text
  }
}

function begin(): KeyThread {
  const it: KeyThread = { worker: keyThreads.start(), waiting: new Map() };
  it.worker.on('message', ({ id, key, error }: { id: number; key?: Uint8Array; error?: string }) => {
    const wanted = it.waiting.get(id);
    it.waiting.delete(id);
    if (!it.waiting.size) it.worker.unref();
    if (key) wanted?.resolve(Buffer.from(key));
    else wanted?.reject(new Error(error));
  }).on('error', (e: Error) => log.warn(`A thread that checks passwords has ended: ${e.message}`)).on('exit', () => {
    threads.splice(threads.indexOf(it), 1);
    for (const wanted of it.waiting.values()) inPool(wanted);
    it.waiting.clear();
  });
  threads.push(it);
  return it;
}

/** One that has nothing to do, else a new one, else the one with the least to do. */
function threadNow(): KeyThread {
  const [least] = [...threads].sort((a, b) => a.waiting.size - b.waiting.size);
  if (least && (!least.waiting.size || threads.length >= MOST_THREADS)) return least;
  try {
    return begin();
  } catch (e) {
    if (least) return least;
    throw e;
  }
}

export function scrypt(secret: string, salt: Buffer, len: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const wanted = { secret, salt, len, resolve, reject };
    try {
      const { worker, waiting } = threadNow();
      const id = ++last;
      // A program ends only when nobody waits for a key any more.
      worker.ref();
      // (A copy of the salt: a small Buffer lies in a larger one, and all of that would go along.)
      worker.postMessage({ id, secret, salt: new Uint8Array(salt), len, cost: COST });
      waiting.set(id, wanted);
    } catch (e) {
      log.warn(`No thread to check passwords: ${(e as Error).message}`);
      inPool(wanted);
    }
  });
}
