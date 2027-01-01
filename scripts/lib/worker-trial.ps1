<#
  What the trials of Vibe Worker's setup on a real Windows have in common: where its things lie, looking and waiting, doing something
  as another account, the worker and the icon that run, its page, setup without its questions, and a Vibe server to which it
  belongs. For scripts\worker-setup-test.ps1, scripts\worker-beside-server-test.ps1 and scripts\worker-whole-way.mjs, which read it
  in with a dot. In Windows PowerShell 5.1.

  That server (Start-Server) needs `npm ci` and `npm run build -w shared`: it runs out of this folder's own code.
#>
$settingsDir = Join-Path $env:ProgramData 'Vibe Worker'
$pageDir = Join-Path $env:ProgramData 'Vibe Worker Page'
$keyDir = Join-Path $pageDir 'key'
$logsDir = Join-Path $pageDir 'logs'
$registryKey = 'HKLM:\SOFTWARE\Vibe Worker'
$uninstallKeys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
$uninstallKey = "$uninstallKeys\{97A58AA9-E590-41D4-A59E-E4702BF29EA4}_is1"
$signIn = 'Software\Microsoft\Windows\CurrentVersion\Run'
# What the icon keeps for whoever is signed in here.
$keptKey = 'HKCU:\Software\Vibe Worker'
$updaterTask = 'Vibe Worker updater'
$startMenu = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Vibe Worker.lnk'
$inProgramFiles = Join-Path $env:ProgramFiles 'Vibe Worker'
# A place that every account may use.
$work = 'C:\Users\Public\vibe-worker-test'
$sidType = [Security.Principal.SecurityIdentifier]
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$System = 'S-1-5-18'; $LocalService = 'S-1-5-19'; $Administrators = 'S-1-5-32-544'; $Users = 'S-1-5-32-545'

# ------------------------------ looking and waiting ------------------------------

function Expect($Ok, [string]$What) {
  if (-not $Ok) { throw "Not so: $What" }
  Write-Host "  ok: $What"
}
function Expect-Same([string]$Is, [string]$Wanted, [string]$What) {
  if ($Is -ne $Wanted) { throw "$What`n--- is`n$Is`n--- should be`n$Wanted" }
  Write-Host "  ok: $What"
}
function Wait-Until([scriptblock]$There, [string]$What, [int]$Seconds = 60) {
  for ($i = 0; $i -lt $Seconds * 5; $i++) { if (& $There) { return }; Start-Sleep -Milliseconds 200 }
  throw "$What, but not within $Seconds s"
}

# ------------------------------ as another account ------------------------------

# Starts a program as another account: one that New-Account in scripts\worker-setup-test.ps1 made, or the number of SYSTEM or LOCAL SERVICE.
function Start-As($Who, [string]$Task, [string]$Program, [string]$Arguments) {
  $action = New-ScheduledTaskAction -Execute $Program -Argument $Arguments -WorkingDirectory $work
  if ($Who -is [string]) {
    Register-ScheduledTask -TaskName $Task -Action $action -Principal (New-ScheduledTaskPrincipal -UserId $Who -LogonType ServiceAccount) -Force | Out-Null
  } else {
    Register-ScheduledTask -TaskName $Task -Action $action -User $Who.Name -Password $Who.Password -Force | Out-Null
  }
  Start-ScheduledTask -TaskName $Task
}
# Runs PowerShell as another account, and gives what it said.
function Invoke-As($Who, [string]$Code, [int]$Seconds = 90) {
  $task = 'Vibe Worker test'
  $said = "$work\said.txt"
  Remove-Item -LiteralPath $said -Force -ErrorAction SilentlyContinue
  @"
`$ErrorActionPreference = 'Stop'
function Attempt([string]`$What, [scriptblock]`$How) { try { & `$How | Out-Null; "yes `$What" } catch { "no `$What" } }
`$said = try { @(& { $Code }) -join "``n" } catch { "failed: `$_" }
[IO.File]::WriteAllText('$said.part', `$said)
[IO.File]::Move('$said.part', '$said')
"@ | Set-Content -LiteralPath "$work\code.ps1" -Encoding UTF8
  Start-As $Who $task 'powershell.exe' "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$work\code.ps1`""
  Wait-Until { Test-Path -LiteralPath $said } "$(if ($Who -is [string]) { $Who } else { $Who.Name }) says something" $Seconds
  Unregister-ScheduledTask -TaskName $task -Confirm:$false
  $text = [IO.File]::ReadAllText($said).Trim()
  [IO.File]::Delete($said)
  if ($text -like 'failed:*') { throw $text }
  return $text
}

# ------------------------------ the worker that is installed ------------------------------

