// What the tests of film conversions share: the fake converter (fake-converter.mjs) in place of the real one, and waiting.
import { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { converterSpawn, hasEncoder } from '../src/services/transcoder.ts';

export const FAKE = fileURLToPath(new URL('./fake-converter.mjs', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-fake-'));
/**
 * Takes a test's own folder away at its end: wait for it. Windows doesn't remove what a program that is just ending still has open, nor the folder it works in,
 * so all of it is tried again until that program is gone, for 10 s at most. (Not by `maxRetries`: fs.rmSync doesn't try again for an empty folder in use, and
 * fs.promises.rm does at each level of the folder, which together takes almost 8 minutes for something that stays.)
 */
export async function removeAll(folder: string) {
  for (const begun = Date.now(); ; await sleep(100)) {
    try {
      return await fs.promises.rm(folder, { recursive: true, force: true });
    } catch (e) {
      if (Date.now() - begun >= 10_000) throw e;
    }
  }
}
after(() => removeAll(dir));
const realRun = converterSpawn.run;
afterEach(() => {
  converterSpawn.run = realRun;
});

/** What a fake converter writes into its log. */
export interface Line { event: 'start' | 'part' | 'end' | 'key'; key?: string; pid: number; from: number; at: number; part?: number; t?: number | null; preset?: string; seconds?: number; code?: number; args?: string[] }
/** How a run behaves (see fake-converter.mjs). */
export type FakeEnv = Record<string, string | number>;

let logs = 0;
/** Until the end of the test local converters are fake ones. `env`: how each run behaves, counted from 1, or by its command. */
export function fakeConverter(env: (run: number, args: string[]) => FakeEnv = () => ({})) {
  const file = path.join(dir, `log-${++logs}.jsonl`);
  fs.writeFileSync(file, '');
  let run = 0;
  converterSpawn.run = (_file, args, o) => spawn(process.execPath, [FAKE, ...args], { ...o, env: { ...process.env, FAKE_LOG: file, ...Object.fromEntries(Object.entries(env(++run, args)).map(([k, v]) => [k, String(v)])) } });
  const lines = () => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l) as Line);
  return {
    /** How many runs have been begun. (`runs` has one as soon as its program is there, which can take seconds on a busy computer.) */
    get begun() { return run; },
    get runs() { return lines().filter((l) => l.event === 'start'); },
    /** Every finished part, in the order they were made. */
    get parts() { return lines().filter((l) => l.event === 'part').map((l) => l.part!); },
    get ends() { return lines().filter((l) => l.event === 'end'); },
    /** Everything, in the order in which it happened. */
    get log() { return lines(); },
    /** Every key it has read. */
    get keys() { return lines().filter((l) => l.event === 'key').map((l) => l.key!); },
  };
}
export type Run = { args: string[]; stdin: unknown; sent: string[]; p: ChildProcess };
/** The fake converter; `sent`: every signal and every key that a run of it gets. The signals to pause are only written down. */
export function listenedTo(env?: (run: number) => FakeEnv) {
  const fake = fakeConverter(env);
  const spawnIt = converterSpawn.run;
  const runs: Run[] = [];
  converterSpawn.run = (file, args, o) => {
    const p = spawnIt(file, args, o);
    const run: Run = { args, stdin: (o.stdio as unknown[])[0], sent: [], p };
    const kill = p.kill.bind(p);
    p.kill = (signal) => {
      run.sent.push(String(signal));
      return signal === 'SIGSTOP' || signal === 'SIGCONT' || kill(signal);
    };
    if (p.stdin) {
      const write = p.stdin.write.bind(p.stdin) as (d: string) => boolean;
      p.stdin.write = ((d: string) => {
        run.sent.push(d);
        return write(d);
      }) as typeof p.stdin.write;
    }
    runs.push(run);
    return p;
  };
  return { fake, runs };
}
/** What a run gets to pause and to go on. */
export const PAUSE_WORDS = { signals: ['SIGSTOP', 'SIGCONT'], keys: ['p', 'u'] } as const;
export const twice = (parts: number[]) => parts.filter((n, i) => parts.indexOf(n) !== i);
export const option = (l: { args?: string[] }, name: string) => (l.args!.includes(name) ? l.args![l.args!.indexOf(name) + 1] : null);

/** Why a test that needs these encoders is left out: the converter here lacks one. (The one that comes with Vibe has them all.) */
export const lacking = (...encoders: string[]): string | false => encoders.filter((e) => !hasEncoder(e)).map((e) => `no ${e}`)[0] ?? false;

/** The n-th run is begun within `ms`. Then its program gets the time that it needs to be there. */
export async function begins(what: string, fake: { begun: number; runs: Line[] }, n: number, ms: number) {
  await until(what, () => fake.begun === n, ms);
  await until(`${what}: its program`, () => fake.runs.length === n);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** `what`: for the message when it doesn't come. A function says how things are by then. */
export async function until(what: string | (() => string), ok: () => boolean, ms = 10_000) {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > ms) assert.fail(`Waited ${ms} ms: ${typeof what === 'string' ? what : what()}`);
    await sleep(20);
  }
}
/** The same, but the server does nothing meanwhile (it runs in this process): what the converter does until then it sees all at once. */
export function untilUnseen(what: string, ok: () => boolean, ms = 10_000) {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > ms) assert.fail(`Waited ${ms} ms: ${what}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
}
