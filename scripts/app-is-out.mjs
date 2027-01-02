#!/usr/bin/env node
/**
 * Says whether Vibe Worker can be had: `true` or `false`, as the server has it (APP_IS_OUT in server/src/services/workers/asking.ts).
 *
 *   node scripts/app-is-out.mjs
 *
 * By that a release is built with the app or without it (.github/workflows/release.yml, job "Version"). Read as text: that job
 * has nothing installed with which the server's own files could run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** What the text of asking.ts says. Anything but one plain yes or no is an error, or a release could leave the app out without a word. */
export function appIsOut(source) {
  const said = [...source.matchAll(/^export const APP_IS_OUT: boolean = (true|false);\r?$/gm)].map((m) => m[1]);
  if (said.length !== 1) throw new Error(`asking.ts should say once whether the app is out (export const APP_IS_OUT: boolean = true or false;), and says it ${said.length} times`);
  return said[0] === 'true';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(appIsOut(fs.readFileSync(new URL('../server/src/services/workers/asking.ts', import.meta.url), 'utf8')));
}
