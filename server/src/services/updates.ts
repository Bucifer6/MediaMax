/**
 * Server updates from GitHub releases.
 *
 * Finding: the "check-updates" scheduled task (every 12 hours unless Admin → Updates turns it off) and the
 * Check now button read the repository's releases and remember the newest one.
 *
 * Installing (Update now, or automatically when Admin → Updates allows it): only an install made by the Windows
 * setup program updates itself. Setup stops Vibe, upgrades it in the folder it is in (keeping tray or service mode,
 * the port and the data) and starts it again. Three ways to run setup, best first:
 *   - the "Vibe updater" scheduled task that setup registers (update-vibe.ps1, running as SYSTEM, startable by any
 *     signed-in user): the server only writes the version wanted to <data>/update-request.json and starts the task.
 *     That only reads the file, knows by its id whether it is a new request, and leaves it to the server to clear it
 *     away. It downloads the release from GitHub itself, checks it against SHA256SUMS.txt and runs setup. No Windows
 *     permission prompt and nobody at the server. In tray mode a small helper, running as the signed-in user, waits
 *     for the task and starts the tray app again (setup can't: it runs as SYSTEM there);
 *   - background service without that task (installs made before it existed): the server downloads and checks
 *     setup and runs it through a one-off "Vibe update" scheduled task, so setup is not part of the server's own
 *     task, which setup ends;
 *   - tray app without that task: with Start-Process -Verb RunAs, so Windows asks that user for permission, as
 *     setup needs administrator rights. Such installs are never updated automatically; installing this way once
 *     registers the task, and later updates need no prompt.
 * Docker, the Linux and macOS binaries and the portable zip cannot replace themselves (the image, or root-owned files),
 * so they get the steps to update instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { isSea } from 'node:sea';
import type { UpdateInstallKind, UpdateRelease, UpdateStatus, AppUpdateInfo } from '@mediamax/shared';
import { config } from '../config.js';
import { getKv, getSettings, setKv } from './settings.js';
import { events } from './events.js';
import { logActivity } from './activity.js';
import { logger } from '../util/log.js';
import { HttpError, conflict } from '../util/errors.js';
import { runningAsSystem } from '../util/winpaths.js';
import { trimTrailingSlashes } from '../util/misc.js';
import { compareSemver } from '../util/semver.js';

const log = logger('updates');

/** owner/name of the GitHub repository releases come from (MEDIAMAX_UPDATE_REPO / KINORA_UPDATE_REPO for forks). */
const updateRepo = () => process.env.MEDIAMAX_UPDATE_REPO || 'Bucifer6/MediaMax';
const apiBase = () => trimTrailingSlashes(process.env.MEDIAMAX_UPDATE_API || 'https://api.github.com');
const UPDATE_TASK = 'Vibe update';
const UPDATER_TASK = 'Vibe updater';

/* ------------------------------ versions ------------------------------ */

export { compareSemver };

/* ------------------------------ install kind ------------------------------ */

export function detectInstall(opts: { platform?: NodeJS.Platform; sea?: boolean; exeDir?: string; exists?: (p: string) => boolean } = {}): UpdateInstallKind {
  const platform = opts.platform ?? process.platform;
  const exists = opts.exists ?? fs.existsSync;
  const sea = opts.sea ?? isSea();
  const exeDir = opts.exeDir ?? path.dirname(process.execPath);
  if (exists('/.dockerenv') || exists('/run/.containerenv')) return 'docker';
  if (!sea) return 'source';
  if (platform === 'win32') return exists(path.join(exeDir, 'unins000.exe')) ? 'windows-setup' : 'windows-portable';
  if (platform === 'darwin') return 'macos';
  return 'linux';
}

