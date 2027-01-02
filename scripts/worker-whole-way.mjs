#!/usr/bin/env node
/**
 * The whole way as people have it, on one Windows PC that is server and helping computer in one: the server's setup, its first account and a film; Vibe Worker's
 * setup, its page in Edge with nothing but the buttons that it suggests, and Approve in Admin. Then the computer converts a film, is paused in its icon, and loses
 * the server's address in the middle of a film. Both are updated to the next version, Vibe Worker by its server's word alone, it converts once more, and at the end
 * it is sent away.
 *
 *   node scripts/worker-whole-way.mjs --setups <folder> --next <folder> [--out <folder>]
 *
 *   --setups  has vibe-<version>-windows-x64-setup.exe and vibe-worker-<version>-windows-x64-setup.exe
 *   --next    has the same two of the next version
 *   --out     gets, when something is wrong, pictures of the pages and of the screen, and every log (default: build/whole-way)
 *
 * Each step says PASS or FAIL and how long it took. The first FAIL ends it. For GitHub's Windows machine (.github/workflows/worker-app.yml), or one that nobody
 * needs: it installs both and leaves them there. As administrator, in a signed-in session, with what scripts/lib/worker-trial.ps1 needs, `npm run build`, and the
 * `playwright` package.
 *
 * A server takes in no helper from its own PC but with VIBE_PAIR_THIS_COMPUTER=1, and a helper joins no such server but with test.json: both are set here. The
 * page is opened with a ticket, as the icon does it (worker-tray-check.mjs tries that one).
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { readZip } from '../server/dist/util/zip.js';
import { makeTicket } from '../server/dist/worker/pageKeys.js';
import { carriesBroadcast, mustType } from './lib/broadcast.mjs';
import { h264, makeOnce, sameFilm, surround } from './lib/films.mjs';
import { errorsOf, FilmServer, Player } from './lib/player.mjs';
import { halt, round, runScript, until } from './lib/programs.mjs';
import { comes, whoCouldHave } from './lib/wholeWay.mjs';
import { sleep } from './screenshots/lib/server.mjs';

const { values: options } = parseArgs({ options: { setups: { type: 'string' }, next: { type: 'string' }, out: { type: 'string', default: 'build/whole-way' } } });
const out = path.resolve(options.out);

/** The address at which the computer gets to know its server, and which goes away in the middle of a film. GitHub's machines are in no network that has it. */
const FIRST_ADDRESS = '192.168.77.1';
/** Everybody in its network (ADD_ADDRESS). */
const EVERYBODY = '192.168.77.255';
const ACCOUNT = { username: 'admin', password: 'whole-way-1' };
const SERVER_NAME = 'Living Room';
const [HELPED, PAUSED, CUT, UPDATED] = ['Helped Film', 'Paused Film', 'Cut Film', 'Updated Film'];
/**
 * As a phone on a slow line asks for it: far less than the film has, so that its picture is converted, and made smaller (480p). That goes about four times as fast
 * as a Full HD film to Full HD: the film still plays without a stop where that figure is 0.8 and something else takes half of the processor.
 */
const PLAYER_KBPS = 1000;

/* -------------------------------- this Windows -------------------------------- */

const programData = process.env.ProgramData ?? 'C:\\ProgramData';
const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
const quoted = (text) => `'${text.replaceAll("'", "''")}'`;
const powershellArguments = (code) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  . ${quoted(path.join(import.meta.dirname, 'lib', 'worker-trial.ps1'))}
  & { ${code} } 6>$null
} catch {
  [Console]::Error.WriteLine("$($_.Exception.Message)")
  exit 1
}`, 'utf16le').toString('base64')];
/** Runs this in Windows PowerShell 5.1, with what the trials have in common, and gives what it has answered. Films go on meanwhile. */
async function windows(code, seconds = 60) {
  const shell = spawn('powershell.exe', powershellArguments(code), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const said = { stdout: '', stderr: '' };
  for (const from of ['stdout', 'stderr']) shell[from].setEncoding('utf8').on('data', (text) => (said[from] += text));
  const late = setTimeout(() => shell.kill(), seconds * 1000);
  const closed = once(shell, 'close');
  const [exitCode, signal] = await once(shell, 'exit');
  clearTimeout(late);
  // (What was started there and goes on could hold its output open for as long as it runs.)
  await Promise.race([closed, sleep(2000)]);
  if (signal) throw new Error(`Windows isn't done within ${seconds} s`);
  if (exitCode) throw new Error(said.stderr.trim() || `PowerShell ended with ${exitCode}`);
  return said.stdout.trim();
}

