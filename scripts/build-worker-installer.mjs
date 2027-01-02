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
 *   --out <dir>                  where that folder is and the setup program goes, in place of release/
 *
 * Output: release/vibe-worker-<version>-windows-x64-setup.exe and its .sha256, and build/VibeWorkerTray.exe. With --out all three are in
 * that folder, so that two versions can be built at the same time. The setup program is packaging/windows-worker/vibe-worker.iss, the icon
 * VibeWorkerTray.cs next to it.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { root, run } from './lib/sea.mjs';
import { checkVersion, compileTray, findIscc, writeSha256 } from './lib/windows-setup.mjs';

const own = path.join(root, 'packaging', 'windows-worker');
const log = (msg) => process.stdout.write(`[worker setup] ${msg}\n`);

function main() {
  const { values } = parseArgs({ options: { version: { type: 'string' }, fast: { type: 'boolean' }, out: { type: 'string', default: 'release' } } });
  const version = (values.version ?? '').replace(/^v/, '');
  const numbers = /^(\d+\.\d+\.\d+)(?:[-+][0-9A-Za-z.+-]+)?$/.exec(version)?.[1];
  if (!numbers) throw new Error(`--version must be x.y.z, not "${values.version ?? ''}"`);
  if (process.platform !== 'win32') throw new Error('The setup program is built on Windows (it needs csc.exe and Inno Setup)');
  const out = path.resolve(root, values.out);
  const app = path.join(out, '.worker-app-windows-x64');
  checkVersion(app, version);
  const iscc = findIscc();
  // (Not into release/: what lies there can be taken for something to publish.)
  const tray = path.join(out === path.join(root, 'release') ? path.join(root, 'build') : out, 'VibeWorkerTray.exe');
  compileTray(path.join(own, 'VibeWorkerTray.cs'), tray, [`/win32icon:${path.join(own, 'vibe-worker.ico')}`, '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll']);

  const name = `vibe-worker-${version}-windows-x64-setup`;
  run(iscc, ['/Qp', `/DAppVersion=${version}`, `/DNumericVersion=${numbers}.0`, `/DSourceDir=${app}`, `/DTrayExe=${tray}`, `/DOutputDir=${out}`,
    `/DOutputBase=${name}`, ...(values.fast ? ['/DFast'] : []), path.join(own, 'vibe-worker.iss')]);
  const exe = path.join(out, `${name}.exe`);
  const size = writeSha256(exe);
  log(`wrote ${path.relative(root, exe)} (${(size / 1048576).toFixed(1)} MB) and its .sha256`);
}

try {
  main();
} catch (e) {
  process.stderr.write(`[worker setup] ${e.message}\n`);
  process.exit(1);
}