const MANUAL_STEPS: Record<Exclude<UpdateInstallKind, 'windows-setup'>, string> = {
  docker: 'Pull the new image and re-create the container: `docker compose pull && docker compose up -d` (Docker Compose), ' +
    'update the container in your NAS’s container manager, or run `sudo /opt/vibe/install.sh --upgrade` for the deploy kit.',
  linux: 'Download the new `vibe-<version>-linux-<arch>.tar.gz` from the release page, `sudo systemctl stop vibe`, ' +
    'remove the old `web` folder, copy the new files over the old ones, then `sudo systemctl start vibe`.',
  macos: 'Mac downloads are paused for now: 1.0.56 is the last version with one. If the release page has no Mac file, there is nothing to install ' +
    'and your server stays on the version it has. Once there is a `vibe-<version>-macos-<arch>.tar.gz` again, download it, extract it and run ' +
    '`./install.sh` from the new folder: it stops Vibe, replaces the app in `~/Applications/Vibe` and starts it again. Your data stays where it is.',
  'windows-portable': 'This copy was installed from the zip. Download and run the new `vibe-<version>-windows-x64-setup.exe` ' +
    'from the release page (it takes over this install), or extract the new zip and run `install-service.ps1` again.',
  source: 'Pull the new release tag, then `npm ci && npm run build` and restart the server.',
};

/* ------------------------------ state ------------------------------ */

export interface Asset { name: string; browser_download_url: string; size: number }
interface GhRelease { tag_name: string; name: string | null; body: string | null; html_url: string; published_at: string | null; prerelease: boolean; draft: boolean; assets: Asset[] }

interface Saved {
  latest: UpdateRelease | null;
  checkedAt: string | null;
  lastError: string | null;
  notifiedVersion: string | null;
  /** The last automatic install: which version and when, so a failing one is not retried every half hour. */
  autoTried: { version: string; at: string } | null;
  /** `at` of the updater task's result.json already reported. */
  resultSeen: string | null;
}

const KV_KEY = 'updates.lastCheck';
const EMPTY: Saved = { latest: null, checkedAt: null, lastError: null, notifiedVersion: null, autoTried: null, resultSeen: null };
let saved: Saved | null = null;
let assets: Asset[] = [];
/** When `assets` were read from GitHub. */
let assetsAt = 0;
let state: UpdateStatus['state'] = 'idle';
let progress: number | null = null;
/** Found at start-up (Windows setup installs): the "Vibe updater" task exists, and Vibe runs as the background service. */
let updaterTask = false;
let pretended: UpdateInstallKind | null = null;
let serviceMode = false;

function load(): Saved {
  if (saved) return saved;
  saved = { ...EMPTY, ...getKv<Partial<Saved>>(KV_KEY, {}) };
  return saved;
}

function save(patch: Partial<Saved>) {
  saved = { ...load(), ...patch };
  setKv(KV_KEY, saved);
}

export function updateStatus(): UpdateStatus {
  const s = load();
  const install = pretended ?? detectInstall();
  const updateAvailable = !!s.latest && compareSemver(s.latest.version, config.version) > 0;
  return {
    currentVersion: config.version,
    latest: s.latest,
    updateAvailable,
    checkedAt: s.checkedAt,
    lastError: s.lastError,
    install,
    canSelfUpdate: install === 'windows-setup',
    manualSteps: install === 'windows-setup' ? null : MANUAL_STEPS[install],
    state,
    progress,
    autoCheck: getSettings().updates.autoCheck,
    autoInstall: getSettings().updates.autoInstall,
    canAutoInstall: canAutoInstall(install),
  };
}

/** Installing needs nobody at the server: the updater task, or the service (which can run setup itself). */
function canAutoInstall(install = pretended ?? detectInstall()) {
  return install === 'windows-setup' && (updaterTask || serviceMode);
}

function publish() {
  events.toAdmins({ type: 'update.status', status: updateStatus() });
}

/* ------------------------------ checking ------------------------------ */

const headers = () => ({ Accept: 'application/vnd.github+json', 'User-Agent': `Vibe/${config.version} (update check)` });

function toRelease(r: GhRelease): UpdateRelease {
  const notes = (r.body ?? '').trim();
  return {
    version: r.tag_name.replace(/^v/i, ''),
    name: r.name?.trim() || r.tag_name,
    notes: notes.length > 8000 ? notes.slice(0, 8000) + '\n\n…' : notes,
    publishedAt: r.published_at,
    prerelease: r.prerelease,
    url: r.html_url,
  };
}