/** One address more for the card with the way out, until Windows starts again or it is taken away. (New-NetIPAddress would end DHCP there, and with it the machine's own line.) */
const ADD_ADDRESS = String.raw`
Add-Type -Namespace Own -Name Addresses -MemberDefinition @'
[DllImport("iphlpapi.dll")] public static extern uint AddIPAddress(uint address, uint mask, uint card, out uint context, out uint instance);
'@
$card = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1).ifIndex
# (Else Windows asks first whether somebody has it, and where the network answers for every address it would never be used.)
Set-NetIPInterface -InterfaceIndex $card -AddressFamily IPv4 -DadTransmits 0 -PolicyStore ActiveStore
function ConvertTo-Number([string]$Ip) { return [BitConverter]::ToUInt32([Net.IPAddress]::Parse($Ip).GetAddressBytes(), 0) }
$context = $instance = [uint32]0
$code = [Own.Addresses]::AddIPAddress((ConvertTo-Number $address), (ConvertTo-Number '255.255.255.0'), $card, [ref]$context, [ref]$instance)
if ($code) { throw "Windows takes no second address: $code" }
Wait-Until { (Get-NetIPAddress -IPAddress $address -ErrorAction SilentlyContinue).AddressState -eq 'Preferred' } "$address can be used" 20
@(Get-NetIPAddress -AddressFamily IPv4 | ForEach-Object { "$($_.IPAddress) ($($_.InterfaceAlias))" }) -join ', '`;

/**
 * Opens the icon's menu and presses something in it. What Windows sends to the icon's window for a click with the right button is sent here, for the icon itself can
 * lie behind the small arrow. From there on it is the menu that people see: it is asked for its items as a screen reader asks. (UI Automation gives PowerShell the
 * menu's window without any of them.)
 */
const PRESS_IN_ICON = String.raw`
Add-Type -ReferencedAssemblies Accessibility @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Accessibility;
public static class IconMenu {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr window, uint part, ref Guid kind, [MarshalAs(UnmanagedType.Interface)] out object its);
  static List<IntPtr> WindowsOf(uint process) {
    List<IntPtr> all = new List<IntPtr>();
    EnumWindows(delegate(IntPtr window, IntPtr more) {
      uint its;
      GetWindowThreadProcessId(window, out its);
      if (its == process) all.Add(window);
      return true;
    }, IntPtr.Zero);
    return all;
  }
  public static void Open(uint process) {
    // (The message that Windows Forms has chosen for its icons, and WM_RBUTTONUP. Its other windows do nothing with that.)
    foreach (IntPtr window in WindowsOf(process)) PostMessage(window, 0x800, IntPtr.Zero, (IntPtr)0x205);
  }
  // null: it is pressed. Else what there is instead.
  public static string Press(uint process, string item) {
    List<string> seen = new List<string>();
    foreach (IntPtr window in WindowsOf(process)) {
      if (!IsWindowVisible(window)) continue;
      Guid kind = typeof(IAccessible).GUID;
      object its;
      // (OBJID_CLIENT: what is in the window.)
      if (AccessibleObjectFromWindow(window, 0xFFFFFFFC, ref kind, out its) != 0) { seen.Add("a window that says nothing"); continue; }
      IAccessible menu = (IAccessible)its;
      for (int i = 1; i <= menu.accChildCount; i++) {
        string name = menu.get_accName(i);
        // (STATE_SYSTEM_UNAVAILABLE)
        bool can = (Convert.ToInt32(menu.get_accState(i)) & 1) == 0;
        if (name == item && can) { menu.accDoDefaultAction(i); return null; }
        seen.Add(can ? name : "(" + name + ")");
      }
    }
    return seen.Count == 0 ? "nothing" : string.Join(", ", seen.ToArray());
  }
}
'@
$id = [int]@(Get-Icon)[0].ProcessId
[IconMenu]::Open($id)
$script:seen = ''
try { Wait-Until { $script:seen = [IconMenu]::Press($id, $item); $null -eq $script:seen } "$item in the icon's menu can be pressed" 15 }
catch { throw "$($_.Exception.Message). It has: $script:seen" }`;

