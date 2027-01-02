# Vibe updater for installs made with the Windows setup program.
#
# Setup registers this script as the on-demand "Vibe updater" scheduled task, running as SYSTEM, and lets any
# signed-in Windows user start that task (but not change it). So Admin -> Updates (Update now, or automatic updates)
# can install a new release without anyone at the server and without a Windows permission prompt, in tray app mode
# as well as background service mode.
#
#   update-vibe.ps1 -Register      create or refresh the task (setup does this; needs administrator rights)
#   update-vibe.ps1 -Unregister    remove it (the uninstaller does this)
#   update-vibe.ps1                what the task runs: install the release asked for, if it is newer
#
# What a user can influence is only WHICH version to install: <data folder>\update-request.json, { "version", "id" }.
# That folder belongs to the account that the server runs as, so this script only reads there and changes nothing: the
# server clears away its request itself. The version is used when it is a version number, else not at all, and only then
# repeated. The id, 32 digits from 0 to f, says whether the request is a new one; a server of an older version gives none,
# and then the time of the file says it. Each request counts once: before anything is done it is noted in updates\taken.json.
# One that is written while this runs is done after it. Without a new request the newest release is meant.
# This script fetches that release from the GitHub repository (HKLM\SOFTWARE\Vibe UpdateRepo, which only an
# administrator can set, else Bucifer6/MediaMax), downloads its setup program, only from that release's own download
# links, into this program folder (writable by administrators only), checks it against the release's SHA256SUMS.txt
# and runs it silently. It never installs an older or the same version. The outcome is written to updates\result.json
# in this program folder, where the server reads it.
param(
  [switch]$Register,
  [switch]$Unregister
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$TaskName = 'Vibe updater'
$AppId = '{6F1C3B52-8E4A-4C1D-9B7E-2A5D0C9E4F17}_is1'
$AppDir = $PSScriptRoot
$WorkDir = Join-Path $AppDir 'updates'
$ResultFile = Join-Path $WorkDir 'result.json'
$TakenFile = Join-Path $WorkDir 'taken.json'

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  exit 0
}