function Get-Worker { return @(Get-Process -Name 'vibe-worker' -ErrorAction SilentlyContinue) }
function Get-WorkerTask { return Get-ScheduledTask -TaskName 'Vibe Worker' -ErrorAction SilentlyContinue }
# The icons that run. (The worker's own copy of that program is none.)
function Get-Icon { return @(Get-CimInstance Win32_Process -Filter "Name='VibeWorkerTray.exe'" | Where-Object { $_.CommandLine -notlike '*--watch' }) }
function Stop-Icon { Get-Icon | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }
function Get-LogText([string]$File = (Join-Path $logsDir 'vibe.log')) {
  if (-not (Test-Path -LiteralPath $File)) { return '' }
  $stream = [IO.File]::Open($File, 'Open', 'Read', 'ReadWrite, Delete')
  try { return (New-Object IO.StreamReader $stream).ReadToEnd() } finally { $stream.Dispose() }
}
# The one that runs now has said so. (The log can have the same line of one before it.)
function Wait-Up([string]$How) {
  Wait-Until {
    $its = @(Get-Worker)
    if ($its.Count -ne 1) { return $false }
    $since = try { $its[0].StartTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') } catch { return $false }
    @([regex]::Matches((Get-LogText), "(?m)^(\S+Z) .* runs in the $How") | Where-Object { [string]::CompareOrdinal($_.Groups[1].Value, $since) -ge 0 }).Count
  } "Vibe Worker is up in the $How"
  Write-Host "  ok: it is up, in the $How"
}

# The page: where page.json says it is there is a program that has the key, and it answers.
function Test-Page {
  $file = "$pageDir\page.json"
  Wait-Until { (Test-Path -LiteralPath $file) -and (Get-Content -Raw -LiteralPath $file) -match 'startId' } 'page.json is there'
  $said = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
  $at = "http://127.0.0.1:$($said.port)"
  Expect ($said.port -ge 8485 -and $said.startId) "page.json says where the page is ($at)"
  Wait-Until { try { Invoke-WebRequest -UseBasicParsing "$at/" -TimeoutSec 5 | Out-Null; $true } catch { $false } } 'the page answers'
  Expect ((Invoke-WebRequest -UseBasicParsing "$at/" -TimeoutSec 5).Content -match '<title>') 'the page is there'
  $challenge = [guid]::NewGuid().ToString('N')
  $hmac = New-Object Security.Cryptography.HMACSHA256 (, [IO.File]::ReadAllBytes("$keyDir\page.key"))
  $proof = [Convert]::ToBase64String($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("hello`n$($said.port)`n$challenge"))).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  Expect-Same (Invoke-RestMethod "$at/local/hello?c=$challenge" -TimeoutSec 5).proof $proof 'and has the key'
  Expect ((Invoke-RestMethod "$at/local/state" -TimeoutSec 5).access -eq 'view') 'and says how it is'
}

# In the background: from now on it may join a server on this same PC.
function Restart-ForThisComputer {
  Stop-ScheduledTask -TaskName 'Vibe Worker'
  Wait-Until { -not (Get-Worker) } 'the worker is stopped'
  [IO.File]::WriteAllText("$settingsDir\test.json", '{ "thisComputer": true }')
  Remove-Item -LiteralPath "$pageDir\page.json"
  Start-ScheduledTask -TaskName 'Vibe Worker'
  Test-Page
}

# ------------------------------ a setup program ------------------------------

