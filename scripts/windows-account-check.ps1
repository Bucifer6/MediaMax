<#
  What the account LOCAL SERVICE may do on this Windows: the background task of Vibe Worker runs as it, because it has few
  rights. docs/decisions.md has the result for the Windows of GitHub's machines. Run it again when a new Windows is in doubt:

    powershell -ExecutionPolicy Bypass -File scripts\windows-account-check.ps1 -Ffmpeg <ffmpeg.exe> [-Node <node.exe>]

  As administrator, in Windows PowerShell 5.1. It prints one line "yes|no <what>" for each thing. The first ones are those
  that Vibe Worker can't do without: one "no" there, and its task has to run as SYSTEM. Two things have to fail, which shows
  that rights count where this was tried. It removes everything that it made.
#>
param(
  [Parameter(Mandatory = $true)][string]$Ffmpeg,
  [string]$Node = (Get-Command node.exe).Source
)
$ErrorActionPreference = 'Stop'
$name = 'Vibe account check'
$program = Join-Path $env:ProgramFiles $name
$data = Join-Path $env:ProgramData $name
$open = Join-Path $data 'open'
$shut = Join-Path $data 'shut'

# What runs as LOCAL SERVICE: `node check.mjs all` tries everything, `node check.mjs convert` only converts, until somebody ends it.
$code = @'
import { spawn, spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const { ffmpeg, open, shut, named, unnamed } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'check.json'), 'utf8'));
const inOpen = (file) => path.join(open, file);

async function can(what, how) {
  let line;
  try {
    const more = await how();
    line = `yes ${what}${more ? ` (${more})` : ''}`;
  } catch (e) {
    line = `no ${what} (${String(e.message).trim().replace(/\s+/g, ' ').slice(0, 300)})`;
  }
  fs.appendFileSync(inOpen('result.txt'), `${line}\n`);
}
function run(program, args, timeout = 30_000) {
  const begun = Date.now();
  const p = spawnSync(program, args, { encoding: 'utf8', timeout, windowsHide: true });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error(`exit code ${p.status}: ${p.stderr}${p.stdout}`);
  return { said: p.stdout, took: `${((Date.now() - begun) / 1000).toFixed(1)} s` };
}
async function until(what, there, ms = 20_000) {
  for (const begun = Date.now(); Date.now() - begun < ms; await sleep(200)) if (there()) return;
  throw new Error(`${what}: not within ${ms / 1000} s`);
}

