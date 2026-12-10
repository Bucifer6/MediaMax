/**
 * Helper processes of the server (the Beat This! model runner) in the standalone build. A Node or Docker install forks
 * each helper from its own script file; the standalone executable has only its one embedded script, so it starts a
 * copy of itself with `--vibe-child=<name>` instead, and sea-entry.ts runs that helper there without loading any of
 * the server (no database, no restores, no listeners).
 */
import { fork, spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { isSea } from 'node:sea';

/** Helpers that can run as a child of the standalone executable. */
export const CHILD_NAMES = ['beat-this'] as const;
export type ChildName = (typeof CHILD_NAMES)[number];

const FLAG = '--vibe-child=';

/**
 * The helper this process should be, from argv[1] or argv[2] (Node SEA repeats the executable in argv[1]); null for
 * the server itself. Only a known helper name counts.
 */
export function childMode(argv: string[] = process.argv): ChildName | null {
  for (const a of argv.slice(1, 3)) {
    if (typeof a === 'string' && a.startsWith(FLAG)) {
      const name = a.slice(FLAG.length);
      return (CHILD_NAMES as readonly string[]).includes(name) ? (name as ChildName) : null;
    }
  }
  return null;
}

/**
 * Start a helper with an IPC channel: in the standalone build a copy of this executable in child mode, otherwise
 * `script` forked with Node. `sea` is for tests.
 */
export function startChild(name: ChildName, script: string, opts: { stdio: StdioOptions; windowsHide?: boolean }, sea: boolean = isSea()): ChildProcess {
  if (sea) return spawn(process.execPath, [`${FLAG}${name}`], { stdio: opts.stdio, windowsHide: opts.windowsHide ?? true });
  return fork(script, [], { stdio: opts.stdio, windowsHide: opts.windowsHide ?? true });
}
