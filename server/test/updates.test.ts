/**
 * Server updates (Admin → Updates): version order, install detection, the GitHub release check against a mock
 * API, the checksum-verified download, and the admin routes.
 */
import { test, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

/* A mock GitHub: /repos/<repo>/releases[/latest] and the release files. */
let releases: object[] = [];
let failWith = 0;
/** How often it was asked for its list of releases, and whether it leaves that unanswered. */
let [listAsked, silent] = [0, false];
const setupBytes = crypto.randomBytes(300_000);
let sums = '';
const server = http.createServer((req, res) => {
  const url = req.url ?? '/';
  if (failWith && url.startsWith('/repos/')) {
    res.writeHead(failWith);
    return res.end('{}');
  }
  if (url === '/repos/test/vibe/releases/latest') {
    const stable = releases.filter((r) => !(r as { prerelease: boolean }).prerelease);
    res.writeHead(stable.length ? 200 : 404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(stable[0] ?? { message: 'Not Found' }));
  }
  if (url.startsWith('/repos/test/vibe/releases?')) {
    listAsked++;
    if (silent) return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(releases));
  }
  if (url.endsWith('/SHA256SUMS.txt')) {
    res.writeHead(200);
    return res.end(sums);
  }
  if (url.endsWith('-setup.exe')) {
    res.writeHead(200, { 'Content-Length': String(setupBytes.length) });
    return res.end(setupBytes);
  }
  res.writeHead(404);
  res.end();
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.MEDIAMAX_UPDATE_API = base;
process.env.MEDIAMAX_UPDATE_REPO = 'test/vibe';

const updates = await import('../src/services/updates.ts');
const { computersAsking } = await import('../src/services/workers/asking.ts');
const { config } = await import('../src/config.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { listActivity } = await import('../src/services/activity.ts');
const { buildApp } = await import('../src/app.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { until } = await import('./film-fake.ts');
const [{ en }, { es }, { fr }, { it }, { ro }] = await Promise.all([
  import('../src/services/i18n/locales/en.ts'), import('../src/services/i18n/locales/es.ts'), import('../src/services/i18n/locales/fr.ts'),
  import('../src/services/i18n/locales/it.ts'), import('../src/services/i18n/locales/ro.ts'),
]);

const app = await buildApp();
after(async () => {
  await app.close();
  server.close();
});

const release = (version: string, opts: { prerelease?: boolean; assetBase?: string } = {}) => ({
  tag_name: `v${version}`,
  name: `Vibe ${version}`,
  body: `## What's new\n\n- Things in ${version}`,
  html_url: `https://github.com/test/vibe/releases/tag/v${version}`,
  published_at: '2026-11-26T12:00:00Z',
  prerelease: !!opts.prerelease,
  draft: false,
  assets: [
    { name: `vibe-${version}-windows-x64-setup.exe`, browser_download_url: `${opts.assetBase ?? base}/dl/v${version}/vibe-${version}-windows-x64-setup.exe`, size: setupBytes.length },
    { name: 'SHA256SUMS.txt', browser_download_url: `${opts.assetBase ?? base}/dl/v${version}/SHA256SUMS.txt`, size: 100 },
  ],
});
// Always one major version ahead of whatever this build is, so the tests don't need bumping.
const major = Number(config.version.split('.')[0]);
const NEXT = `${major + 1}.0.0`;

beforeEach(() => {
  updates.resetUpdateState();
  updates.clearAppBuildCache();
  [listAsked, silent] = [0, false];
  failWith = 0;
  releases = [];
  updateSettings({ updates: { autoCheck: true, autoInstall: true, includePrereleases: false } });
  updates.setUpdateEnvironment({ updaterTask: false, serviceMode: false, install: null });
});

test('compareSemver orders releases and pre-releases', () => {
  const c = updates.compareSemver;
  assert.ok(c('1.10.0', '1.9.3') > 0);
  assert.ok(c('v0.5.2', '0.5.1') > 0);
  assert.equal(c('0.5.2', 'v0.5.2'), 0);
  assert.ok(c('1.2.0-beta.1', '1.2.0') < 0, 'a pre-release comes before its release');
  assert.ok(c('1.2.0-beta.2', '1.2.0-beta.1') > 0);
  assert.ok(c('1.2.0-beta.10', '1.2.0-beta.9') > 0, 'numeric pre-release parts compare as numbers');
  assert.ok(c('1.2.0-rc.1', '1.2.0-beta.5') > 0);
  assert.ok(c('1.2.0-beta.1', '1.1.9') > 0);
});

test('detectInstall tells Windows setup, portable, Linux, macOS, Docker and source installs apart', () => {
  const none = () => false;
  const d = updates.detectInstall;
  assert.equal(d({ platform: 'win32', sea: true, exeDir: 'C:\\Program Files\\Vibe', exists: (p) => p.endsWith('unins000.exe') }), 'windows-setup');
  assert.equal(d({ platform: 'win32', sea: true, exeDir: 'C:\\vibe', exists: none }), 'windows-portable');
  assert.equal(d({ platform: 'linux', sea: true, exists: none }), 'linux');
  assert.equal(d({ platform: 'linux', sea: true, exists: (p) => p === '/.dockerenv' }), 'docker');
  assert.equal(d({ platform: 'linux', sea: false, exists: none }), 'source');
  assert.equal(d({ platform: 'darwin', sea: true, exists: none }), 'macos');
  assert.equal(d({ platform: 'darwin', sea: false, exists: none }), 'source');
});

test('the macOS build finds Homebrew\'s FFmpeg: Apple Silicon first, then Intel', async () => {
  const { macTool } = await import('../src/config.ts');
  assert.equal(macTool('ffmpeg', (p) => p === '/opt/homebrew/bin/ffmpeg' || p === '/usr/local/bin/ffmpeg'), '/opt/homebrew/bin/ffmpeg');
  assert.equal(macTool('ffprobe', (p) => p === '/usr/local/bin/ffprobe'), '/usr/local/bin/ffprobe');
  assert.equal(macTool('ffmpeg', () => false), null);
});

test('checksumFor reads sha256sum lines', () => {
  const h = 'a'.repeat(64);
  const text = `${'b'.repeat(64)}  vibe-1.0.0-linux-x64.tar.gz\r\n${h} *vibe-1.0.0-windows-x64-setup.exe\n`;
  assert.equal(updates.checksumFor(text, 'vibe-1.0.0-windows-x64-setup.exe'), h);
  assert.equal(updates.checksumFor(text, 'missing.exe'), null);
});

test('pickWindowsAssets only accepts GitHub (or the configured API host) download URLs', () => {
  assert.ok(updates.pickWindowsAssets(release(NEXT).assets, NEXT));
  assert.ok(updates.pickWindowsAssets(release(NEXT, { assetBase: 'https://github.com/test/vibe/releases/download' }).assets, NEXT));
  assert.equal(updates.pickWindowsAssets(release(NEXT, { assetBase: 'https://evil.example' }).assets, NEXT), null);
  assert.equal(updates.pickWindowsAssets(release(NEXT).assets, '9.9.9'), null, 'the setup must be for the offered version');
});

test('a newer release is found, logged once, and remembered', async () => {
  releases = [release(NEXT)];
  const s = await updates.checkForUpdates();
  assert.equal(s.updateAvailable, true);
  assert.equal(s.latest?.version, NEXT);
  assert.equal(s.lastError, null);
  assert.ok(s.checkedAt);
  assert.match(s.latest!.notes, /Things in/);
  await updates.checkForUpdates();
  const logged = listActivity(50, 0).items.filter((a) => a.message.includes(`Vibe ${NEXT} is available`));
  assert.equal(logged.length, 1, 'the same version is announced once');
});

test('the current version is up to date, and pre-releases are offered only when asked', async () => {
  releases = [release(`${NEXT}-beta.1`, { prerelease: true }), release(config.version)];
  let s = await updates.checkForUpdates();
  assert.equal(s.updateAvailable, false);
  assert.equal(s.latest?.version, config.version);

  updateSettings({ updates: { autoCheck: true, autoInstall: true, includePrereleases: true } });
  s = await updates.checkForUpdates();
  assert.equal(s.updateAvailable, true);
  assert.equal(s.latest?.version, `${NEXT}-beta.1`);
  assert.equal(s.latest?.prerelease, true);
});

test('a failed check keeps the error for the admin page', async () => {
  failWith = 503;
  const s = await updates.checkForUpdates();
  assert.match(s.lastError ?? '', /HTTP 503/);
  assert.equal(s.state, 'idle');
});

/* Only the five latest releases stay on GitHub (scripts/prune-releases.mjs): the one found by an old check may be gone. */
const HOUR = 3600_000;

test('update now looks again when the last check is old: that release may be gone from GitHub', async () => {
  const later = `${major + 1}.0.5`;
  releases = [release(NEXT)];
  await updates.checkForUpdates();
  releases = [release(later)];
  assert.equal((await updates.releaseToInstall()).version, NEXT, 'a check of a moment ago is good enough');
  const found = await updates.releaseToInstall(Date.now() + 2 * HOUR);
  assert.equal(found.version, later);
  assert.match(found.picked.setup.browser_download_url, new RegExp(`/v${later.replaceAll('.', '\\.')}/`));
  assert.equal(updates.updateStatus().latest?.version, later, 'and the admin page shows the version that is installed');
});

test('update now goes on with the release it knows when GitHub does not answer the new look', async () => {
  releases = [release(NEXT)];
  await updates.checkForUpdates();
  failWith = 503;
  assert.equal((await updates.releaseToInstall(Date.now() + 2 * HOUR)).version, NEXT);
});

test('update now installs nothing when the newer release was withdrawn', async () => {
  releases = [release(NEXT)];
  await updates.checkForUpdates();
  releases = [release(config.version)];
  await assert.rejects(updates.releaseToInstall(Date.now() + 2 * HOUR), /No newer version/);
});

test('downloadVerified checks the setup program against SHA256SUMS.txt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-upd-'));
  const picked = updates.pickWindowsAssets(release(NEXT).assets, NEXT)!;
  sums = `${crypto.createHash('sha256').update(setupBytes).digest('hex')}  vibe-${NEXT}-windows-x64-setup.exe\n`;
  const file = await updates.downloadVerified(picked, dir);
  assert.deepEqual(fs.readFileSync(file), setupBytes);

  fs.rmSync(file);
  sums = `${'0'.repeat(64)}  vibe-${NEXT}-windows-x64-setup.exe\n`;
  await assert.rejects(updates.downloadVerified(picked, dir), /Checksum mismatch/);
  assert.equal(fs.existsSync(file), false, 'a file that fails the check is deleted');

  sums = 'nothing useful\n';
  await assert.rejects(updates.downloadVerified(picked, dir), /no checksum/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('admin routes: status, check now, and update now refused where the server cannot update itself', async () => {
  const admin = await createUser({ username: 'upd-admin', password: 'pass1234', isAdmin: true });
  const viewer = await createUser({ username: 'upd-viewer', password: 'pass1234' });
  const dev = { deviceId: 'u', deviceName: 'test', platform: 'web' as const };
  const auth = (id: string) => ({ authorization: `Bearer ${issueToken(id, dev).token}` });
  releases = [release(NEXT)];

  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/admin/updates', headers: auth(viewer.id) })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/admin/updates/install', headers: auth(viewer.id) })).statusCode, 403);

  const checked = await app.inject({ method: 'POST', url: '/api/v1/admin/updates/check', headers: auth(admin.id) });
  assert.equal(checked.statusCode, 200);
  assert.equal(checked.json().updateAvailable, true);

  const status = (await app.inject({ method: 'GET', url: '/api/v1/admin/updates', headers: auth(admin.id) })).json();
  assert.equal(status.latest.version, NEXT);
  assert.equal(status.canSelfUpdate, false, 'tests run from source');
  assert.match(status.manualSteps, /npm/);

  const install = await app.inject({ method: 'POST', url: '/api/v1/admin/updates/install', headers: auth(admin.id) });
  assert.equal(install.statusCode, 409);
  assert.match(install.json().message, /can't update itself/);
});

test('a Mac server is told that it can stay on its version, not to fetch a file that is not there', async () => {
  releases = [release(NEXT)];
  updates.setUpdateEnvironment({ install: 'macos' });
  const { manualSteps } = await updates.checkForUpdates();
  // (Server, web and app each have the text: the apps show it in the viewer's language.)
  const steps = (catalog: typeof en) => catalog['admin.updates.steps.macos'] as string;
  assert.equal(manualSteps, steps(en));
  for (const [language, catalog] of Object.entries({ en, es, fr, it, ro })) {
    const [beforeTheFile, afterIt] = steps(catalog).split('`vibe-<version>-macos-<arch>.tar.gz`');
    assert.match(beforeTheFile, /\b1\.0\.56\b/, `${language}: the last version for a Mac comes first`);
    assert.match(afterIt, /`\.\/install\.sh`/, `${language}: what to do when there is a file again`);
  }
});

test('automatic updates are on by default but only run where no one has to be at the server', async () => {
  releases = [release(NEXT)];
  const s = await updates.checkForUpdates();
  assert.equal(s.autoInstall, true);
  assert.equal(s.canAutoInstall, false, 'tests run from source, not a Windows setup install');
  // Even with the updater task "found", a source checkout can't install anything.
  updates.setUpdateEnvironment({ updaterTask: true });
  assert.equal(updates.updateStatus().canAutoInstall, false);
  assert.equal(await updates.maybeAutoInstall(false), 'skipped');
  assert.equal(updates.updateStatus().state, 'idle');
  updateSettings({ updates: { autoCheck: true, autoInstall: false, includePrereleases: false } });
  assert.equal(updates.updateStatus().autoInstall, false);
});

test('an automatic update that found a newer release than the last check, and failed, waits a day too', async () => {
  const later = `${major + 1}.0.5`;
  releases = [release(NEXT)];
  await updates.checkForUpdates();
  releases = [release(later)];
  // The checksum file names no setup program: the install ends there, before anything is downloaded or started.
  sums = '';
  updates.setUpdateEnvironment({ serviceMode: true, install: 'windows-setup' });
  const at = Date.now() + 2 * HOUR;
  await assert.rejects(updates.maybeAutoInstall(false, at), /no checksum/);
  assert.equal(updates.updateStatus().latest?.version, later);
  assert.equal(updates.updateStatus().state, 'idle');
  assert.equal(await updates.maybeAutoInstall(false, at + HOUR / 2), 'skipped');
  await assert.rejects(updates.maybeAutoInstall(false, at + 25 * HOUR), /no checksum/);
});

/* ------------------------------ where Vibe Worker can be had ------------------------------ */

/** A release with the setup program of Vibe Worker, beside the server's. */
const withWorker = (version: string, { from = base, ...opts }: { from?: string; prerelease?: boolean } = {}) => {
  const its = release(version, opts);
  const name = `vibe-worker-${version}-windows-x64-setup.exe`;
  its.assets.push({ name, browser_download_url: `${from}/dl/v${version}/${name}`, size: 1 });
  return its;
};
const at = (version: string) => ({ version, url: `${base}/dl/v${version}/vibe-worker-${version}-windows-x64-setup.exe` });

test('Vibe Worker is offered in this server\'s version, also when there is a newer one, and GitHub is asked once an hour', async () => {
  releases = [withWorker(NEXT), withWorker(config.version)];
  assert.deepEqual(await updates.workerDownload(), at(config.version));
  releases = [];
  assert.deepEqual(await updates.workerDownload(), at(config.version));
  assert.equal(listAsked, 1);
  updates.clearAppBuildCache();
  assert.equal(await updates.workerDownload(), null, 'no release has one');
  assert.equal(await updates.workerDownload(), null);
  assert.equal(listAsked, 2);
});

test('this server\'s version is gone from GitHub, or has no Vibe Worker: the newest release that has one, and a trial version only where those are wanted', async () => {
  const [newest, trial] = [`${major + 1}.0.5`, `${major + 2}.0.0-beta.1`];
  releases = [release(`${major + 1}.0.6`), withWorker(NEXT), withWorker(newest), withWorker(trial, { prerelease: true }), release(config.version), { ...withWorker(`${major + 3}.0.0`), draft: true }];
  assert.deepEqual(await updates.workerDownload(), at(newest));
  updateSettings({ updates: { autoCheck: true, autoInstall: true, includePrereleases: true } });
  assert.deepEqual(await updates.workerDownload(), at(trial));
});

test('a release without Vibe Worker offers none, nor one that lies elsewhere than with this repository\'s releases', async () => {
  releases = [release(NEXT), withWorker(config.version, { from: 'https://files.example' })];
  assert.equal(await updates.workerDownload(), null);
});

test('with the checks switched off nobody is asked where Vibe Worker is, and what was known isn\'t said any more', async () => {
  releases = [withWorker(config.version)];
  assert.ok(await updates.workerDownload());
  updateSettings({ updates: { autoCheck: false, autoInstall: true, includePrereleases: false } });
  assert.deepEqual([await updates.workerDownload(), computersAsking(true).download], [null, null]);
  updates.clearAppBuildCache();
  assert.equal(await updates.workerDownload(), null);
  assert.equal(listAsked, 1);
});

test('the page of the computers that ask is asked for 20 times: GitHub once, and its answer is there as soon as it has come', async () => {
  releases = [withWorker(config.version)];
  assert.deepEqual(Array.from({ length: 20 }, () => computersAsking(true).download), Array(20).fill(null));
  await until('the answer', () => computersAsking(true).download !== null);
  assert.deepEqual([computersAsking(true).download, listAsked], [at(config.version), 1]);
});

test('GitHub says nothing, or that it can\'t: the page of the computers that ask comes at once all the same', async (t) => {
  silent = true;
  const { requests, download } = computersAsking(true);
  assert.deepEqual([requests, download], [[], null]);
  await until('GitHub to be asked', () => listAsked === 1);
  assert.equal(computersAsking(true).download, null);
  const lost: unknown[] = [];
  const note = (e: unknown) => void lost.push(e);
  process.on('unhandledRejection', note);
  t.after(() => process.off('unhandledRejection', note));
  server.closeAllConnections();
  await assert.rejects(updates.workerDownload(), /GitHub|resting/);
  for (let i = 0; i < 20; i++) assert.equal(computersAsking(true).download, null);
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual([lost, listAsked], [[], 1], 'after a failure it is left alone for a while');
});

test('as released Vibe Worker is out, and Admin has its download', async () => {
  releases = [withWorker(config.version)];
  assert.equal(computersAsking().out, true);
  await until('the answer', () => computersAsking().download !== null);
  assert.deepEqual(computersAsking().download, at(config.version));
});

test('as long as Vibe Worker isn\'t out nobody looks for it', async () => {
  releases = [withWorker(config.version)];
  assert.deepEqual([computersAsking(false).out, computersAsking(false).download], [false, null]);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(listAsked, 0);
});

test('readUpdaterResult reads what update-vibe.ps1 writes (UTF-8 with a byte order mark)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-upd-'));
  const file = path.join(dir, 'result.json');
  assert.equal(updates.readUpdaterResult(file), null);
  fs.writeFileSync(file, '\uFEFF{"ok":false,"version":"9.0.0","message":"Checksum mismatch","at":"2026-11-27T10:00:00.1234567Z"}\r\n');
  assert.deepEqual(updates.readUpdaterResult(file), { ok: false, version: '9.0.0', message: 'Checksum mismatch', at: '2026-11-27T10:00:00.1234567Z' });
  fs.writeFileSync(file, 'not json');
  assert.equal(updates.readUpdaterResult(file), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('each request to the updater task is known by an id of its own, and the server clears it away itself: when it can\'t be done, when nothing came of it, and at its start', async (t) => {
  releases = [release(NEXT)];
  await updates.checkForUpdates();
  updates.setUpdateEnvironment({ updaterTask: true, serviceMode: true, install: 'windows-setup' });
  const request = path.join(config.dataDir, 'update-request.json');
  const asked: { version: string; id: string }[] = [];
  let refuses = false;
  t.mock.method(child, 'execFile', (_file: string, args: string[], _o: object, done: (...o: unknown[]) => void) => {
    if (args[0] === '/Run') asked.push(JSON.parse(fs.readFileSync(request, 'utf8')));
    setImmediate(done, refuses ? new Error('no') : null, '', refuses ? 'Access is denied.' : '');
  });
  syncBuiltinESMExports();
  t.after(() => {
    mock.timers.reset();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  refuses = true;
  await assert.rejects(updates.installUpdate(null), /Access is denied/);
  assert.ok(!fs.existsSync(request));
  refuses = false;
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  await updates.installUpdate(null);
  assert.ok(fs.existsSync(request), 'the task reads it, and leaves it there');
  mock.timers.tick(10 * 60_000);
  assert.equal(updates.updateStatus().state, 'idle');
  assert.ok(!fs.existsSync(request), 'nor is it done at some later time');
  await updates.installUpdate(null);
  // Setup starts the server again.
  await updates.initUpdates();
  assert.ok(!fs.existsSync(request));
  assert.deepEqual(asked.map((a) => [Object.keys(a).join(), a.version, /^[0-9a-f]{32}$/.test(a.id)]), Array(3).fill(['version,id', NEXT, true]));
  assert.equal(new Set(asked.map((a) => a.id)).size, 3);
});

test('the tray helper starts the updater task, waits for it, then starts the tray app again', () => {
  const script = updates.trayRelaunchScript("C:\\Program Files\\O'Brien\\VibeTray.exe");
  assert.match(script, /schtasks\.exe" \/Run \/TN 'Vibe updater'/);
  assert.match(script, /GetTask\('Vibe updater'\)/);
  assert.match(script, /State -eq 4/);
  assert.ok(script.includes("Start-Process -FilePath 'C:\\Program Files\\O''Brien\\VibeTray.exe'"), 'single quotes are doubled');
  assert.match(script, /Get-Process VibeTray/, 'not started twice when the update failed before setup stopped it');
});

test('tray helper launch: a detached cmd /c start runs the PowerShell script (Windows)', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-helper-'));
  const out = path.join(dir, 'ran.txt');
  const script = `Set-Content -LiteralPath '${out.replace(/'/g, "''")}' -Value 'ran'`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const sys = process.env.SystemRoot ?? 'C:\Windows';
  const ps = path.join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(path.join(sys, 'System32', 'cmd.exe'), ['/d', '/c', ...updates.helperStartArgs(ps, encoded)], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  for (let i = 0; i < 60 && !fs.existsSync(out); i++) await new Promise((r) => setTimeout(r, 250));
  assert.ok(fs.existsSync(out), 'the helper script ran (a bare detached powershell.exe exits without running it)');
  fs.rmSync(dir, { recursive: true, force: true });
});