const pc = {
  program: path.join(programFiles, 'Vibe'),
  workerProgram: path.join(programFiles, 'Vibe Worker'),
  workerPage: path.join(programData, 'Vibe Worker Page'),
  films: 'C:\\Users\\Public\\vibe-worker-test\\films',
  /** For the whole computer, and for what is started from here. */
  letThisComputerPair: async () => {
    process.env.VIBE_PAIR_THIS_COMPUTER = '1';
    await windows("[Environment]::SetEnvironmentVariable('VIBE_PAIR_THIS_COMPUTER', '1', 'Machine')");
  },
  neverHadAny: () => windows(`
    foreach ($there in $settingsDir, $pageDir, $uninstallKey, (Join-Path $env:ProgramData 'Vibe')) { if (Test-Path -LiteralPath $there) { throw "this PC has had Vibe before: $there" } }
    New-Item -ItemType Directory -Force $work | Out-Null
    icacls.exe $work /grant '*S-1-1-0:(OI)(CI)M' | Out-Null`),
  addAddress: (address) => windows(`$address = ${quoted(address)}\n${ADD_ADDRESS}`),
  takeAddress: (address) => windows(`Remove-NetIPAddress -IPAddress ${quoted(address)} -Confirm:$false`),
  /** With what its pages suggest. */
  install: (setup) => windows(`Invoke-Setup ${quoted(setup)}`, 300),
  /** Vibe Worker may join a server on this PC from now on, and fetches its releases from here. */
  prepareWorker: (releases) => windows(`
    Set-ItemProperty -LiteralPath $registryKey -Name 'UpdateBase' -Value ${quoted(releases)}
    Restart-ForThisComputer`, 120),
  /** The programs that convert films now. */
  converters: async () => (await windows(`@(Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" | Where-Object { $_.CommandLine -like '*-f hls *' } | ForEach-Object { $_.ExecutablePath }) -join "\`n"`)).split(/\r?\n/).filter(Boolean),
  /** Which icons run. */
  icons: async () => (await windows('@(Get-Icon | ForEach-Object { $_.ProcessId }) -join " "')).split(' ').filter(Boolean),
  pressInIcon: (item) => windows(`$item = ${quoted(item)}\n${PRESS_IN_ICON}`),
  /** Who Vibe Worker is for its server, and which server that is. */
  who: () => windows('Get-Who'),
  installedWorker: () => windows('[string](Get-ItemProperty -LiteralPath $uninstallKey).DisplayVersion'),
  keepLogs: (folder) => windows(`
    $to = ${quoted(folder)}
    Add-Type -AssemblyName System.Drawing, System.Windows.Forms
    $screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
    $picture = New-Object Drawing.Bitmap $screen.Width, $screen.Height
    # (Windows refuses it while nobody is signed in. The logs are kept all the same.)
    try { [Drawing.Graphics]::FromImage($picture).CopyFromScreen($screen.Location, [Drawing.Point]::Empty, $screen.Size); $picture.Save("$to\\screen.png") } catch { "$_" | Set-Content -LiteralPath "$to\\screen.txt" }
    $missing = @()
    foreach ($from in (Join-Path $env:ProgramData 'Vibe\\logs'), $logsDir, "$inProgramFiles\\updates\\result.json", "$inProgramFiles\\updates\\setup.log", "$work\\setup.log") {
      if (-not (Test-Path -LiteralPath $from)) { continue }
      $name = $from.Substring(3) -replace '[\\\\ ]+', '-'
      # (What can't be copied takes nothing else with it.)
      try { Copy-Item -LiteralPath $from -Destination "$to\\$name" -Recurse -Force -ErrorAction SilentlyContinue -ErrorVariable +missing } catch { $missing += $_ }
    }
    (Get-NetIPAddress -AddressFamily IPv4 | Format-Table IPAddress, InterfaceAlias, AddressState -AutoSize | Out-String) +
      (Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(vibe|ffmpeg)' } | Format-List ProcessId, Name, CommandLine | Out-String) | Set-Content -LiteralPath "$to\\windows.txt"
    if ($missing) { throw ($missing -join '; ') }`),
  /** What was set for the whole computer. */
  putBack: (address) => windows(`
    [Environment]::SetEnvironmentVariable('VIBE_PAIR_THIS_COMPUTER', $null, 'Machine')
    Remove-NetIPAddress -IPAddress ${quoted(address)} -Confirm:$false -ErrorAction SilentlyContinue`),
};