/** The releases that count, the newest first. `pre`: pre-releases, too. `first`: one that counts in any case, and comes before all others. */
function usable(list: GhRelease[], pre: boolean, first?: (r: GhRelease) => boolean): GhRelease[] {
  const isFirst = (r: GhRelease) => first?.(r) ?? false;
  return list
    .filter((r) => !r.draft && /^v?\d+\.\d+\.\d+/.test(r.tag_name) && (isFirst(r) || pre || !r.prerelease))
    .sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)) || compareSemver(b.tag_name, a.tag_name));
}

/** Ask GitHub for the newest release (pre-releases too when the setting is on). */
export async function checkForUpdates(): Promise<UpdateStatus> {
  if (state !== 'idle') return updateStatus();
  state = 'checking';
  publish();
  try {
    const pre = getSettings().updates.includePrereleases;
    const url = `${apiBase()}/repos/${updateRepo()}/releases${pre ? '?per_page=20' : '/latest'}`;
    const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(res.status === 404 ? 'No releases found' : `GitHub answered HTTP ${res.status}`);
    const body = (await res.json()) as GhRelease | GhRelease[];
    const newest = usable(Array.isArray(body) ? body : [body], pre)[0];
    if (!newest) throw new Error('No releases found');
    assets = newest.assets ?? [];
    assetsAt = Date.now();
    const latest = toRelease(newest);
    save({ latest, checkedAt: new Date().toISOString(), lastError: null });
    if (compareSemver(latest.version, config.version) > 0 && load().notifiedVersion !== latest.version) {
      logActivity('server', `Vibe ${latest.version} is available (this server runs ${config.version}). Install it from Admin → Updates.`, { severity: 'info' });
      save({ notifiedVersion: latest.version });
    }
  } catch (e) {
    const msg = (e as Error).name === 'TimeoutError' ? 'GitHub did not answer in time' : (e as Error).message;
    log.warn(`Update check failed: ${msg}`);
    save({ checkedAt: new Date().toISOString(), lastError: msg });
  } finally {
    state = 'idle';
    publish();
  }
  return updateStatus();
}

/* ------------------------------ installing ------------------------------ */

/** The setup program and SHA256SUMS.txt of a release, from GitHub's own download host only. */
export function pickWindowsAssets(list: Asset[], version: string): { setup: Asset; sums: Asset } | null {
  const setup = list.find((a) => a.name === `vibe-${version}-windows-x64-setup.exe`);
  const sums = list.find((a) => a.name === 'SHA256SUMS.txt');
  const ok = (a?: Asset) => !!a && trustedDownloadUrl(a.browser_download_url);
  return setup && sums && ok(setup) && ok(sums) ? { setup, sums } : null;
}

/**
 * A release download the server trusts: this repository's GitHub release downloads only, or the overridden API base
 * (tests, a GitHub Enterprise mirror).
 */
function trustedDownloadUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  const custom = process.env.MEDIAMAX_UPDATE_API ? apiBase() + '/' : null;
  return url.toLowerCase().startsWith(`https://github.com/${updateRepo()}/releases/download/`.toLowerCase()) || (!!custom && url.startsWith(custom));
}

/** The checksum listed for `file` in a sha256sum-style file ("<hex>  <name>" or "<hex> *<name>"). */
export function checksumFor(sums: string, file: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (m && m[2] === file) return m[1].toLowerCase();
  }
  return null;
}

async function download(url: string, dest: string, size: number): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': headers()['User-Agent'] }, signal: AbortSignal.timeout(30 * 60000) });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || size || 0;
  const hash = crypto.createHash('sha256');
  const part = dest + '.part';
  const out = fs.createWriteStream(part);
  let got = 0, lastSent = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      if (total && Date.now() - lastSent > 500) {
        progress = Math.min(1, got / total);
        lastSent = Date.now();
        publish();
      }
    }
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
  } catch (e) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw e;
  }
  fs.renameSync(part, dest);
  return hash.digest('hex');
}

