/**
 * Entry point of the standalone executable (scripts/package.mjs bundles this file). `--vibe-child=<name>` runs one of
 * the server's helper processes (childMode.ts) and nothing else; anything else starts the server (index.ts). The
 * imports are dynamic so a helper never loads the server's modules (database, restores, scheduler).
 */
import { childMode } from './childMode.js';

const child = childMode();
if (child === 'beat-this') void import('./services/dj/beatThisChild.js');
else void import('./index.js');
