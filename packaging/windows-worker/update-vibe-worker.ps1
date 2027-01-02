<#
  Brings Vibe Worker to a newer version, with nobody at the PC. This is what the task "Vibe Worker updater" runs, as SYSTEM;
  vibe-worker-setup.ps1 makes that task. The worker's account may start it, everybody else may only see how it is. In Windows
  PowerShell 5.1; shared.ps1 lies beside it.

  The worker leaves a request, %ProgramData%\Vibe Worker\update-request.json: { "version": "1.0.71", "step": "fetch", "id": "..." }.
  That folder belongs to the account of the worker. So this only reads there, and changes nothing: the worker clears away its request
  by itself. Three things are taken from it, when they are what they should be: a version number, one of two words, and an id of
  32 digits from 0 to f, which only says whether this is a new request. Nothing else of it is used or repeated. The words:

    fetch     downloads vibe-worker-<version>-windows-x64-setup.exe and SHA256SUMS.txt of that release into {app}\updates, and
              compares the two. Films go on meanwhile.
    install   compares once more and runs that setup program, which ends what runs from here and starts it again.

  A request counts once: before anything is done its id is noted in {app}\updates\taken.json. And it counts only for a version that
  is newer than the installed one; without such a request this does nothing. One that is written while this runs is done after it, for
  Windows runs the task once more then.
  There are two exceptions. When the PC went off while setup ran, or setup broke off while it copied and wasn't through after that,
  {app}\updates\installing.json and the setup program are still there. The task also starts with Windows, and then that installation
  is compared again and run to its end. And when the PC went off while setup had the worker ended for anything else, as to switch
  how it runs, the worker's task is switched on again.

  Where a release comes from is fixed here. Only an administrator can set another place: UpdateBase in HKLM\SOFTWARE\Vibe Worker.

  What came of it stands in {app}\updates\result.json, which everybody may read (server/src/worker/update.ts does):
    { "ok", "version", "step", "reason", "message", "at", "installed" }
  reason: null when it worked; "gone": there is no such release, or no Vibe Worker in it; "offline": it couldn't be fetched, for
  whatever reason; "checksum": the file is not the one that the release says; "setup": the setup program failed or didn't start.
  Its own log is beside that, setup.log. installed: the version that Windows lists after that. When the copying broke off that is
  still the one from before, also when the new vibe-worker.exe runs already.
#>
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$AppDir = $PSScriptRoot
$UpdatesDir = Join-Path $AppDir 'updates'
$ResultFile = Join-Path $UpdatesDir 'result.json'
$FetchedFile = Join-Path $UpdatesDir 'fetched.json'
$InstallingFile = Join-Path $UpdatesDir 'installing.json'
# The id of the request that was taken last.
$TakenFile = Join-Path $UpdatesDir 'taken.json'
# As Windows has it, not as a variable says.
$RequestFile = Join-Path (Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'Vibe Worker') 'update-request.json'
$RegistryKey = 'HKLM:\SOFTWARE\Vibe Worker'
# Where Windows has it as an installed program (AppId in vibe-worker.iss).
$InstalledKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{97A58AA9-E590-41D4-A59E-E4702BF29EA4}_is1'
# How often setup is run when it breaks off while it copies.
$MostRuns = 3
$Releases = 'https://github.com/Bucifer6/MediaMax/releases/download'
# Why it fails, if it does now.
$Reason = $null

. (Join-Path $PSScriptRoot 'shared.ps1')

function Get-Value([string]$Key, [string]$Name) {
  if (-not (Test-Path -LiteralPath $Key)) { return '' }
  return [string](Get-Item -LiteralPath $Key).GetValue($Name, '')
}

function Get-Installed { return Get-Value $InstalledKey 'DisplayVersion' }
function Test-Newer($Version) {
  if (-not (Test-Version $Version)) { return $false }
  $installed = Get-Installed
  # (Numbers that no version has can't be compared.)
  try { return $installed -and (Compare-Semver $Version $installed) -gt 0 } catch { return $false }
}

function Get-SetupName([string]$Version) { return "vibe-worker-$Version-windows-x64-setup.exe" }