/** Download a release's setup program and check it against the release's SHA256SUMS.txt; returns the file. */
export async function downloadVerified(picked: { setup: Asset; sums: Asset }, dir = path.join(config.cacheDir, 'updates')): Promise<string> {
  const sumsRes = await fetch(picked.sums.browser_download_url, { headers: { 'User-Agent': headers()['User-Agent'] }, signal: AbortSignal.timeout(60000) });
  if (!sumsRes.ok) throw new Error(`Could not download SHA256SUMS.txt (HTTP ${sumsRes.status})`);
  const expected = checksumFor(await sumsRes.text(), picked.setup.name);
  if (!expected) throw new Error(`SHA256SUMS.txt has no checksum for ${picked.setup.name}`);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, picked.setup.name);
  const got = await download(picked.setup.browser_download_url, dest, picked.setup.size);
  if (got !== expected) {
    fs.rmSync(dest, { force: true });
    throw new HttpError(502, 'Checksum mismatch: the downloaded setup program does not match SHA256SUMS.txt. Nothing was installed.', 'checksum');
  }
  verified.set(dest, expected);
  return dest;
}

/** Checksums of the setup programs downloadVerified accepted, checked again on disk right before setup runs. */
const verified = new Map<string, string>();
async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Installed as the background service (SYSTEM, or a Windows account chosen in setup), as setup records it. */
async function isServiceMode(): Promise<boolean> {
  if (runningAsSystem()) return true;
  // Setup keeps this under SOFTWARE\Vibe (SOFTWARE\Kinora before the rename; setup moves it on upgrade).
  for (const key of ['HKLM\\SOFTWARE\\Vibe', 'HKLM\\SOFTWARE\\Kinora']) {
    const r = await run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['query', key, '/v', 'ServiceMode']);
    if (r.code === 0) return /ServiceMode\s+REG_DWORD\s+0x1\b/i.test(r.out);
  }
  return false;
}

function run(exe: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(exe, args, { windowsHide: true, timeout: 120000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
      resolve({ code, out: `${stdout}${stderr}`.trim() });
    });
  });
}

const sysRoot = () => process.env.SystemRoot ?? 'C:\\Windows';
const powershell = () => path.join(sysRoot(), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const schtasksExe = () => path.join(sysRoot(), 'System32', 'schtasks.exe');
/** Where the updater task keeps its downloads and result.json (the program folder: only administrators write there). */
const updaterDir = () => path.join(path.dirname(process.execPath), 'updates');

/**
 * The PowerShell the helper runs as the signed-in user (tray mode): start the updater task, wait for it to finish,
 * then start the tray app again unless it is already running (the update failed before setup stopped it).
 */
export function trayRelaunchScript(trayExe: string): string {
  const exe = trayExe.replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `& "$env:SystemRoot\\System32\\schtasks.exe" /Run /TN '${UPDATER_TASK}' | Out-Null`,
    "$svc = New-Object -ComObject 'Schedule.Service'; $svc.Connect()",
    `$task = $svc.GetFolder('\\').GetTask('${UPDATER_TASK}')`,
    // 4 = running. Give it a moment to start, then wait (at most an hour, the task's own limit) for it to end.
    '$t = 0; while ($task.State -ne 4 -and $t -lt 30) { Start-Sleep 1; $t++ }',
    '$t = 0; while ($task.State -eq 4 -and $t -lt 3600) { Start-Sleep 2; $t += 2 }',
    'Start-Sleep 2',
    `if (-not (Get-Process VibeTray)) { Start-Process -FilePath '${exe}' }`,
  ].join('\n');
}

/** `start` arguments (after `cmd /d /c`) that run the tray helper script in its own hidden PowerShell console. */
export function helperStartArgs(powershellExe: string, encodedScript: string): string[] {
  return ['start', '""', '/min', powershellExe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encodedScript];
}

const requestFile = () => path.join(config.dataDir, 'update-request.json');

/** What the updater task was asked for is done, or isn't to be done any more: the task itself leaves it there. */
function clearRequest() {
  try {
    fs.rmSync(requestFile(), { force: true });
  } catch (e) {
    log.warn(`The request to the updater task can't be taken back: ${(e as Error).message}`);
  }
}

