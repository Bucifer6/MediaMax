#!/usr/bin/env node
/**
 * Looks whether a release has every file it must have, before it is published (.github/workflows/release.yml).
 *
 *   node scripts/release-files.mjs <dir> <version> [--with-app]
 *
 * Each file is asked for by its exact name: "some .exe" would also be the setup program of Vibe Worker, and the release
 * would go out without the server's. It must hold something and have its line in SHA256SUMS.txt, by which the updater
 * and people at home check what they have fetched. The apps for phones and TVs are optional and not asked for.
 *
 * Exit code 1 with a line for each fault.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** The names of the files a release must have. `app`: also Vibe Worker's setup program. */
export function filesOf(version, { app }) {
  return [
    `vibe-${version}-windows-x64-setup.exe`,
    `vibe-${version}-windows-x64.zip`,
    `vibe-${version}-linux-x64.tar.gz`,
    `vibe-${version}-linux-arm64.tar.gz`,
    ...(app ? [`vibe-worker-${version}-windows-x64-setup.exe`] : []),
  ];
}

/** What is wrong with the files in `dir`, a sentence for each fault; none when the release can go out. */
export function missingFiles(dir, version, { app }) {
  const there = fs.readdirSync(dir);
  const sums = there.includes('SHA256SUMS.txt') ? fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8') : '';
  const listed = new Set(sums.split(/\r?\n/).map((line) => /^[0-9a-f]{64} [ *](.+)$/.exec(line)?.[1]));
  const faults = [];
  for (const file of filesOf(version, { app })) {
    if (!there.includes(file)) {
      faults.push(`${file} is missing`);
      continue;
    }
    if (fs.statSync(path.join(dir, file)).size === 0) faults.push(`${file} is empty`);
    if (!listed.has(file)) faults.push(`${file} has no line in SHA256SUMS.txt`);
  }
  // Every setup program and archive that lies there is published, so one of another version would go out with the right ones.
  for (const file of there) {
    const other = /-(\d+\.\d+\.\d+.*?)-(?:windows|linux)-/.exec(file)?.[1];
    if (other && other !== version && filesOf(other, { app }).includes(file)) faults.push(`${file} is not of version ${version}`);
  }
  return faults;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Strict: a mistyped --with-app must stop here, not leave out a file.
  const { values, positionals } = parseArgs({ options: { 'with-app': { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 2) throw new Error('Usage: node scripts/release-files.mjs <dir> <version> [--with-app]');
  const [dir, version] = positionals;
  const faults = missingFiles(dir, version, { app: !!values['with-app'] });
  for (const fault of faults) console.log(`::error::${fault}`);
  if (faults.length) process.exitCode = 1;
  else console.log(`Every file of ${version} is there`);
}