/* -------------------------------- the steps -------------------------------- */

const began = performance.now();
const secondsSince = (ms) => round((performance.now() - ms) / 1000);
/** `how` gives what there is to say of it. */
async function step(name, how) {
  const from = performance.now();
  try {
    const more = await how();
    console.log(`PASS  ${name} (${secondsSince(from)} s)${more ? `: ${more}` : ''}`);
  } catch (e) {
    console.log(`FAIL  ${name} (${secondsSince(from)} s): ${e.message}`);
    throw e;
  }
}
function must(ok, what) {
  if (!ok) throw new Error(what);
}

/** The setup programs in a folder, and their version. */
function setupsIn(folder) {
  must(folder, 'say with --setups and --next where the setup programs are');
  const names = fs.readdirSync(folder);
  const one = (pattern) => {
    const found = names.flatMap((name) => pattern.exec(name) ?? []);
    must(found.length === 2, `${folder} has to have one ${pattern.source}, and has ${names.join(', ')}`);
    return { file: path.resolve(folder, found[0]), version: found[1] };
  };
  const [vibe, worker] = [one(/^vibe-(\d.*)-windows-x64-setup\.exe$/), one(/^vibe-worker-(\d.*)-windows-x64-setup\.exe$/)];
  must(vibe.version === worker.version, `${folder} has two versions`);
  return { version: vibe.version, vibe: vibe.file, worker: worker.file };
}

/* -------------------------------- the server -------------------------------- */

const server = Object.assign(new FilmServer(), { base: 'http://127.0.0.1:8484', account: ACCOUNT, transcodes: path.join(programData, 'Vibe', 'transcodes') });
/** The version that answers. */
const serverVersion = async () => (await server.call('GET', '/system/info', undefined, {})).version;
/** The computer that helps, as Admin gets to know of it. null: there is none. */
const helper = async () => (await server.call('GET', '/admin/workers'))[0] ?? null;
const asking = async () => (await server.call('GET', '/admin/workers/asking')).requests;

/** What the server goes by when it chooses who converts a film, and when somebody last looked: it tells that only every 30 s. */
let goesBy = null;
let lookedAt = -Infinity;
async function whatItGoesBy() {
  if (performance.now() - lookedAt < 30_000) return goesBy;
  const r = await fetch(`${server.base}/api/v1/admin/diagnostics.zip`, { headers: server.headers });
  must(r.ok, `the server's diagnostics: ${r.status}`);
  goesBy = JSON.parse(readZip(Buffer.from(await r.arrayBuffer())).get('conversions.json').toString());
  lookedAt = performance.now();
  return goesBy;
}

/** A film begins, as the web app plays it. Gives who converts it: by the server's word, and where the programs at work lie. */
async function begin(title, more = {}) {
  const player = new Player(server, title, { kbps: PLAYER_KBPS, ...more });
  await player.play(title);
  const firstMs = await player.goingOn(60);
  const programs = await comes(async () => {
    const its = await pc.converters();
    return its.length && its;
  }, 60, `${title}: a converter at work`);
  return { player, firstMs, programs, computer: await converts(player) };
}
/** The computer that converts this film. null: the server itself. */
async function converts({ session, title }) {
  const its = (await server.call('GET', '/sessions')).find(({ id }) => id === session);
  must(its?.transcodeInfo, `${title}: the server doesn't say that it is converted`);
  return its.transcodeInfo.computer ?? null;
}
/** The computer has to convert this film, with its own program. */
async function mustBeBy(name, { player, programs, computer }) {
  if (computer !== name) throw new Error(`${computer ?? 'the server'} converts ${player.title}. ${await whatItGoesBy().then(whoCouldHave, (e) => `(Nobody knows why: ${e.message})`)}`);
  must(lieIn(programs, pc.workerProgram), `its converter runs from ${programs.join(', ')}`);
}
async function end({ player }) {
  await player.close();
  await comes(async () => !(await pc.converters()).length, 60, `${player.title}: its converter is gone`);
}
const lieIn = (programs, folder) => programs.every((file) => path.dirname(file).toLowerCase() === folder.toLowerCase());

