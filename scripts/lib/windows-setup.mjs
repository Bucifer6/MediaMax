/** What building a setup program for Windows needs: the C# compiler, Inno Setup, the checksum, and the version that a folder was packed as. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { run } from './sea.mjs';

/** Inno Setup's compiler. */
export function findIscc(env = process.env) {
  const places = [env.ISCC, ...[env['ProgramFiles(x86)'], env.ProgramFiles].map((dir) => dir && path.join(dir, 'Inno Setup 6', 'ISCC.exe'))];
  const iscc = places.find((file) => file && fs.existsSync(file));
  if (!iscc) throw new Error('Inno Setup 6 not found: `choco install innosetup`, or set ISCC to the path of ISCC.exe');
  return iscc;
}

/**
 * Compiles a C# program with windows with the compiler that comes with the .NET Framework. For 64 bits, so that it sees the same registry as setup and its scripts.
 * `more`: what else the compiler is told (/r:…, /win32icon:…).
 */
export function compileTray(source, out, more = []) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const csc = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  run(csc, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/r:System.Windows.Forms.dll', ...more, `/out:${out}`, source]);
}

/** Writes the checksum of a file beside it. Gives the file's size. */
export function writeSha256(file) {
  const bytes = fs.readFileSync(file);
  fs.writeFileSync(`${file}.sha256`, `${createHash('sha256').update(bytes).digest('hex')}  ${path.basename(file)}\n`);
  return bytes.length;
}

/* The version of a packed folder stands beside it, for all that is in it goes onto the PC. */
const versionFile = (folder) => `${folder}.version`;
/** null: nobody can say it, for the folder is just being packed. */
export function noteVersion(folder, version) {
  if (version === null) fs.rmSync(versionFile(folder), { force: true });
  else fs.writeFileSync(versionFile(folder), `${version}\n`);
}
/** Stops when the folder isn't there whole, or was packed as another version. */
export function checkVersion(folder, version) {
  const its = fs.existsSync(folder) && fs.existsSync(versionFile(folder)) ? fs.readFileSync(versionFile(folder), 'utf8').trim() : null;
  if (its === null) throw new Error(`${folder} isn't packed: run scripts/package-worker.mjs --version ${version} first`);
  if (its !== version) throw new Error(`${folder} was packed as ${its}, not ${version}: run scripts/package-worker.mjs --version ${version} first`);
}