if (process.argv[2] === 'convert') {
  const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc', '-f', 'null', '-'], { stdio: 'ignore', windowsHide: true });
  await once(p, 'spawn');
  fs.writeFileSync(inOpen('converting.json'), JSON.stringify([process.pid, p.pid]));
  await once(p, 'exit');
} else {
  await can('it is LOCAL SERVICE', () => {
    if (!run('whoami.exe', ['/user']).said.includes('S-1-5-19')) throw new Error(run('whoami.exe', ['/user']).said);
  });
  await can('start another task whose list names it', async () => {
    run('schtasks.exe', ['/Run', '/TN', named]);
    await until('it has run', () => fs.existsSync(inOpen('named.txt')));
  });
  await can('make, rename and delete files, and use a database, where it may write', () => {
    fs.mkdirSync(inOpen('folder'));
    fs.writeFileSync(inOpen('folder\\one'), 'x');
    fs.renameSync(inOpen('folder\\one'), inOpen('two'));
    fs.rmSync(inOpen('two'));
    fs.rmdirSync(inOpen('folder'));
    const make = new DatabaseSync(inOpen('its.db'));
    make.exec("PRAGMA journal_mode = WAL; CREATE TABLE kv (k TEXT, v TEXT); INSERT INTO kv VALUES ('a', 'b')");
    make.close();
    const look = new DatabaseSync(inOpen('its.db'));
    if (look.prepare('SELECT v FROM kv').get().v !== 'b') throw new Error('what was written is not there');
    look.close();
  });
  await can('make 2 s of film with ffmpeg.exe in Program Files', () => {
    const { took } = run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=1280x720', '-c:v', 'libx264', '-y', inOpen('film.mp4')], 60_000);
    return `${fs.statSync(inOpen('film.mp4')).size} bytes in ${took}`;
  });
  await can('listen on 127.0.0.1, where somebody signed in reaches it', async () => {
    let asked = 0;
    const server = http.createServer((_, res) => res.end('it is here', () => asked++)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    fs.writeFileSync(inOpen('port.part'), String(server.address().port));
    fs.renameSync(inOpen('port.part'), inOpen('port.txt'));
    await until('somebody has asked', () => asked > 0);
    server.closeAllConnections();
    server.close();
  });
  await can('hear within 13 s which graphics cards there are', () => {
    // (As hwdetect.ts asks it.)
    const { said, took } = run('powershell', ['-NoProfile', '-Command', "$ErrorActionPreference='Stop'; \"session|$([Diagnostics.Process]::GetCurrentProcess().SessionId)\"; Get-CimInstance Win32_VideoController | ForEach-Object { \"$($_.Name)|$($_.PNPDeviceID)|$($_.DriverVersion)\" }; \"cores|$((Get-CimInstance Win32_Processor -Property NumberOfCores -OperationTimeoutSec 3 | Measure-Object NumberOfCores -Sum).Sum)\""], 13_000);
    if (!said.startsWith('session|0')) throw new Error(said);
    return `${took}: ${said.trim().split(/\r?\n/).join('; ')}`;
  });
  await can('send a UDP broadcast', async () => {
    const [from, to] = [dgram.createSocket('udp4'), dgram.createSocket('udp4')];
    let heard = false;
    to.on('message', () => (heard = true));
    for (const s of [from, to]) {
      s.bind(0);
      await once(s, 'listening');
    }
    from.setBroadcast(true);
    await new Promise((resolve, reject) => from.send('anybody?', to.address().port, '255.255.255.255', (e) => (e ? reject(e) : resolve())));
    await sleep(1000);
    for (const s of [from, to]) s.close();
    return heard ? 'this computer hears it as well' : 'this computer does not hear it itself';
  });
  await can('reach GitHub over https', async () => `status ${(await fetch('https://github.com/', { signal: AbortSignal.timeout(20_000) })).status}`);
  await can('run at normal priority', () => {
    const before = os.getPriority();
    os.setPriority(os.constants.priority.PRIORITY_NORMAL);
    if (os.getPriority() !== os.constants.priority.PRIORITY_NORMAL) throw new Error(`it stays at ${os.getPriority()}`);
    return `${before} at its start`;
  });
  await can('start a task whose list does not name it, which must fail', () => void run('schtasks.exe', ['/Run', '/TN', unnamed]));
  await can('write into a folder that is closed to it, which must fail', () => fs.writeFileSync(path.join(shut, 'x'), 'x'));
  fs.writeFileSync(inOpen('over.txt'), '');
}
'@

function Wait-Until([scriptblock]$There, [int]$Seconds) {
  for ($i = 0; $i -lt $Seconds * 5; $i++) { if (& $There) { return $true }; Start-Sleep -Milliseconds 200 }
  return $false
}
function New-Task([string]$Task, [string]$Account, [string]$Program, [string]$Arguments, [string]$List) {
  $principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType ServiceAccount
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 4
  Register-ScheduledTask -TaskName $Task -Action (New-ScheduledTaskAction -Execute $Program -Argument $Arguments) -Principal $principal -Settings $settings -Force | Out-Null
  if ($List) {
    $service = New-Object -ComObject 'Schedule.Service'
    $service.Connect()
    $service.GetFolder('\').GetTask($Task).SetSecurityDescriptor($List, 0)
  }
}
function Remove-All {
  foreach ($task in "$name", "$name named", "$name unnamed", "$name converts") {
    if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $task
      Unregister-ScheduledTask -TaskName $task -Confirm:$false
    }
  }
  Get-Process node, ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$program\*" } | Stop-Process -Force
  foreach ($folder in $program, $data) {
    for ($i = 0; $i -lt 20 -and (Test-Path -LiteralPath $folder); $i++) {
      try { Remove-Item -LiteralPath $folder -Recurse -Force } catch { Start-Sleep -Milliseconds 500 }
    }
  }
}

try {
  Remove-All
  New-Item -ItemType Directory -Force $program, $open, $shut | Out-Null
  Copy-Item -LiteralPath $Node -Destination "$program\node.exe"
  Copy-Item -LiteralPath $Ffmpeg -Destination "$program\ffmpeg.exe"
  Set-Content -LiteralPath "$program\check.mjs" -Value $code -Encoding UTF8
  $what = @{ ffmpeg = "$program\ffmpeg.exe"; open = $open; shut = $shut; named = "$name named"; unnamed = "$name unnamed" } | ConvertTo-Json
  [IO.File]::WriteAllText("$program\check.json", $what)
  & icacls.exe $open /inheritance:r /grant '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
  & icacls.exe $shut /inheritance:r /grant '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null

  $ours = 'D:(A;;FA;;;BA)(A;;FA;;;SY)'
  New-Task "$name named" 'S-1-5-18' 'cmd.exe' "/c echo x> `"$open\named.txt`"" "$ours(A;;GRGX;;;LS)"
  New-Task "$name unnamed" 'S-1-5-18' 'cmd.exe' '/c exit 0' $ours
  New-Task $name 'S-1-5-19' "$program\node.exe" "`"$program\check.mjs`" all" ''
  New-Task "$name converts" 'S-1-5-19' "$program\node.exe" "`"$program\check.mjs`" convert" ''

  Start-ScheduledTask -TaskName $name
  if (Wait-Until { Test-Path -LiteralPath "$open\port.txt" } 120) {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 "http://127.0.0.1:$(Get-Content -LiteralPath "$open\port.txt")/" | Out-Null
  }
  $over = Wait-Until { Test-Path -LiteralPath "$open\over.txt" } 120
  $lines = @(Get-Content -LiteralPath "$open\result.txt" -ErrorAction SilentlyContinue)
  if (-not $over) { $lines += "no go on to the end (task result 0x$('{0:x}' -f (Get-ScheduledTaskInfo -TaskName $name).LastTaskResult))" }

  Start-ScheduledTask -TaskName "$name converts"
  $ended = $false
  if (Wait-Until { Test-Path -LiteralPath "$open\converting.json" } 30) {
    Start-Sleep -Seconds 1
    $ids = Get-Content -Raw -LiteralPath "$open\converting.json" | ConvertFrom-Json
    if (@(Get-Process -Id $ids -ErrorAction SilentlyContinue).Count -eq 2) {
      Stop-ScheduledTask -TaskName "$name converts"
      $ended = Wait-Until { -not (Get-Process -Id $ids -ErrorAction SilentlyContinue) } 10
    }
  }
  $lines += "$(if ($ended) { 'yes' } else { 'no' }) Stop-ScheduledTask ends Node and its FFmpeg"

  $lines
  $needed = @($lines | Select-Object -First 5)
  "The account: $(if ($over -and -not ($needed -match '^no ')) { 'LOCAL SERVICE' } else { 'SYSTEM' })"
} finally {
  Remove-All
}