/** Ask the "Vibe updater" task to install `version` (see update-vibe.ps1). */
async function startUpdaterTask(version: string) {
  // (Whole or not at all: the task can look at any time.)
  fs.writeFileSync(`${requestFile()}.part`, JSON.stringify({ version, id: crypto.randomUUID().replaceAll('-', '') }));
  fs.renameSync(`${requestFile()}.part`, requestFile());
  if (serviceMode) {
    // Setup ends the server's own task (and what it started), but not this separate one.
    const started = await run(schtasksExe(), ['/Run', '/TN', UPDATER_TASK]);
    if (started.code) throw new Error(`Could not start the update: ${started.out || `schtasks exited with ${started.code}`}`);
    return;
  }
  // Tray app: setup stops the tray app and this server, so a detached helper starts the tray app again afterwards.
  const tray = path.join(path.dirname(process.execPath), 'VibeTray.exe');
  const encoded = Buffer.from(trayRelaunchScript(tray), 'utf16le').toString('base64');
  // Detached so it outlives this process (setup stops it). But a detached child gets no console, and PowerShell 5.1
  // exits without running anything then: Update now never started the updater task. `cmd /c start` gives PowerShell
  // its own (minimised, then hidden) console window, outside this process's job object.
  const child = spawn(path.join(sysRoot(), 'System32', 'cmd.exe'), ['/d', '/c', ...helperStartArgs(powershell(), encoded)], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once('error', (e) => reject(new Error(`Could not start the update: ${e.message}`)));
    child.once('spawn', () => resolve());
  });
  child.unref();
}

