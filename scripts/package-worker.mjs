#!/usr/bin/env node
/**
 * Builds the program folder of Vibe Worker, the program that lets another PC convert films for a Vibe server: what its setup
 * program puts on that PC.
 *
 *   npm run build                      # shared, and the program's page
 *   node scripts/fetch-ffmpeg.mjs --target windows-x64 --out build/ffmpeg
 *   node scripts/package-worker.mjs --target windows-x64 --version 1.0.70 --ffmpeg-dir build/ffmpeg
 *
 * Options (all but the last one are needed):
 *   --target <windows-x64|linux-x64>   this machine's own. Linux only to test the program: there is no setup program for it
 *   --version <x.y.z | vX.Y.Z>         what the program says of itself
 *   --ffmpeg-dir <dir>                 folder with ffmpeg(.exe), its licence and its source notice (scripts/fetch-ffmpeg.mjs)
 *   --out <dir>                        where it goes, in place of release/: a second version, to try an update, isn't one that is released
 *
 * Output: release/.worker-app-<target>/ with the program, ffmpeg and its two texts, LICENSE.txt, pages/ (web/worker/dist) and,
 * on Windows, the scripts of packaging/windows-worker/ and shared.ps1 for them (scripts/lib/shared-ps1.mjs). Nothing in it could be a server: no web app, help or fonts, and no ffprobe,
 * which a worker doesn't need. Beside it, in .worker-app-<target>.version, its version, for scripts/build-worker-installer.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { builtPage, bundle, hostTarget, makeProgram, parseArgs, root } from './lib/sea.mjs';
import { sharedPs1 } from './lib/shared-ps1.mjs';
import { noteVersion } from './lib/windows-setup.mjs';

const TARGETS = ['windows-x64', 'linux-x64'];

const log = (msg) => process.stdout.write(`[worker] ${msg}\n`);

async function main() {
  const { target, version: given = '', 'ffmpeg-dir': ffmpegDir, out: into = 'release' } = parseArgs(process.argv.slice(2));
  if (!TARGETS.includes(target)) throw new Error(`--target must be one of ${TARGETS.join(', ')}`);
  if (target !== hostTarget()) throw new Error(`${target} is built on a machine of its own kind, and this one is ${hostTarget()}`);
  const version = given.replace(/^v/, '');
  if (!/^[0-9A-Za-z.+-]+$/.test(version)) throw new Error(`Bad version "${given}"`);
  if (!ffmpegDir) throw new Error('--ffmpeg-dir is missing: the program uses no other FFmpeg than the one beside it');
  const page = builtPage(path.join(root, 'web', 'worker', 'dist'));
  const isWin = target === 'windows-x64';
  const exe = isWin ? '.exe' : '';

  const out = path.join(path.resolve(root, into), `.worker-app-${target}`);
  const work = path.join(path.resolve(root, into), `.work-worker-${target}`);
  noteVersion(out, null);
  for (const dir of [out, work]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }

  const main = path.join(work, 'worker.cjs');
  const modules = await bundle(main, { entry: path.join(root, 'server', 'src', 'worker-entry.ts'), version });
  log(`bundled Vibe Worker ${version} (${Math.round(fs.statSync(main).size / 1024)} KB, ${modules.length} modules)`);
  await makeProgram(path.join(out, `vibe-worker${exe}`), {
    main, nodeBin: process.execPath, platform: process.platform, work, log,
    // Nothing that is set on that PC for Node (NODE_OPTIONS) can reach into it, and node:sqlite's warning isn't for its log.
    options: { execArgv: ['--disable-warning=ExperimentalWarning'], execArgvExtension: 'none' },
  });

  for (const file of [`ffmpeg${exe}`, 'FFMPEG-LICENSE.txt', 'FFMPEG-SOURCE.txt']) fs.copyFileSync(path.join(path.resolve(ffmpegDir), file), path.join(out, file));
  fs.chmodSync(path.join(out, `ffmpeg${exe}`), 0o755);
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE.txt'));
  fs.cpSync(page, path.join(out, 'pages'), { recursive: true });
  if (isWin) {
    const read = (file) => fs.readFileSync(path.join(root, 'packaging', file), 'utf8');
    // Windows PowerShell 5.1 expects CRLF line endings.
    const write = (name, script) => fs.writeFileSync(path.join(out, name), script.replace(/\r?\n/g, '\r\n'));
    for (const f of fs.readdirSync(path.join(root, 'packaging', 'windows-worker')).filter((f) => f.endsWith('.ps1'))) write(f, read(`windows-worker/${f}`));
    write('shared.ps1', sharedPs1(read));
  }
  fs.rmSync(work, { recursive: true, force: true });
  noteVersion(out, version);
  log(`wrote ${path.relative(root, out)}: ${fs.readdirSync(out).join(', ')}`);
}

main().catch((e) => {
  process.stderr.write(`[worker] ${e.message}\n`);
  process.exit(1);
});