if ($Register) {
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $action = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Principal $principal -Settings $settings -Force `
    -Description 'Installs a new Vibe release when Admin > Updates asks for one (checked against the release SHA256SUMS.txt).' | Out-Null
  # Administrators and SYSTEM: full control. Authenticated users: read and run only (the tray app runs as the
  # signed-in user, and a service may run as a non-administrator account).
  $svc = New-Object -ComObject 'Schedule.Service'
  $svc.Connect()
  $svc.GetFolder('\').GetTask($TaskName).SetSecurityDescriptor('D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;AU)', 0)
  # The download folder: administrators and SYSTEM may write, everyone else may only read (the server reads result.json).
  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  exit 0
}

# ------------------------------ running as the task ------------------------------

function Write-Result([bool]$Ok, [string]$Version, [string]$Message) {
  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  [pscustomobject]@{ ok = $Ok; version = $Version; message = $Message; at = (Get-Date).ToUniversalTime().ToString('o') } |
    ConvertTo-Json -Compress | Set-Content -LiteralPath $ResultFile -Encoding UTF8
}

# A small file with a few values. $null: it isn't there, or is nothing of that kind. It is opened once, and nobody is kept from
# replacing or deleting it meanwhile.
function Read-Values([string]$File) {
  try {
    $stream = New-Object IO.FileStream $File, 'Open', 'Read', 'ReadWrite, Delete'
    try {
      $bytes = New-Object byte[] (4KB + 1)
      for ($length = 0; ($more = $stream.Read($bytes, $length, $bytes.Length - $length)) -gt 0; $length += $more) { }
    } finally { $stream.Dispose() }
    if ($length -gt 4KB) { return $null }
    return ConvertFrom-Json ([Text.Encoding]::UTF8.GetString($bytes, 0, $length))
  } catch { return $null }
}

function Test-Version($Version) { return $Version -is [string] -and $Version -match '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]{1,40})?\z' }

# Fetches a file to exactly that path, which can have [ ] in it. What goes wrong with the web is thrown as a WebException.
function Save-File([string]$Url, [string]$To, [string]$Agent) {
  $ask = [Net.WebRequest]::Create($Url)
  $ask.UserAgent = $Agent
  $ask.Timeout = 1800000
  try { $answer = $ask.GetResponse() } catch {
    $its = $_.Exception
    while ($its -isnot [Net.WebException] -and $its.InnerException) { $its = $its.InnerException }
    throw $its
  }
  try {
    $file = New-Object IO.FileStream $To, 'Create', 'Write'
    try { $answer.GetResponseStream().CopyTo($file) } finally { $file.Dispose() }
  } finally { $answer.Close() }
}

# Semantic version order, as the server's compareSemver: 1.10.0 > 1.9.3 and 1.2.0-beta.1 < 1.2.0.
function Split-Semver([string]$V) {
  $V = ($V.Trim() -replace '^[vV]', '') -replace '\+.*$', ''
  $i = $V.IndexOf('-')
  if ($i -ge 0) { $core = $V.Substring(0, $i); $pre = $V.Substring($i + 1) } else { $core = $V; $pre = '' }
  $nums = @($core.Split('.') | ForEach-Object { [long]("0" + ($_ -replace '\D', '')) })
  while ($nums.Count -lt 3) { $nums += 0 }
  @{ Core = $nums; Pre = $pre }
}

function Compare-Semver([string]$A, [string]$B) {
  $x = Split-Semver $A; $y = Split-Semver $B
  for ($i = 0; $i -lt 3; $i++) { if ($x.Core[$i] -ne $y.Core[$i]) { return [Math]::Sign($x.Core[$i] - $y.Core[$i]) } }
  $xp = @(); if ($x.Pre) { $xp = $x.Pre.Split('.') }
  $yp = @(); if ($y.Pre) { $yp = $y.Pre.Split('.') }
  if ($xp.Count -eq 0 -and $yp.Count -eq 0) { return 0 }
  if ($xp.Count -eq 0) { return 1 }
  if ($yp.Count -eq 0) { return -1 }
  for ($i = 0; $i -lt [Math]::Max($xp.Count, $yp.Count); $i++) {
    if ($i -ge $xp.Count) { return -1 }
    if ($i -ge $yp.Count) { return 1 }
    $p = $xp[$i]; $q = $yp[$i]
    $pn = $p -match '^\d+$'; $qn = $q -match '^\d+$'
    if ($pn -and $qn) { if ([long]$p -ne [long]$q) { return [Math]::Sign([long]$p - [long]$q) }; continue }
    if ($pn -ne $qn) { if ($pn) { return -1 } else { return 1 } }
    $c = [string]::CompareOrdinal($p, $q)
    if ($c -ne 0) { return [Math]::Sign($c) }
  }
  return 0
}

# Same data folder rule as the server and install-service.ps1.
function Get-DataDir {
  $envKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment'
  foreach ($n in 'VIBE_DATA', 'KINORA_DATA', 'MEDIAMAX_DATA') {
    $v = (Get-ItemProperty -Path $envKey -Name $n -ErrorAction SilentlyContinue).$n
    if ($v) { return [Environment]::ExpandEnvironmentVariables($v) }
  }
  # %ProgramData%\Vibe; a folder still named Kinora or MediaMax (not yet moved by setup) is used as it is.
  foreach ($n in 'Vibe', 'Kinora', 'MediaMax') {
    $d = Join-Path $env:ProgramData $n
    if (Test-Path $d) { return $d }
  }
  Join-Path $env:ProgramData 'Vibe'
}

function Get-Installed {
  return (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\$AppId" -Name DisplayVersion -ErrorAction SilentlyContinue).DisplayVersion
}

# What the server asks for: once, by the note that is made here. $null: no new request. An empty version: one that is no version number.
function Get-Request {
  $file = Join-Path (Get-DataDir) 'update-request.json'
  $its = Read-Values $file
  if ($null -eq $its.version -or '' -eq $its.version) { return $null }
  $version = if (Test-Version $its.version) { $its.version } else { '' }
  $id = if ($its.id -is [string] -and $its.id -cmatch '^[0-9a-f]{32}\z') { $its.id } else { "$version $([IO.File]::GetLastWriteTimeUtc($file).Ticks)".Trim() }
  if ($id -ceq (Read-Values $TakenFile).id) { return $null }
  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  [IO.File]::WriteAllText("$TakenFile.part", (ConvertTo-Json @{ id = $id } -Compress))
  Move-Item -LiteralPath "$TakenFile.part" -Destination $TakenFile -Force
  return [pscustomobject]@{ version = $version }
}

# /FROMUPDATER=1: setup leaves this task alone and does not start the tray app as SYSTEM (the server's helper starts
# it again for the signed-in user). Setup stops Vibe, upgrades it in place and, in service mode, starts it again.
# Gives its exit code.
function Start-Setup([string]$File, [string]$Log) {
  $p = Start-Process -FilePath $File -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$Log`"", '/FROMUPDATER=1' -PassThru -WindowStyle Hidden
  $p.WaitForExit()
  return $p.ExitCode
}