/** Start the downloaded setup program so that it outlives this process. */
async function launchSetup(setup: string) {
  // The file on disk must still be the one that was checked (nothing swapped it since the download).
  const expected = verified.get(setup);
  if (!expected || (await sha256File(setup)) !== expected) {
    fs.rmSync(setup, { force: true });
    throw new HttpError(502, 'The downloaded setup program changed after it was checked. Nothing was installed.', 'checksum');
  }
  const sys = sysRoot();
  const args = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG';
  if (serviceMode || (await isServiceMode())) {
    // The service (SYSTEM, or an administrator account running with highest privileges) can register a SYSTEM task.
    const schtasks = path.join(sys, 'System32', 'schtasks.exe');
    const created = await run(schtasks, ['/Create', '/F', '/TN', UPDATE_TASK, '/SC', 'ONCE', '/ST', '00:00', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/TR', `"${setup}" ${args}`]);
    if (created.code) {
      throw new Error(`Could not schedule the update: ${created.out || `schtasks exited with ${created.code}`}. ` +
        'If the service runs as a Windows account, that account must be an administrator; or run the new setup program yourself.');
    }
    const started = await run(schtasks, ['/Run', '/TN', UPDATE_TASK]);
    if (started.code) throw new Error(`Could not start the update: ${started.out || `schtasks exited with ${started.code}`}`);
    return;
  }
  // Signed-in user (tray app): setup needs administrator rights, so Windows asks for permission.
  const ps = path.join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const quoted = setup.replace(/'/g, "''");
  const r = await run(ps, ['-NoProfile', '-NonInteractive', '-Command',
    `Start-Process -FilePath '${quoted}' -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/LOG' -Verb RunAs -ErrorAction Stop`]);
  if (r.code) throw new HttpError(409, 'The update was not started: Windows did not get permission to run the setup program.', 'update_cancelled');
}

/** The outcome the updater task wrote (update-vibe.ps1), if any. */
export function readUpdaterResult(file = path.join(updaterDir(), 'result.json')): { ok: boolean; version: string; message: string; at: string } | null {
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>;
    return { ok: r.ok === true, version: String(r.version ?? ''), message: String(r.message ?? ''), at: String(r.at ?? '') };
  } catch {
    return null;
  }
}

/** Windows setup installs: is the updater task there, does Vibe run as the service, and how did the last update go. */
export async function initUpdates() {
  cleanupAfterUpdate();
  if ((pretended ?? detectInstall()) !== 'windows-setup') return;
  clearRequest();
  const [task, service] = await Promise.all([run(schtasksExe(), ['/Query', '/TN', UPDATER_TASK]), isServiceMode()]);
  updaterTask = task.code === 0;
  serviceMode = service;
  const result = readUpdaterResult();
  if (result && result.at && result.at !== load().resultSeen) {
    save({ resultSeen: result.at, ...(!result.ok && result.message ? { lastError: `The last update did not install: ${result.message}` } : {}) });
  }
  log.info(`Updates: ${updaterTask ? 'installed by the Vibe updater task' : serviceMode ? 'installed by the service' : 'need permission on this PC (no Vibe updater task)'}`);
  publish();
}

/** Remove what an earlier update left behind (old downloads, the one-off scheduled task). */
function cleanupAfterUpdate() {
  const dir = path.join(config.cacheDir, 'updates');
  try {
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true });
  } catch {
    /* nothing downloaded yet */
  }
  if (detectInstall() === 'windows-setup') {
    const child = spawn(schtasksExe(), ['/Delete', '/TN', UPDATE_TASK, '/F'], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
  }
}

/**
 * What Update now installs. Looks again when only the summary is remembered (after a restart) or the last answer is
 * over an hour old: GitHub keeps the five latest releases (scripts/prune-releases.mjs), so an older one may be gone.
 */
export async function releaseToInstall(now = Date.now()): Promise<{ version: string; picked: { setup: Asset; sums: Asset } }> {
  if (!assets.length || now - assetsAt > 3600_000) await checkForUpdates();
  const version = load().latest?.version;
  if (!version || compareSemver(version, config.version) <= 0) throw conflict('No newer version is available. Check for updates first.');
  const picked = pickWindowsAssets(assets, version);
  if (!picked) throw new HttpError(502, `Release ${version} has no Windows setup program or SHA256SUMS.txt`, 'update_assets');
  return { version, picked };
}

/** Update now (or an automatic update, with no actor): install the newest release (Windows setup installs only). */
export async function installUpdate(actor: { id: string; displayName: string } | null): Promise<UpdateStatus> {
  const st = updateStatus();
  if (!st.canSelfUpdate) throw conflict(`This server can't update itself. ${st.manualSteps}`);
  if (state !== 'idle') throw conflict('An update check or install is already running');
  if (!st.updateAvailable || !st.latest) throw conflict('No newer version is available. Check for updates first.');
  const { version, picked } = await releaseToInstall();

  const who = actor ? { userId: actor.id, userName: actor.displayName } : {};
  const how = actor ? '' : ' (automatic update)';
  try {
    if (updaterTask) {
      // The updater task downloads and checks the release itself; it trusts nothing this process downloads.
      state = 'installing';
      progress = null;
      publish();
      logActivity('server', `Updating Vibe ${config.version} → ${version}${how}`, { ...who, severity: 'warning' });
      const startedAt = new Date().toISOString();
      await startUpdaterTask(version);
      // A failure before setup stops Vibe (download, checksum) leaves this server running: show it straight away.
      const watch = setInterval(() => {
        const r = readUpdaterResult();
        if (state !== 'installing') return clearInterval(watch);
        if (!r || !(Date.parse(r.at) > Date.parse(startedAt)) || r.ok) return;
        clearInterval(watch);
        clearRequest();
        state = 'idle';
        save({ resultSeen: r.at, lastError: `The update did not install: ${r.message}` });
        logActivity('server', `Updating Vibe to ${version} failed: ${r.message}`, { severity: 'error' });
        publish();
      }, 5000);
      watch.unref();
    } else {
      state = 'downloading';
      progress = 0;
      publish();
      // In service mode setup runs as SYSTEM: download it into the install folder's updates\ (setup creates it; only
      // administrators can write there), never the data folder, where other local users may be able to create files.
      const svc = serviceMode || (await isServiceMode());
      const dest = await downloadVerified(picked, svc ? path.join(path.dirname(process.execPath), 'updates') : undefined);
      state = 'installing';
      progress = null;
      publish();
      logActivity('server', `Updating Vibe ${config.version} → ${version}${how}`, { ...who, severity: 'warning' });
      await launchSetup(dest);
    }
    // Setup now stops this process, installs, and starts Vibe again; clients wait for the new version.
    save({ lastError: null });
    // Still running long after that: setup failed or was cancelled, so allow another try.
    setTimeout(() => {
      if (state !== 'installing') return;
      clearRequest();
      state = 'idle';
      const r = updaterTask ? readUpdaterResult() : null;
      save({
        lastError: r && !r.ok && r.message
          ? `The update did not install: ${r.message}`
          : updaterTask
            ? `The setup program did not restart Vibe. See its log (${path.join(updaterDir(), 'setup.log')}).`
            : 'The setup program did not restart Vibe. See its log (Setup Log *.txt in the Windows temp folder).',
      });
      publish();
    }, 10 * 60000).unref();
    return updateStatus();
  } catch (e) {
    clearRequest();
    state = 'idle';
    progress = null;
    const msg = (e as Error).message;
    save({ lastError: msg });
    log.warn(`Update failed: ${msg}`);
    publish();
    throw e instanceof HttpError ? e : new HttpError(502, msg, 'update_failed');
  }
}

/**
 * Automatic updates (scheduled, every half hour): install a newer release when Admin → Updates allows it, nobody
 * needs to be at the server for it, and nothing would be interrupted (`busy`: playback or recordings). A version
 * that failed to install automatically is tried again a day later at the soonest.
 */
export async function maybeAutoInstall(busy: boolean, now = Date.now()): Promise<'installed' | 'skipped'> {
  const st = updateStatus();
  if (!st.autoInstall || !st.canAutoInstall || !st.updateAvailable || !st.latest || state !== 'idle' || busy) return 'skipped';
  const tried = load().autoTried;
  if (tried && tried.version === st.latest.version && now - Date.parse(tried.at) < 24 * 3600_000) return 'skipped';
  const at = new Date(now).toISOString();
  save({ autoTried: { version: st.latest.version, at } });
  const { version } = await releaseToInstall(now); // a newer one when the last check was old
  if (version !== st.latest.version) save({ autoTried: { version, at } });
  log.info(`Installing Vibe ${version} automatically`);
  await installUpdate(null);
  return 'installed';
}

/** For tests: pretend the updater task / service mode was found at start-up, or another kind of install. */
export function setUpdateEnvironment(env: { updaterTask?: boolean; serviceMode?: boolean; install?: UpdateInstallKind | null }) {
  if (env.install !== undefined) pretended = env.install;
  if (env.updaterTask !== undefined) updaterTask = env.updaterTask;
  if (env.serviceMode !== undefined) serviceMode = env.serviceMode;
}

/** For tests. */
export function resetUpdateState() {
  saved = null;
  assets = [];
  state = 'idle';
  progress = null;
  setKv(KV_KEY, EMPTY);
}

/* ------------------------------ app builds ------------------------------ */

/** Release asset names of the Android apps: vibe-android-phone-<version>.apk / vibe-android-tv-<version>.apk. */
export function pickAppAsset(list: Asset[], flavor: 'phone' | 'tv', version: string): Asset | null {
  const want = `vibe-android-${flavor}-${version.replace(/^v/i, '')}.apk`.toLowerCase();
  // The app installs what this URL serves: never a link from outside this repository's releases.
  return list.find((a) => a.name.toLowerCase() === want && trustedDownloadUrl(a.browser_download_url)) ?? null;
}

/** The setup program of Vibe Worker, from the same place only. */
function pickWorkerSetup(list: Asset[], version: string): Asset | null {
  return list.find((a) => a.name === `vibe-worker-${version}-windows-x64-setup.exe` && trustedDownloadUrl(a.browser_download_url)) ?? null;
}

/** What was found in the releases, by what was looked for. null: none of them has it. */
type Found<K, T> = Map<K, { at: number; info: T | null }>;
const FOUND_COUNTS_MS = 3600000;

/** What `its` finds in the first of the releases that has it. Remembered for an hour, so that a houseful of TVs checking at start-up asks GitHub once. */
async function findIn<K, T>(found: Found<K, T>, key: K, releases: (all: GhRelease[]) => GhRelease[], its: (r: GhRelease) => T | null): Promise<T | null> {
  const hit = found.get(key);
  if (hit && Date.now() - hit.at < FOUND_COUNTS_MS) return hit.info;
  let info: T | null = null;
  for (const r of releases(await fetchReleases())) if ((info = its(r))) break;
  found.set(key, { at: Date.now(), info });
  return info;
}

let releasesInFlight: Promise<GhRelease[]> | null = null;
let releasesFailedAt = 0;
const FAILURE_BACKOFF_MS = 10 * 60000;

/** One GitHub request at a time, and none for 10 minutes after a failure (unauthenticated limit: 60 an hour). */
async function fetchReleases(): Promise<GhRelease[]> {
  if (Date.now() - releasesFailedAt < FAILURE_BACKOFF_MS) throw new HttpError(503, 'Update check is resting after a failed attempt', 'update_check_failed');
  releasesInFlight ??= (async () => {
    try {
      const res = await fetch(`${apiBase()}/repos/${updateRepo()}/releases?per_page=20`, { headers: headers(), signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new HttpError(502, res.status === 404 ? 'No releases found' : `GitHub answered HTTP ${res.status}`, 'update_check_failed');
      return (await res.json()) as GhRelease[];
    } catch (e) {
      releasesFailedAt = Date.now();
      throw e instanceof HttpError ? e : new HttpError(502, 'GitHub could not be reached', 'update_check_failed');
    } finally {
      releasesInFlight = null;
    }
  })();
  return releasesInFlight;
}

const appCache: Found<string, AppUpdateInfo> = new Map();

/** The newest Android app build in the releases (stable, or beta = pre-releases too). null when no release carries that build. */
export async function latestAppBuild(flavor: 'phone' | 'tv', beta: boolean): Promise<AppUpdateInfo | null> {
  // The admin turned update checks off (Admin → Updates): the server doesn't contact GitHub for anyone.
  if (!getSettings().updates.autoCheck) return null;
  return findIn(appCache, `${flavor}:${beta}`, (all) => usable(all, beta), (r) => {
    const asset = pickAppAsset(r.assets ?? [], flavor, r.tag_name);
    if (!asset) return null;
    const rel = toRelease(r);
    return { version: rel.version, prerelease: rel.prerelease, url: asset.browser_download_url, sizeBytes: asset.size ?? null, notes: rel.notes.slice(0, 4000), releaseUrl: rel.url };
  });
}

/** Where Vibe Worker can be had, by whether trial versions are wanted. */
const workerCache: Found<boolean, { version: string; url: string }> = new Map();

/**
 * The setup program of Vibe Worker: this server's version, for that is the one it is to have; when GitHub has it no more, the newest one that is there. null: there is none, or
 * the admin turned update checks off, and then nobody is asked.
 */
export async function workerDownload(): Promise<{ version: string; url: string } | null> {
  const { autoCheck, includePrereleases } = getSettings().updates;
  if (!autoCheck) return null;
  const isOurs = (r: GhRelease) => compareSemver(r.tag_name, config.version) === 0;
  return findIn(workerCache, includePrereleases, (all) => usable(all, includePrereleases, isOurs), (r) => {
    const version = r.tag_name.replace(/^v/, '');
    const setup = pickWorkerSetup(r.assets ?? [], version);
    return setup && { version, url: setup.browser_download_url };
  });
}

/** What is known of that, at once. The rest is looked up meanwhile, for the next time. */
export function knownWorkerDownload(): { version: string; url: string } | null {
  const { autoCheck, includePrereleases } = getSettings().updates;
  if (!autoCheck) return null;
  // (When GitHub can't be reached it is left alone for a while, and the pages link to the releases page.)
  workerDownload().catch(() => {});
  return workerCache.get(includePrereleases)?.info ?? null;
}

export const clearAppBuildCache = () => {
  appCache.clear();
  workerCache.clear();
  releasesFailedAt = 0;
};
