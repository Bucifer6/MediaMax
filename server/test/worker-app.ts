// Vibe Worker as it is on another PC: a folder with its program, FFmpeg beside it and the pages, and the folders in which it keeps what it knows. The program is
// the bundle that is packed (scripts/lib/sea.mjs), run by a copy of node: that is all it needs, and it takes a second instead of ten.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '../../scripts/lib/sea.mjs';
import { config } from '../src/config.ts';
import { removeAll, until } from './film-fake.ts';

/** What the program says when it is up. The one here is packed as this version, which no release has. */
export const VERSION = '9.9.9';
const IS_UP = `Vibe Worker ${VERSION}`;
const windows = process.platform === 'win32';
const exe = windows ? '.exe' : '';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-app-'));
/** Everything that was started here and may still run. */
const running = new Set<ReturnType<typeof start>>();
after(async () => {
  for (const p of running) await p.kill();
  await removeAll(root);
});
// (mkdtemp opens its folder for nobody else, and `asNobody` has to get at the program in it.)
fs.chmodSync(root, 0o755);

/** The program folder. */
export const program = path.join(root, 'program');
export const ffmpeg = path.join(program, `ffmpeg${exe}`);
const node = path.join(program, `vibe-worker${exe}`);
const code = path.join(program, 'worker.cjs');

/** Where a program of this name is that is started without a folder, as the system finds it. */
function onPath(name: string): string {
  if (path.isAbsolute(name)) return name;
  const found = (process.env.PATH ?? '').split(path.delimiter).map((folder) => path.join(folder, name + exe)).find((file) => fs.existsSync(file));
  assert.ok(found, `${name} is installed`);
  return found;
}

export const entryOf = (file: string) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));
fs.mkdirSync(path.join(program, 'pages'), { recursive: true });
fs.writeFileSync(path.join(program, 'pages', 'index.html'), '<!doctype html><title>Vibe Worker</title>');
// (Copies: a link to node would lead the program to node's own folder.)
fs.copyFileSync(process.execPath, node);
fs.copyFileSync(onPath(config.ffmpeg), ffmpeg);
for (const file of [node, ffmpeg]) fs.chmodSync(file, 0o755);
/** Every module that is in the program, from the root of the repository. */
export const modules = await bundle(code, { entry: entryOf('worker-entry.ts'), version: VERSION });

/**
 * On Windows: runs the program that it is told, by this same account, but without its privileges. Where the tests run it is an administrator, and may have the
 * ones to back up and to restore switched on (git's bash does that, for all that is started from it): with them node writes also where the folder says no.
 */
const withoutPrivileges = path.join(root, 'without-privileges.ps1');
fs.writeFileSync(withoutPrivileges, `
Add-Type -Name Token -Namespace Own -MemberDefinition @'
[DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
[DllImport("advapi32.dll", SetLastError = true)] public static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, IntPtr now, int size, IntPtr before, IntPtr needed);
'@
$token = [IntPtr]::Zero
# 0x28: to ask for its privileges and to change them.
if (-not [Own.Token]::OpenProcessToken([Diagnostics.Process]::GetCurrentProcess().Handle, 0x28, [ref]$token)) { throw 'no way to the privileges' }
if (-not [Own.Token]::AdjustTokenPrivileges($token, $true, [IntPtr]::Zero, 0, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'the privileges are as they were' }
$program = $args[0]
$rest = @($args | Select-Object -Skip 1)
& $program @rest
exit $LASTEXITCODE
`);

let homes = 0;
/** A PC of its own: the folders of the program are there as setup leaves them, with nothing in them but the key for its page. */
export function newHome() {
  const home = path.join(root, `home-${++homes}`);
  const base = windows ? home : path.join(home, '.vibe-worker-app');
  const [settings, page] = [path.join(base, 'Vibe Worker'), path.join(base, 'Vibe Worker Page')];
  const [key, logs] = [path.join(page, 'key'), path.join(page, 'logs')];
  for (const folder of [settings, key, logs]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(key, 'page.key'), crypto.randomBytes(32));
  return { home, settings, page, key, logs };
}
export type Home = ReturnType<typeof newHome>;

/**
 * Starts the program for this PC. `env`: more of its environment. `first`: code that runs before the program does. `file`: another one than the program.
 * `asNobody`: for root, who may do everything, by an account without rights, and on Windows without privileges. (There `kill` doesn't reach the program itself.)
 * As a tray app it has an input, which its icon holds open for as long as that is there.
 */
export function start({ home }: Home, args: string[] = [], { env = {}, first, file = code, asNobody = false }: { env?: Record<string, string>; first?: string; file?: string; asNobody?: boolean } = {}) {
  // What this process has is left out, since the tests run with settings of their own. (Windows knows ProgramData in any spelling.)
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^((VIBE|KINORA|MEDIAMAX)_.*|PORT|HOME|PROGRAMDATA|NODE_OPTIONS|NODE_EXTRA_CA_CERTS)$/i.test(name)));
  if (first) fs.writeFileSync(path.join(home, 'first.cjs'), first);
  const command = [node, ...(first ? ['--require', path.join(home, 'first.cjs')] : []), file, ...args];
  if (asNobody && windows) command.unshift('powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', withoutPrivileges);
  const p = spawn(command[0], command.slice(1), {
    cwd: home, stdio: [args.includes('--tray') ? 'pipe' : 'ignore', 'pipe', 'pipe'], env: { ...own, ...(windows ? { ProgramData: home } : { HOME: home }), ...env },
    ...(asNobody && !windows && { uid: 65534, gid: 65534 }),
  });
  let said = '';
  for (const out of [p.stdout!, p.stderr!]) out.on('data', (d) => (said += d));
  const ended = once(p, 'close').then(([exitCode]) => {
    running.delete(one);
    return exitCode as number | null;
  });
  const one = {
    said: () => said,
    /** Its exit code, once it is over by itself and has said everything. */
    exitCode: async () => {
      await until(() => `the program is over: ${said}`, () => !running.has(one), 30_000);
      return ended;
    },
    isUp: () => until(() => `the program is up, and says so: ${said}`, () => said.includes(IS_UP), 30_000),
    /** Its icon is gone. */
    endInput: () => void p.stdin!.end(),
    /** Ends it hard. */
    kill: async () => {
      p.kill('SIGKILL');
      await ended;
    },
  };
  running.add(one);
  return one;
}