/* -------------------------------- the pages -------------------------------- */

let browser = null;
/** The page of Vibe Worker, and the one of its server. */
const pages = {};

/** Signs in at the server's page, as a person does. */
async function signIn(page) {
  const [profile, password] = [page.locator('.profile').first(), page.getByLabel('Password')];
  await comes(async () => (await profile.isVisible()) || password.isVisible(), 30, 'the page to sign in');
  if (await profile.isVisible()) await profile.click();
  const name = page.getByLabel('Username');
  await name.waitFor();
  if (!(await name.inputValue())) await name.fill(ACCOUNT.username);
  await password.fill(ACCOUNT.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await password.waitFor({ state: 'hidden' });
}
/** Where Admin lists the computers that help. */
const listedAs = (name) => pages.admin.getByRole('group', { name, exact: true });
const openComputers = (base) => pages.admin.goto(`${base}/admin/settings?tab=transcoding`);

/** Somebody types where the server is. */
async function typeAddress(address) {
  const field = pages.worker.getByLabel('Address of the server');
  if (!(await field.isVisible())) await pages.worker.getByRole('button', { name: 'Type the address' }).last().click();
  await field.fill(address);
  await pages.worker.locator('.worker-address').getByRole('button', { name: 'Continue' }).click();
}

/* -------------------------------- all of it -------------------------------- */

/** Something of this PC is changed. (Not where the script refuses to begin.) */
let begun = false;

async function wholeWay() {
  const [now, next] = [setupsIn(options.setups), setupsIn(options.next)];
  /** What Vibe Worker fetches its update from, in place of GitHub. */
  const setupName = path.basename(next.worker);
  const sum = crypto.createHash('sha256').update(fs.readFileSync(next.worker)).digest('hex');
  const fetched = [];
  const releases = http.createServer((req, res) => {
    fetched.push(req.url);
    if (req.url === `/v${next.version}/SHA256SUMS.txt`) return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(`${sum}  ${setupName}\n`);
    if (req.url !== `/v${next.version}/${setupName}`) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(next.worker).size });
    // (Whoever fetches it can break off and come again.)
    pipeline(fs.createReadStream(next.worker), res, (e) => e && console.log(`(${setupName} wasn't sent to its end: ${e.message})`));
  }).listen(0, '127.0.0.1').unref();
  await once(releases, 'listening');

  await step('this PC has a second address, and lets itself help its own server', async () => {
    await pc.neverHadAny();
    begun = true;
    await pc.letThisComputerPair();
    return pc.addAddress(FIRST_ADDRESS);
  });

  await step(`the server is installed, version ${now.version}`, async () => {
    await pc.install(now.vibe);
    await comes(async () => (await serverVersion()) === now.version, 60, 'the server answers');
  });

  await step('it has its first account and its films', async () => {
    await server.call('POST', '/setup', { serverName: SERVER_NAME, ...ACCOUNT }, {});
    server.headers = await server.signIn('whole-way');
    // (Pictures for the timeline would be made beside the films that are tried here.)
    const { updates } = await server.call('PUT', '/settings', { trickplay: { enabled: false } });
    must(updates.autoCheck && updates.autoInstall, 'a new server should bring its computers to its version by itself');
    makeOnce((name) => path.join(pc.program, `${name}.exe`), pc.films, 'made.txt', 'Films for scripts/worker-whole-way.mjs', (film, file) => {
      film(6, file(HELPED), '1920x1080', 8, h264('ultrafast', 12, 14), surround);
      for (const other of [PAUSED, CUT, UPDATED]) sameFilm(file(HELPED), file(other));
    });
    await server.addFilms('Films', pc.films, 4);
    await server.meet();
    must((await server.call('GET', '/admin/workers/asking')).mayAsk, 'on a new server other computers should be allowed to ask');
  });

  const setupAt = performance.now();
  await step(`Vibe Worker is installed, version ${now.version}`, async () => {
    await pc.install(now.worker);
    await pc.prepareWorker(`http://127.0.0.1:${releases.address().port}`);
    await comes(async () => (await pc.icons()).length === 1, 60, 'its icon is there');
  });

  let name;
  /** This network carries no broadcast: then an address is typed, as a person has to. */
  let typed = false;
  await step('its page finds the server', async () => {
    // (Broken off, the script still takes its pictures, so it ends the browser itself.)
    browser = await chromium.launch({ channel: 'msedge', handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    const context = await browser.newContext({ locale: 'en-US' });
    context.setDefaultTimeout(60_000);
    const page = pages.worker = await context.newPage();
    const { port, startId } = JSON.parse(fs.readFileSync(path.join(pc.workerPage, 'page.json'), 'utf8'));
    await page.goto(`http://127.0.0.1:${port}/#ticket=${makeTicket(fs.readFileSync(path.join(pc.workerPage, 'key', 'page.key')), { startId, port })}`);
    name = await page.getByLabel('Name of the computer').inputValue();
    must(name, 'the page suggests no name');
    await page.getByRole('button', { name: 'Get started' }).click();
    const its = page.locator('.worker-server', { hasText: FIRST_ADDRESS });
    const byItself = await its.waitFor({ timeout: 20_000 }).then(() => true, () => false);
    const shown = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
    typed = mustType({ found: byItself, carried: await carriesBroadcast(FIRST_ADDRESS, EVERYBODY), to: EVERYBODY, shown });
    if (typed) {
      await typeAddress(FIRST_ADDRESS);
      await its.waitFor();
    }
    // (A server with several addresses is found at each, one after the other, and then the page lets somebody choose. This PC has several. Who pressed Connect before the
    // second one comes could press it just when there is something to choose, and nothing would happen.)
    const radio = its.getByRole('radio');
    if (!typed) await radio.waitFor({ timeout: 20_000 }).catch(() => {});
    const found = await page.locator('.worker-server').allInnerTexts();
    if (await radio.count()) await radio.check();
    await page.getByRole('button', { name: 'Connect' }).click();
    return `${typed ? `NOT BY ITSELF: nothing that is sent to ${EVERYBODY} arrives here, so the address was typed. ` : ''}${found.map((one) => one.trim().split('\n')[0]).join(' | ')}`;
  });

  let figure;
  await step('Admin shows the same code, and one Approve is enough', async () => {
    const code = (await pages.worker.locator('.worker-code').innerText()).trim();
    must(/^\d{3}\s\d{3}$/.test(code), `this is no code: ${code}`);
    const [admin] = await Promise.all([pages.worker.context().waitForEvent('page'), pages.worker.getByRole('link', { name: `Open ${SERVER_NAME}` }).click()]);
    pages.admin = admin;
    await signIn(admin);
    const card = admin.locator('.oc-asks .oc-card');
    await card.first().waitFor();
    must((await card.count()) === 1, 'more than one computer asks');
    const shown = (await card.locator('.oc-code').innerText()).trim();
    must(shown.replace(/\s/g, ' ') === code.replace(/\s/g, ' '), `Admin shows ${shown}, and the page ${code}`);
    must((await card.innerText()).includes(name), `the card doesn't name ${name}`);
    const approve = card.getByRole('button', { name: 'Approve' });
    // (For a moment after a card has come nothing on it can be pressed.)
    await comes(async () => !(await approve.getAttribute('aria-disabled')), 60, 'Approve can be pressed');
    await approve.click();
    const approvedAt = performance.now();
    figure = comes(async () => {
      const fullHd = (await helper())?.processor?.fullHd;
      return fullHd != null && { fullHd, s: secondsSince(approvedAt) };
    }, 300, 'the first figure of how fast the computer is');
    // (It is waited for in the next step. Until then nobody would hear that it has failed.)
    figure.catch(() => {});
    await card.waitFor({ state: 'hidden' });
    return code;
  });

  await step('the computer is tested, and its page says "You\'re all set"', async () => {
    await pages.worker.getByRole('heading', { name: `${name} is ready to help.` }).waitFor({ timeout: 300_000 });
    await pages.worker.getByRole('button', { name: 'Continue' }).click();
    await pages.worker.getByRole('heading', { name: `You're all set. ${name} now converts films for ${SERVER_NAME}` }).waitFor();
    const allSet = secondsSince(setupAt);
    const { fullHd, s } = await figure;
    await comes(async () => (await helper())?.state === 'ready', 180, 'the computer is ready');
    return `from starting setup to "You're all set" ${allSet} s, from Approve to the first figure ${s} s (Full HD films ${round(fullHd, 2)} times as fast as they play)`;
  });

  /*
   * Who gets a film otherwise is whoever has most to spare: by how fast each processor was in its test, and by what other programs leave of the computer's. Here both are one
   * PC, so what the server itself converts is another program for the computer, and its share goes down for ten seconds. On a slow or busy day the server would rightly keep
   * the film. (share.ts, with tests of its own.) By a list the computer gets every film that it takes, however fast it is, and the server those that nobody takes.
   */
  await step('it stands on the list of Advanced mode by itself, and nothing else does', async () => {
    await server.call('PUT', '/settings', { transcoding: { mode: 'advanced' } });
    const [{ transcoding: { mode, balancing, targets } }, { id }] = [await server.call('GET', '/settings'), await helper()];
    must(mode === 'advanced' && balancing === 'priority' && targets?.length && targets.every(({ workerId }) => workerId === id), `the list is ${JSON.stringify({ mode, balancing, targets })}, and the computer ${id}`);
  });

  await step('it converts a Full HD film', async () => {
    const film = await begin(HELPED, { parts: 20, hand: 120 });
    await mustBeBy(name, film);
    await until(() => film.player.loaded.size >= 20, 180, '20 parts of the film');
    must(!film.player.errors.length, errorsOf([film.player]).join('; '));
    await end(film);
    return `${film.programs.join(', ')}; the first picture after ${round(film.firstMs / 1000)} s, 20 parts`;
  });

  await step('paused in its icon: the next film stays on the server', async () => {
    await pc.pressInIcon('Pause');
    await comes(async () => (await helper())?.paused, 30, 'the computer is paused');
    await openComputers(`http://${FIRST_ADDRESS}:8484`);
    await listedAs(name).getByText('Paused', { exact: true }).waitFor();
    const film = await begin(PAUSED);
    must(film.computer === null, `${film.computer} converts it`);
    must(lieIn(film.programs, pc.program), `its converter runs from ${film.programs.join(', ')}`);
    await end(film);
    await pc.pressInIcon('Go on');
    await comes(async () => {
      const its = await helper();
      return its && !its.paused && its.state === 'ready';
    }, 180, 'the computer goes on');
    return film.programs.join(', ');
  });

  await step('its line goes over to another address of the server in the middle of a film', async () => {
    const before = await helper();
    must(before?.address === FIRST_ADDRESS, `its line comes from ${before?.address ?? 'nowhere'}`);
    const film = await begin(CUT);
    const { player } = film;
    // (Without the list this is where the film could be the server's: that has just converted one itself. So it is told how much was free.)
    const free = await whatItGoesBy().then(({ computers }) => `${Math.round(computers[0].free * 100)} %`, () => 'nobody knows how much');
    await mustBeBy(name, film);
    await until(() => player.inHand() >= 25, 120, 'the film has enough in hand');
    await pc.takeAddress(FIRST_ADDRESS);
    const cutAt = performance.now();
    // (Much more of the film is ready by now than its player has in hand, and all of that is shown whether anybody goes on making it or not.)
    const fresh = player.sureToBeNew();
    if (typed) {
      await pages.worker.getByRole('button', { name: 'Show the status page' }).click();
      await pages.worker.getByRole('button', { name: 'Type the address' }).last().waitFor({ timeout: 90_000 });
      await typeAddress('127.0.0.1');
    }
    const after = await comes(async () => {
      const its = await helper();
      return its?.online && its.address !== FIRST_ADDRESS && its;
    }, 180, 'the computer is back by another address');
    const backS = secondsSince(cutAt);
    must(after.id === before.id, 'it is another computer now');
    await player.watch(40);
    await player.watchPart(fresh);
    const { stops, seconds } = player.stops();
    must(!stops && !player.errors.length, `the film stood still ${stops} times (${seconds} s); ${errorsOf([player]).join('; ')}`);
    const who = await converts(player);
    await end(film);
    return `begun with ${free} of the processor free; back after ${backS} s by ${after.address}; the film never stood still to part ${fresh}, which was made after the address had gone, and ${who ?? 'the server'} converts it since`;
  });

  await step(`both come to version ${next.version}, Vibe Worker by its server's word alone`, async () => {
    const [before, who, [icon]] = [await helper(), await pc.who(), await pc.icons()];
    must(!fetched.length, `something was fetched before there was an update: ${fetched.join(', ')}`);
    await pages.worker.evaluate(() => (window.isOfBefore = true));
    await pc.install(next.vibe);
    await comes(async () => (await serverVersion()) === next.version, 60, 'the new server answers');
    const serverAt = performance.now();
    const after = await comes(async () => {
      const its = await helper();
      return its?.online && its.version === next.version && its;
    }, 300, `the computer is there with version ${next.version}`);
    const computerS = secondsSince(serverAt);
    must(fetched.includes(`/v${next.version}/${setupName}`), `it has its version from elsewhere: ${fetched.join(', ')}`);
    must(after.id === before.id && (await pc.who()) === who, 'it is another computer now, or belongs to another server');
    await comes(async () => (await pc.installedWorker()) === next.version, 60, 'Windows lists the new version');
    await comes(async () => {
      const its = await pc.icons();
      return its.length === 1 && its[0] !== icon;
    }, 60, 'its icon is back');
    must(!(await asking()).length, 'it asks for approval again');
    // (It loads itself anew once it hears of another version, and whatever somebody has begun there is gone then.)
    await comes(() => pages.worker.evaluate(() => !window.isOfBefore), 120, 'its page is that of the new version');
    return `${computerS} s after the new server's start, still paired`;
  });

  await step('with its new version, and over its new line, it converts a film', async () => {
    const { address } = await comes(async () => {
      const its = await helper();
      return its?.state === 'ready' && its;
    }, 180, 'the computer is ready');
    must(address !== FIRST_ADDRESS, `its line still comes from ${address}`);
    const film = await begin(UPDATED, { parts: 3 });
    await mustBeBy(name, film);
    await until(() => film.player.loaded.size >= 3, 60, '3 parts of the film');
    must(!film.player.errors.length, errorsOf([film.player]).join('; '));
    await end(film);
    return `by ${address}, ${film.programs.join(', ')}`;
  });

  await step('"It isn\'t there" sends it away: Admin lists it no more', async () => {
    // (Nobody has signed in at this address yet.)
    await openComputers(server.base);
    await signIn(pages.admin);
    await openComputers(server.base);
    await listedAs(name).waitFor();
    await pages.worker.getByRole('button', { name: typed ? 'Change server' : 'It isn\'t there' }).click();
    await pages.worker.getByRole('button', { name: 'Leave', exact: true }).click();
    await comes(async () => !(await helper()), 60, 'the server has it no more');
    await listedAs(name).waitFor({ state: 'detached' });
  });
}

/** Pictures of both pages and of the screen, and every log. Once: it is asked for where a step fails, and where the script crashes or is broken off. */
let kept = null;
const keepWhatThereIs = () => (kept ??= keepAll());
async function keepAll() {
  fs.mkdirSync(out, { recursive: true });
  const tries = [
    ...Object.entries(pages).map(([name, page]) => async () => {
      await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
      fs.writeFileSync(path.join(out, `${name}.txt`), `${page.url().replace(/#.*/, '')}\n${await page.locator('body').innerText()}`);
    }),
    async () => fs.writeFileSync(path.join(out, 'computers.json'), JSON.stringify({ computers: await server.call('GET', '/admin/workers'), asking: await server.call('GET', '/admin/workers/asking') }, null, 2)),
    async () => fs.writeFileSync(path.join(out, 'conversions.json'), JSON.stringify(await whatItGoesBy().catch((e) => goesBy ?? Promise.reject(e)), null, 2)),
    () => pc.keepLogs(out),
  ];
  for (const one of tries) await one().catch((e) => console.log(`(This is missing in ${out}: ${e.message.split('\n')[0]})`));
}

await runScript(async () => {
  try {
    await wholeWay();
    console.log(`PASS  the whole way (${secondsSince(began)} s)`);
  } catch (e) {
    await keepWhatThereIs();
    throw e;
  } finally {
    await browser?.close();
  }
}, async () => {
  if (halt.why) await keepWhatThereIs();
  if (begun) await pc.putBack(FIRST_ADDRESS).catch((e) => console.log(`(What was set for this PC isn't put back: ${e.message})`));
});