# Whoever reads it finds it whole or not at all.
function Write-Values([string]$File, $Values) {
  [IO.File]::WriteAllText("$File.part", (ConvertTo-Json $Values -Compress))
  Move-Item -LiteralPath "$File.part" -Destination $File -Force
}
function Write-Result([string]$Version, [string]$Step, $Reason, [string]$Message) {
  Write-Values $ResultFile ([ordered]@{
    ok = $null -eq $Reason; version = $Version; step = $Step; reason = $Reason
    message = $Message.Substring(0, [Math]::Min($Message.Length, 1000)); at = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture)
    installed = Get-Installed
  })
}

# All that was fetched. The last result, setup's log and the note of the last request stay.
function Clear-Fetched {
  Get-ChildItem -LiteralPath $UpdatesDir -Force | Where-Object { $_.Name -notin 'result.json', 'setup.log', 'taken.json' } | Remove-Item -Force -ErrorAction SilentlyContinue
}

function Get-File([string]$Url, [string]$To) {
  try { Save-File $Url $To 'VibeWorkerUpdater' } catch {
    $answer = $_.Exception.Response
    if ($answer -and [int]$answer.StatusCode -eq 404) { $script:Reason = 'gone' }
    throw
  }
}
# What a release says that this file of it has to be. $null: the file isn't in that release.
function Find-Sum([string]$Sums, [string]$Name) {
  foreach ($line in [IO.File]::ReadAllLines($Sums)) {
    if ($line -match '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -ceq $Name) { return $Matches[1].ToLowerInvariant() }
  }
  return $null
}
function Get-Sum([string]$File) { return (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant() }

# Whether the setup program that such a file is about is there, as it was fetched.
function Test-Fetched($Its) {
  $file = Join-Path $UpdatesDir (Get-SetupName $Its.version)
  return (Test-Path -LiteralPath $file) -and (Get-Sum $file) -eq $Its.sha256
}

function Invoke-Fetch([string]$Version) {
  $name = Get-SetupName $Version
  # What setup has broken off with isn't fetched twice. (Nor installed now: for that the worker says goodbye first.)
  $half = Read-Values $InstallingFile
  if ($half.version -ceq $Version -and (Test-Fetched $half)) { return Write-Result $Version 'fetch' $null "$name is still there, and is what was fetched." }
  $sums = Join-Path $UpdatesDir 'SHA256SUMS.txt'
  $part = Join-Path $UpdatesDir "$name.part"
  $script:Reason = 'offline'
  New-Item -ItemType Directory -Path $UpdatesDir -Force | Out-Null
  try {
    Clear-Fetched
    $base = Get-Value $RegistryKey 'UpdateBase'
    if (-not $base) { $base = $Releases }
    $from = "$($base.TrimEnd('/'))/v$Version"
    Get-File "$from/SHA256SUMS.txt" $sums
    $sum = Find-Sum $sums $name
    Remove-Item -LiteralPath $sums
    if (-not $sum) {
      $script:Reason = 'gone'
      throw "There is no $name in that release."
    }
    Get-File "$from/$name" $part
    if ((Get-Sum $part) -ne $sum) {
      $script:Reason = 'checksum'
      throw "What was fetched is another file than SHA256SUMS.txt says. It is deleted."
    }
    Move-Item -LiteralPath $part -Destination (Join-Path $UpdatesDir $name)
    Write-Values $FetchedFile ([ordered]@{ version = $Version; sha256 = $sum })
    Write-Result $Version 'fetch' $null "$name is fetched, and is what SHA256SUMS.txt says."
  } catch {
    $why = $_.Exception.Message
    # (First: on a full drive there is no room for what is to be said.)
    Clear-Fetched
    Write-Result $Version 'fetch' $Reason $why
  }
}

# Runs the setup program of the new version over the installed one, and gives its exit code. It takes its settings from the
# registry, keeps the task that this runs in, and starts no icon as SYSTEM: that comes back by itself (VibeWorkerTray.cs, Updater).
function Start-Setup([string]$File) {
  $p = Start-Process -FilePath $File -PassThru -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/FROMUPDATER=1', "/DIR=`"$AppDir`"", "/LOG=`"$(Join-Path $UpdatesDir 'setup.log')`""
  # (Without having asked for it now there is no exit code later.)
  $null = $p.Handle
  $p.WaitForExit()
  return $p.ExitCode
}

# Until setup has ended its program and installing.json stay where they are: by them an installation is found again that ended
# with the PC. Setup ends with 7 when it has changed nothing, and with 9 when all files are there. With any other code but 0 it broke
# off while it copied, and files of two versions can lie side by side. Most often one of them was in use: by an icon that has just
# started, for somebody signs in, or by a virus scanner. So it is run again, which ends such an icon anew. Once it has broken off, a
# 7 says nothing of the files that are there already: all stays until Windows lists the new version. -Again: this was begun
# earlier, and nobody knows how far it came.
function Complete-Install([switch]$Again) {
  $its = Read-Values $InstallingFile
  if (-not (Test-Newer $its.version)) {
    # (The PC went off when setup was through, and before that was said.)
    if ($its.version -and $its.version -ceq (Get-Installed)) { Write-Result $its.version 'install' $null "Vibe Worker $($its.version) is installed." }
    return Clear-Fetched
  }
  $name = Get-SetupName $its.version
  $file = Join-Path $UpdatesDir $name
  $script:Reason = 'checksum'
  $half = $false
  try {
    if (-not (Test-Fetched $its)) { throw "$name is not there any more as it was fetched." }
    $script:Reason = 'setup'
    $half = [bool]$Again
    for ($runs = 1; ; $runs++) {
      $code = Start-Setup $file
      $broke = $code -notin 0, 7, 9
      $half = $broke -or ($half -and $code -eq 7)
      if (-not $broke -or $runs -ge $MostRuns) { break }
      Start-Sleep -Seconds 2
    }
    if ($code -ne 0) { throw "$name ended with $code (runs: $runs). What it did is in setup.log." }
    $script:Reason = $null
    $said = "Vibe Worker $($its.version) is installed (runs of setup: $runs)."
  } catch { $said = $_.Exception.Message }
  if (-not $half) { Clear-Fetched }
  try { Write-Result $its.version 'install' $Reason $said } catch {
    if (-not $half) { throw }
    # (On a full drive there is no room for that beside the setup program. It is fetched again, then.)
    Remove-Item -LiteralPath $file -Force
    Write-Result $its.version 'install' $Reason $said
  }
}
function Invoke-Install([string]$Version) {
  if ((Read-Values $FetchedFile).version -cne $Version) { return Write-Result $Version 'install' 'checksum' "$(Get-SetupName $Version) has not been fetched." }
  Move-Item -LiteralPath $FetchedFile -Destination $InstallingFile -Force
  Complete-Install
}

# What the worker asks for: once, by the note that is made here. $null: nothing that is to be done.
function Get-Request {
  $its = Read-Values $RequestFile
  if ($its.id -isnot [string] -or $its.id -cnotmatch '^[0-9a-f]{32}\z' -or $its.id -ceq (Read-Values $TakenFile).id) { return $null }
  if ($its.step -isnot [string] -or $its.step -cnotin 'fetch', 'install' -or -not (Test-Newer $its.version)) { return $null }
  New-Item -ItemType Directory -Path $UpdatesDir -Force | Out-Null
  Write-Values $TakenFile @{ id = $its.id }
  return $its
}

# Setup had the worker ended when Windows was ended: 'Stopped' is still there, and what setup notes beside it until Windows starts again
# is not. (The worker's account may start this at any time, so also while setup is at it.) Not where there is no program yet, for
# setup begins with an empty file.
function Test-CutOff {
  if (-not (Get-Value $RegistryKey 'Stopped') -or (Test-Path -LiteralPath "$RegistryKey\At work")) { return $false }
  $program = Get-Item -LiteralPath (Join-Path $AppDir 'vibe-worker.exe') -Force -ErrorAction SilentlyContinue
  return $program -and $program.Length -gt 0
}
function Resume-Worker { & (Join-Path $AppDir 'vibe-worker-setup.ps1') -Resume }

# What is half done is gone on with when nothing is asked for, as at a start of Windows, or just that.
function Update-Worker {
  if (-not (Test-Path -LiteralPath $InstallingFile) -and (Test-CutOff)) { Resume-Worker }
  $asked = Get-Request
  if ($asked.step -ceq 'fetch') { return Invoke-Fetch $asked.version }
  if ($asked -and (Read-Values $InstallingFile).version -cne $asked.version) { return Invoke-Install $asked.version }
  if (Test-Path -LiteralPath $InstallingFile) { Complete-Install -Again }
}

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Update-Worker
  exit 0
} catch {
  Write-Host $_.Exception.Message
  exit 1
}