# A setup program or an uninstaller, without its questions.
function Invoke-Setup([string]$File, [string[]]$More = @(), [switch]$AsSystem) {
  Remove-Item -LiteralPath "$work\setup.log" -Force -ErrorAction SilentlyContinue
  $arguments = (@('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$work\setup.log`"") + $More) -join ' '
  if ($AsSystem) {
    $code = [int](Invoke-As $System "`$p = Start-Process -FilePath '$File' -ArgumentList '$arguments' -PassThru; `$null = `$p.Handle; `$p.WaitForExit(); `$p.ExitCode" 240)
  } else {
    $p = Start-Process -FilePath $File -ArgumentList $arguments -PassThru
    # (Without having asked for it now there is no exit code later. Not -Wait: that would also wait for the icon that setup starts.)
    $null = $p.Handle
    if (-not $p.WaitForExit(240000)) { throw "$File isn't done after 4 minutes" }
    $code = $p.ExitCode
  }
  if ($code) { throw "$File $More ended with $code" }
}

# ------------------------------ a server for it ------------------------------

# A Vibe server on this PC that takes in the worker which is installed here. It writes down how that worker is, one line for each
# change: here, gone <why>, forgotten. With a button of the worker's page and what to choose with it, it only presses that one.
# What it is to do later comes in a file beside that one: another version to be from then on, for which all lines begin anew, or
# something to tell the worker.
$serverCode = @'
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [root, pageDir, file, button, choice] = process.argv.slice(2);
const say = (what) => fs.appendFileSync(file, `${what}\n`);
process.on('uncaughtException', (e) => {
  say(e.stack);
  process.exit(1);
});
const its = (file) => import(pathToFileURL(path.join(root, 'server', file)).href);
process.env.VIBE_PAIR_THIS_COMPUTER = '1';
await its('test/setup.ts'); // (a data folder of its own)
const { makeTicket } = await its('src/worker/pageKeys.ts');
const { port, startId } = JSON.parse(fs.readFileSync(path.join(pageDir, 'page.json'), 'utf8'));
const origin = `http://127.0.0.1:${port}`;
const ask = async (at, headers, body) => {
  const answer = await fetch(`${origin}/local/${at}`, { headers: { ...headers, origin }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  if (!answer.ok) throw new Error(`${at}: ${answer.status}`);
  return answer.status === 204 ? null : answer.json();
};
const { secret } = await ask('open', {}, { ticket: makeTicket(fs.readFileSync(path.join(pageDir, 'key', 'page.key')), { startId, port, at: Date.now() }) });
const press = (what, body) => ask(`do/${what}`, { 'x-vibe-tab': secret }, body);
if (button) {
  await press(button, { [button]: choice });
  process.exit(0);
}

const { buildApp } = await its('src/app.ts');
const { createUser } = await its('src/services/auth.ts');
const { approve, setMayAsk, waiting } = await its('src/services/workers/asking.ts');
const { listWorkers } = await its('src/services/workers/registry.ts');
const { updateSettings } = await its('src/services/settings.ts');
const { config } = await its('src/config.ts');
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const admin = await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
setMayAsk(true);
// (Computers are told of an update only by what Tell-Server in scripts/worker-setup-test.ps1 sends, or it would come twice, and too early.)
updateSettings({ updates: { autoInstall: false } });

const until = async (what, there) => {
  for (const begun = Date.now(); Date.now() - begun < 60_000; await new Promise((done) => setTimeout(done, 100))) {
    const is = await there();
    if (is) return is;
  }
  throw new Error(`${what}: not within a minute`);
};
const full = async () => (await ask('state', { 'x-vibe-tab': secret })).full;
await press('name', { name: 'Garage PC' });
await press('address', { text: `127.0.0.1:${app.server.address().port}` });
await press('connect', { key: (await until('the server on the page', async () => (await full()).server)).key });
approve((await until('the worker to ask', () => waiting()[0])).id, admin);

let last = '';
setInterval(() => {
  const [worker] = listWorkers();
  const now = !worker ? 'forgotten' : worker.online ? 'here' : `gone ${worker.gone?.why}`;
  if (now !== last && (worker || last)) say(now);
  last = now;
  if (!fs.existsSync(`${file}.todo`)) return;
  const { version, tell } = JSON.parse(fs.readFileSync(`${file}.todo`, 'utf8'));
  fs.rmSync(`${file}.todo`);
  const lines = app.websocketServer.clients;
  if (tell) lines.forEach((line) => line.send(JSON.stringify(tell)));
  if (!version) return;
  config.version = version;
  lines.forEach((line) => line.terminate());
  // (Back at once, a worker would not have been away for this list.)
  setTimeout(() => (last = 'cut'), 1000);
}, 100);
'@
function Start-Server([string]$More = '') {
  $root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
  Set-Content -LiteralPath "$work\server.mjs" -Value $serverCode -Encoding ASCII
  return Start-Process -FilePath 'node.exe' -WorkingDirectory "$root\server" -WindowStyle Hidden -PassThru `
    -ArgumentList "--disable-warning=ExperimentalWarning --import tsx `"$work\server.mjs`" `"$root`" `"$pageDir`" `"$work\server.txt`" $More"
}
function Get-ServerLines { return @(Get-Content -LiteralPath "$work\server.txt" -ErrorAction SilentlyContinue) }
function Wait-Server([string]$Says) {
  try { Wait-Until { @(Get-ServerLines)[-1] -eq $Says } "the server says `"$Says`"" 90 }
  catch { throw "$_`n$((Get-ServerLines) -join "`n")" }
  Write-Host "  ok: the server says: $Says"
}

# By what the worker is known to its server, and by which server it is: one line.
function Get-Who {
  Set-Content -LiteralPath "$work\who.mjs" -Encoding ASCII -Value @'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const its = (key) => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(key).value);
console.log(its('workerIdentity').publicKey, its('workerServer').paired.id);
db.close();
'@
  $said = & node.exe --disable-warning=ExperimentalWarning "$work\who.mjs" "$settingsDir\worker.db"
  if ($LASTEXITCODE -or "$said" -notmatch '^\S{40,} \S+$') { throw "who the worker is can't be read: $said" }
  return "$said"
}
