#!/usr/bin/env node
/**
 * Builds the setup program of Vibe Worker (vibe-worker-<version>-windows-x64-setup.exe) from the folder that
 * scripts/package-worker.mjs makes. On Windows only: it compiles the icon with the C# compiler that comes with the .NET
 * Framework and packs everything with Inno Setup 6 (`choco install innosetup`, or set ISCC to ISCC.exe).
 *
 *   node scripts/package-worker.mjs --target windows-x64 --version 1.0.70 --ffmpeg-dir build/ffmpeg
 *   node scripts/build-worker-installer.mjs --version 1.0.70
 *
 * Options:
 *   --version <x.y.z | vX.Y.Z>   needed; the one that the folder was made with
 *   --fast                       packs less well in less time, to try it
 *
 * Output: release/vibe-worker-<version>-windows-x64-setup.exe and its .sha256, and build/VibeWorkerTray.exe. The setup program is
 * packaging/windows-worker/vibe-worker.iss, the icon VibeWorkerTray.cs next to it.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { root, run } from './lib/sea.mjs';

const own = path.join(root, 'packaging', 'windows-worker');
const log = (msg) => process.stdout.write(`[worker setup] ${msg}\n`);

function main() {
  const { values } = parseArgs({ options: { version: { type: 'string' }, fast: { type: 'boolean' } } });
  const version = (values.version ?? '').replace(/^v/, '');
  const numbers = /^(\d+\.\d+\.\d+)(?:[-+][0-9A-Za-z.+-]+)?$/.exec(version)?.[1];
  if (!numbers) throw new Error(`--version must be x.y.z, not "${values.version ?? ''}"`);
  if (process.platform !== 'win32') throw new Error('The setup program is built on Windows (it needs csc.exe and Inno Setup)');
  const app = path.join(root, 'release', '.worker-app-windows-x64');
  if (!fs.existsSync(path.join(app, 'vibe-worker.exe'))) throw new Error(`${app} not found: run scripts/package-worker.mjs first`);
  const iscc = [
    process.env.ISCC,
    ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((dir) => dir && path.join(dir, 'Inno Setup 6', 'ISCC.exe')),
  ].find((file) => file && fs.existsSync(file));
  if (!iscc) throw new Error('Inno Setup 6 not found: `choco install innosetup`, or set ISCC to the path of ISCC.exe');

  // For 64 bits, so that it sees the same registry as setup and its scripts.
  const tray = path.join(root, 'build', 'VibeWorkerTray.exe');
  fs.mkdirSync(path.dirname(tray), { recursive: true });
  run(path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/r:System.Windows.Forms.dll', `/out:${tray}`, path.join(own, 'VibeWorkerTray.cs'),
  ]);

  const out = path.join(root, 'release');
  const name = `vibe-worker-${version}-windows-x64-setup`;
  run(iscc, ['/Qp', `/DAppVersion=${version}`, `/DNumericVersion=${numbers}.0`, `/DSourceDir=${app}`, `/DTrayExe=${tray}`, `/DOutputDir=${out}`,
    `/DOutputBase=${name}`, ...(values.fast ? ['/DFast'] : []), path.join(own, 'vibe-worker.iss')]);
  const exe = path.join(out, `${name}.exe`);
  const bytes = fs.readFileSync(exe);
  fs.writeFileSync(`${exe}.sha256`, `${createHash('sha256').update(bytes).digest('hex')}  ${name}.exe\n`);
  log(`wrote ${path.relative(root, exe)} (${(bytes.length / 1048576).toFixed(1)} MB) and its .sha256`);
}

try {
  main();
} catch (e) {
  process.stderr.write(`[worker setup] ${e.message}\n`);
  process.exit(1);
}