# Installs the release asked for ('': the newest one) if it is newer, and says so in result.json. Throws when it can't.
function Install-Release([string]$Requested) {
  $installed = Get-Installed
  if (-not $installed) { throw 'Vibe is not installed by the setup program on this computer.' }

  $repo = $null
  foreach ($k in 'HKLM:\SOFTWARE\Vibe', 'HKLM:\SOFTWARE\Kinora') {
    if (-not $repo) { $repo = (Get-ItemProperty -Path $k -Name UpdateRepo -ErrorAction SilentlyContinue).UpdateRepo }
  }
  if (-not $repo -or $repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { $repo = 'Bucifer6/MediaMax' }

  $headers = @{ 'Accept' = 'application/vnd.github+json'; 'User-Agent' = "VibeUpdater/$installed" }
  $api = "https://api.github.com/repos/$repo/releases"
  $release = $null
  if ($Requested) {
    foreach ($tag in "v$Requested", $Requested) {
      try { $release = Invoke-RestMethod -UseBasicParsing -Headers $headers -Uri "$api/tags/$tag" -TimeoutSec 60; break } catch { }
    }
    if (-not $release) { throw "Release $Requested was not found in $repo." }
  } else {
    $release = Invoke-RestMethod -UseBasicParsing -Headers $headers -Uri "$api/latest" -TimeoutSec 60
  }
  if ($release.draft) { throw 'That release is a draft.' }
  $version = ([string]$release.tag_name) -replace '^[vV]', ''
  if (-not (Test-Version $version)) { throw "Unexpected release tag $($release.tag_name)." }
  if ((Compare-Semver $version $installed) -le 0) {
    Write-Result $true $installed "Vibe $installed is already up to date (newest asked for: $version)."
    return
  }

  $setupName = "vibe-$version-windows-x64-setup.exe"
  $setupAsset = $release.assets | Where-Object { $_.name -eq $setupName } | Select-Object -First 1
  $sumsAsset = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
  if (-not $setupAsset -or -not $sumsAsset) { throw "Release $version has no $setupName or SHA256SUMS.txt." }
  # Only this repository's download link for this very release and file (GitHub then redirects to its own storage
  # host): never another repository's, another release's or another site's. Owner and repository names are not
  # case-sensitive on GitHub, so neither is this check.
  $prefix = "https://github.com/$repo/releases/download/$([string]$release.tag_name)/"
  foreach ($a in $setupAsset, $sumsAsset) {
    $url = [string]$a.browser_download_url
    if (-not $url.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or $url.Substring($prefix.Length) -cne $a.name) {
      throw "Refusing to download $($a.name) from $url."
    }
  }

  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  Get-ChildItem -LiteralPath $WorkDir -Filter '*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  $sums = (Invoke-WebRequest -UseBasicParsing -Headers @{ 'User-Agent' = $headers['User-Agent'] } -Uri $sumsAsset.browser_download_url -TimeoutSec 120).Content
  if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
  $expected = $null
  foreach ($line in ($sums -split "`r?`n")) {
    if ($line -match '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -eq $setupName) { $expected = $Matches[1].ToLowerInvariant(); break }
  }
  if (-not $expected) { throw "SHA256SUMS.txt has no checksum for $setupName." }

  $setup = Join-Path $WorkDir $setupName
  Save-File $setupAsset.browser_download_url $setup $headers['User-Agent']
  $got = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($got -ne $expected) {
    Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue
    throw 'Checksum mismatch: the downloaded setup program does not match SHA256SUMS.txt. Nothing was installed.'
  }

  $log = Join-Path $WorkDir 'setup.log'
  $code = Start-Setup $setup $log
  Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue
  if ($code -ne 0) { throw "The setup program for $version stopped with exit code $code. See $log." }
  Write-Result $true $version "Installed Vibe $version."
}

# What is asked for, or the newest release. A request that comes meanwhile is done after it: Windows doesn't start the task
# once more while it runs. $ExitCode is that of the last one.
function Invoke-Updates {
  $asked = Get-Request
  do {
    $script:ExitCode = 0
    try {
      if ($asked -and -not $asked.version) { throw 'What was asked for is not a version number.' }
      Install-Release $asked.version
    } catch {
      $script:ExitCode = 1
      $said = $_.Exception.Message
      try { Write-Result $false $asked.version $said } catch { }
    }
    $asked = Get-Request
  } while ($asked)
}

$ExitCode = 0
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Invoke-Updates
} catch {
  $ExitCode = 1
  $said = $_.Exception.Message
  try { Write-Result $false '' $said } catch { }
}
exit $ExitCode
