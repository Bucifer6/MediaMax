// What the tests of film conversions share: the fake converter (fake-converter.mjs) in place of the real one, and waiting.
import { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { converterSpawn } from '../src/services/transcoder.ts';

export const FAKE = fileURLToPath(new URL('./fake-converter.mjs', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-fake-'));
/** For a test's own folder at its end. Windows doesn't remove what a program that is just ending still has open. */
export const REMOVE = { recursive: true, force: true, maxRetries: 20, retryDelay: 100 };
after(() => fs.rmSync(dir, REMOVE));
const realRun = converterSpawn.run;
afterEach(() => {
  converterSpawn.run = realRun;
});

/** What a fake converter writes into its log. */
export interface Line { event: 'start' | 'part' | 'end' | 'key'; key?: string; pid: number; from: number; at: number; part?: number; t?: number | null; preset?: string; seconds?: number; code?: number; args?: string[] }
/** How a run behaves (see fake-converter.mjs). */
export type FakeEnv = Record<string, string | number>;

let logs = 0;
/** Until the end of the test local converters are fake ones. `env`: how each run behaves, counted from 1. */
export function fakeConverter(env: (run: number) => FakeEnv = () => ({})) {
  const file = path.join(dir, `log-${++logs}.jsonl`);
  fs.writeFileSync(file, '');
  let run = 0;
  converterSpawn.run = (_file, args, o) => spawn(process.execPath, [FAKE, ...args], { ...o, env: { ...process.env, FAKE_LOG: file, ...Object.fromEntries(Object.entries(env(++run)).map(([k, v]) => [k, String(v)])) } });
  const lines = () => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l) as Line);
  return {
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
export const twice = (parts: number[]) => parts.filter((n, i) => parts.indexOf(n) !== i);
export const option = (l: { args?: string[] }, name: string) => (l.args!.includes(name) ? l.args![l.args!.indexOf(name) + 1] : null);

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(what: string, ok: () => boolean, ms = 10_000) {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > ms) assert.fail(`Waited ${ms} ms: ${what}`);
    await sleep(20);
  }
}
