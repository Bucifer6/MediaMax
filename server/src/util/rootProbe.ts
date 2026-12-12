import path from 'node:path';
import { withTimeout } from './timeout.js';

/**
 * Checks on a library folder still waiting for an answer, by kind of check and folder. On a share that stopped
 * answering for good (an NFS hard mount whose server is off) such a call never returns, and each one holds one of
 * libuv's threads: a check made by every poll and every scan would take them all within hours, and then no file could
 * be read anywhere on the server (web pages, HLS segments). So a folder gets one check of a kind at a time: callers
 * share the one still pending, each waiting no longer than its own time limit, and a new call is made only once the
 * last one has answered.
 */
const pending = new Map<string, Promise<unknown>>();

export function probeRoot<T>(root: string, kind: 'access' | 'list', call: () => Promise<T>, ms: number, fallback: T, onTimeout?: () => void): Promise<T> {
  const resolved = path.resolve(root);
  const key = `${kind}:${process.platform === 'win32' ? resolved.toLowerCase() : resolved}`;
  let p = pending.get(key) as Promise<T> | undefined;
  if (!p) {
    const started = call();
    const done = () => pending.delete(key);
    started.then(done, done);
    pending.set(key, (p = started));
  }
  return withTimeout(p, ms, fallback, onTimeout);
}
