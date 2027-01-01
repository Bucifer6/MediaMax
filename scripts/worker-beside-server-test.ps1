<#
  Tries Vibe Worker and a Vibe server on one PC, on a real Windows: each is installed, updated by SYSTEM and uninstalled while the
  other one runs, in both modes of both, and nothing of the other one may be different afterwards: its tasks, what runs of it, its
  registry, its files and who may do what with them, the variables of the computer, its firewall rules, and who it is. Then, while the
  server is stopped and its places are set for the whole computer, Vibe Worker is started in ways that would start a server.
  For GitHub's Windows machine (.github/workflows/worker-app.yml), or one that nobody needs: it installs and removes both, and has
  the ports 8484 and 18486 for itself. As administrator, in Windows PowerShell 5.1, in a signed-in session. When something is wrong
  it leaves all as it is.

    scripts\worker-beside-server-test.ps1 -VibeSetup release\vibe-9.9.9-windows-x64-setup.exe -WorkerSetup release\vibe-worker-9.9.9-windows-x64-setup.exe

  "Vibe" is the server that is installed here. Vibe Worker doesn't belong to that one but to another (lib\worker-trial.ps1, which says
  what that needs), and has to stay with it.
#>
param(
  [Parameter(Mandatory = $true)][string]$VibeSetup,
  [Parameter(Mandatory = $true)][string]$WorkerSetup
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\worker-trial.ps1')
$VibeSetup = (Resolve-Path -LiteralPath $VibeSetup).ProviderPath
$WorkerSetup = (Resolve-Path -LiteralPath $WorkerSetup).ProviderPath
$vibeApp = Join-Path $env:ProgramFiles 'Vibe'
$vibeData = Join-Path $env:ProgramData 'Vibe'
$vibeKey = 'HKLM:\SOFTWARE\Vibe'
$vibeUninstallKey = "$uninstallKeys\{6F1C3B52-8E4A-4C1D-9B7E-2A5D0C9E4F17}_is1"
$variablesKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment'
$firewallKey = 'HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules'
# In the background it has another port than usual, which setup then sets as a variable of the computer.
$ports = @{ tray = 8484; service = 18486 }
# How each of the two is installed just now, and the server to which Vibe Worker belongs, once it runs.
$vibeMode = ''; $workerMode = ''; $itsServer = $null

# ------------------------------ what there is of each ------------------------------

function Get-KeyText([string]$Key) {
  if (-not (Test-Path -LiteralPath $Key)) { return "${Key}: there is none" }
  $its = Get-Item -LiteralPath $Key
  return (@($Key) + @($its.GetValueNames() | Sort-Object | ForEach-Object { "$_ = $($its.GetValue($_, $null, 'DoNotExpandEnvironmentNames'))" })) -join "`n"
}
# How it starts at sign-in, for everybody and for who is signed in here.
function Get-SignInText([string]$Name) {
  return @('HKLM', 'HKCU' | ForEach-Object { "$_ sign-in = $((Get-ItemProperty -LiteralPath "${_}:\$signIn" -ErrorAction SilentlyContinue).$Name)" }) -join "`n"
}
function Get-TaskText([string]$Name) {
  $tasks = New-Object -ComObject 'Schedule.Service'
  $tasks.Connect()
  $folder = $tasks.GetFolder('\')
  $task = try { $folder.GetTask($Name) } catch {
    # (0x80070002: there is no such task. Whatever else Windows says doesn't mean that.)
    if ($_.Exception.GetBaseException().HResult -ne -2147024894) { throw }
    return "${Name}: there is none"
  }
  return "${Name}: state $($task.State)`n$($task.GetSecurityDescriptor(7))`n$($task.Xml)"
}
function Get-Hash([string]$File) {
  $sha = New-Object Security.Cryptography.SHA256CryptoServiceProvider
  $stream = [IO.File]::Open($File, 'Open', 'Read', 'ReadWrite, Delete')
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)) } finally { $stream.Dispose() }
}
# All that is in a folder and what is in its files. -Rights: and who may do what with each, and with the folder.
function Get-FolderText([string]$Dir, [switch]$Rights) {
  return @(@(Get-Item -LiteralPath $Dir -Force) + @(Get-ChildItem -LiteralPath $Dir -Recurse -Force) | ForEach-Object {
    "$($_.FullName) $(if (-not $_.PSIsContainer) { Get-Hash $_.FullName }) $(if ($Rights) { (Get-Acl -LiteralPath $_.FullName).Sddl })"
  }) -join "`n"
}
function Get-RightsText([string[]]$Paths) { return @($Paths | ForEach-Object { "$_ $((Get-Acl -LiteralPath $_).Sddl)" }) -join "`n" }
function Get-ProcessText($Processes) { return @($Processes | Where-Object { $_ } | ForEach-Object { "$($_.ProcessName) $($_.Id)" } | Sort-Object) -join ', ' }

# Every rule that has to do with one of the two, as Windows keeps it: its number and what it says.
function Get-Rules {
  $its = Get-Item -LiteralPath $firewallKey
  return @($its.GetValueNames() | ForEach-Object { [pscustomobject]@{ Id = $_; Says = [string]$its.GetValue($_) } } | Where-Object { $_.Says -like '*vibe*' } | Sort-Object Says)
}
function Get-RuleNames { return @(Get-Rules | ForEach-Object { [regex]::Match($_.Says, '\|Name=([^|]*)').Groups[1].Value } | Sort-Object) -join ', ' }

# Everything of the one that the other could disturb.
function Get-VibeFacts {
  $info = Invoke-RestMethod "http://127.0.0.1:$($ports[$vibeMode])/api/v1/system/info" -TimeoutSec 10
  return [ordered]@{
    'what runs' = Get-ProcessText (Get-Process -Name 'vibe', 'VibeTray' -ErrorAction SilentlyContinue)
    'its tasks' = (Get-TaskText 'Vibe'), (Get-TaskText 'Vibe updater') -join "`n"
    'its registry' = (Get-KeyText $vibeKey), (Get-KeyText $vibeUninstallKey), (Get-SignInText 'Vibe') -join "`n"
    'its program folder' = Get-FolderText $vibeApp -Rights
    'the rights to its data' = Get-RightsText $vibeData, "$vibeData\vibe.db"
    "the computer's variables" = Get-KeyText $variablesKey
    'the firewall rules' = @(Get-Rules | ForEach-Object { "$($_.Id) $($_.Says)" }) -join "`n"
    'who it is' = "$($info.id) $($info.version)"
  }
}
function Get-WorkerFacts {
  return [ordered]@{
    'what runs' = Get-ProcessText (@(Get-Worker) + @(Get-Icon | ForEach-Object { Get-Process -Id $_.ProcessId }))
    'its tasks' = (Get-TaskText 'Vibe Worker'), (Get-TaskText $updaterTask) -join "`n"
    'its registry' = (Get-KeyText $registryKey), (Get-KeyText $uninstallKey), (Get-SignInText 'Vibe Worker') -join "`n"
    'its program folder' = Get-FolderText $inProgramFiles -Rights
    'the rights to its folders' = Get-RightsText $settingsDir, "$settingsDir\worker.db", $pageDir, "$pageDir\page.json", $keyDir, "$keyDir\page.key", $logsDir
    'its page' = "$(Get-Content -Raw -LiteralPath "$pageDir\page.json") $(Get-Hash "$keyDir\page.key")"
    'who it is, and its server' = Get-Who
    'what its server has seen of it' = (Get-ServerLines) -join "`n"
  }
}
# What a look at each has to find in the mode it is in, line by line. What isn't found is the same before and after, too: without this,
# "nothing is different" would also be said of a task or a key that has another name by now.
function Get-VibeSigns {
  $tray = $vibeMode -eq 'tray'
  return @(
    $(if ($tray) { 'Vibe: there is none' } else { 'Vibe: state *' }), 'Vibe updater: state *', $vibeKey, $vibeUninstallKey,
    'HKLM sign-in = ', $(if ($tray) { 'HKCU sign-in = *\VibeTray.exe*' } else { 'HKCU sign-in = ' })
  )
}
# (In the background its icon starts for whoever signs in.)
function Get-WorkerSigns {
  $tray = $workerMode -eq 'tray'
  $icon = '*\VibeWorkerTray.exe*'
  return @(
    $(if ($tray) { 'Vibe Worker: there is none' } else { 'Vibe Worker: state *' }), "${updaterTask}: state *", $registryKey, $uninstallKey,
    "HKLM sign-in = $(if (-not $tray) { $icon })", "HKCU sign-in = $(if ($tray) { $icon })"
  )
}
function Expect-Signs($Facts, [string[]]$Signs) {
  $seen = "$($Facts['its tasks'])`n$($Facts['its registry'])" -split "`r?`n"
  $missing = @($Signs | Where-Object { -not ($seen -like $_) })
  if ($missing) { throw "of the other one this is not to be seen: $($missing -join '; ')`n--- what is`n$($seen -join "`n")" }
  Write-Host "  ok: of the other one is to be seen what has to be: $($Signs -join '; ')"
}
function Get-Changed($Before, $After) { return @($Before.Keys | Where-Object { $Before[$_] -cne $After[$_] }) }

# Does something with the one, and looks at the other before and after.
function Beside([string]$What, [scriptblock]$Do) {
  $facts, $signs = if ($What -like 'Vibe Worker *') { ${function:Get-VibeFacts}, (Get-VibeSigns) } else { ${function:Get-WorkerFacts}, (Get-WorkerSigns) }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  Write-Host "`n--- $What (Vibe: $(if ($vibeMode) { $vibeMode } else { 'none' }), Vibe Worker: $(if ($workerMode) { $workerMode } else { 'none' }))"
  $before = & $facts
  Expect-Signs $before $signs
  & $Do
  $after = & $facts
  foreach ($name in Get-Changed $before $after) {
    $lines = Compare-Object ($before[$name] -split "`n") ($after[$name] -split "`n") | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }
    throw "${What}: of the other one $name is different:`n$($lines -join "`n")"
  }
  Write-Host "  ok: nothing of the other one is different: $($before.Keys -join ', ') ($([int]$clock.Elapsed.TotalSeconds) s)"
}

# ------------------------------ setup, of both ------------------------------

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
# By what Windows itself would start. (It runs from a copy of itself, which goes on for a moment.)
function Invoke-Uninstaller([string]$Key, [string]$App) {
  $file = [regex]::Match((Get-ItemProperty -LiteralPath $Key).UninstallString, '^"([^"]+)"').Groups[1].Value
  if ((Split-Path -Parent $file) -ne $App) { throw "the uninstaller should be in $App, and is $file" }
  Invoke-Setup $file
  Wait-Until { -not (Test-Path -LiteralPath $App) -and -not (Test-Path -LiteralPath $Key) -and -not (Get-Process | Where-Object { $_.ProcessName -match '^(_?unins|_iu)' }) } "$App is gone"
}

# The server answers, with its icon when it is a tray app.
function Wait-Vibe {
  Wait-Until { try { Invoke-RestMethod "http://127.0.0.1:$($ports[$vibeMode])/api/v1/system/info" -TimeoutSec 5 | Out-Null; $true } catch { $false } } 'the server answers'
  $runs = if ($vibeMode -eq 'tray') { '^vibe \d+, VibeTray \d+$' } else { '^vibe \d+$' }
  Wait-Until { (Get-ProcessText (Get-Process -Name 'vibe', 'VibeTray' -ErrorAction SilentlyContinue)) -match $runs } "what runs of the server is as it should be ($runs)" 20
  $names = "Vibe (DLNA discovery), Vibe (HTTP $($ports[$vibeMode])), Vibe (worker discovery)"
  Wait-Until { (Get-RuleNames) -eq $names } "the firewall has the rules $names" 20
  Write-Host "  ok: the server runs ($vibeMode), and the firewall has its rules: $names"
}
function Install-Vibe([string]$Mode) {
  Invoke-Setup $VibeSetup $(if ($Mode -eq 'tray') { '/TASKS="tray,tray\autostart"' } else { '/TASKS="service"', "/PORT=$($ports.service)" })
  $script:vibeMode = $Mode
  Wait-Vibe
  $set = [regex]::Match((Get-VibeFacts)["the computer's variables"], '(?m)^VIBE_PORT = .*$').Value
  Expect-Same $set $(if ($Mode -eq 'service') { "VIBE_PORT = $($ports.service)" }) "its port is a variable of the computer when it isn't the usual one ($set)"
}
# As the task that updates it does, with all its rules made anew.
function Update-Vibe {
  $before = Get-VibeFacts
  $rules = @(Get-Rules)
  Invoke-Setup $VibeSetup '/FROMUPDATER=1' -AsSystem
  # (Run by SYSTEM, setup leaves starting the tray app to what has called it.)
  if ($vibeMode -eq 'tray') { Start-Process -FilePath "$vibeApp\VibeTray.exe" }
  Wait-Vibe
  $after = Get-VibeFacts
  $changed = Get-Changed $before $after
  Expect ($changed -contains 'what runs' -and $changed -contains 'the firewall rules') "updated by SYSTEM, its programs and its rules are other ones, and that is seen ($($changed -join ', '))"
  Expect-Same (@(Get-Rules | ForEach-Object { $_.Says }) -join "`n") (@($rules | ForEach-Object { $_.Says }) -join "`n") 'its firewall rules say what they said before'
  Expect-Same $after['who it is'] $before['who it is'] 'it is the same server'
}
function Uninstall-Vibe {
  Invoke-Uninstaller $vibeUninstallKey $vibeApp
  $script:vibeMode = ''
  Expect-Same "$(Get-ProcessText (Get-Process -Name 'vibe', 'VibeTray' -ErrorAction SilentlyContinue))$(Get-RuleNames)" '' 'nothing of the server runs, and its firewall rules are gone'
}

# What is done with Vibe Worker makes it go and come back, for its server too.
function Invoke-WorkerSetup([string]$Mode, [string[]]$More, [switch]$AsSystem) {
  $lines = @(Get-ServerLines).Count
  Invoke-Setup $WorkerSetup $More -AsSystem:$AsSystem
  $script:workerMode = $Mode
  # (The icon too, which has the worker as a tray app.)
  if ($AsSystem) { Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe" }
  Wait-Up $Mode
  Wait-Until { @(Get-Icon).Count -eq 1 } 'there is one icon' 20
  if ($itsServer) { Wait-Back $lines }
}
# Its server has it again, where its list had so many lines before.
function Wait-Back([int]$Lines) {
  Wait-Until { @(Get-ServerLines).Count -gt $Lines } 'its server hears of it'
  Wait-Server 'here'
}
function Install-Worker([string]$Mode) { Invoke-WorkerSetup $Mode $(if ($Mode -eq 'tray') { '/TASKS="tray,tray\autostart"' } else { '/TASKS="background"' }) }
function Update-Worker {
  $before = Get-WorkerFacts
  Invoke-WorkerSetup $workerMode '/FROMUPDATER=1' -AsSystem
  $after = Get-WorkerFacts
  $changed = Get-Changed $before $after
  Expect ($changed -contains 'what runs') "updated by SYSTEM, its programs are other ones, and that is seen ($($changed -join ', '))"
  Expect-Same $after['who it is, and its server'] $before['who it is, and its server'] 'it is the same computer, of the same server'
}
function Uninstall-Worker {
  Invoke-Uninstaller $uninstallKey $inProgramFiles
  $script:workerMode = ''
  Expect (-not (Get-Process -Name 'vibe-worker', 'VibeWorkerTray' -ErrorAction SilentlyContinue)) 'nothing of Vibe Worker runs'
}

# ------------------------------ Vibe Worker where a server belongs ------------------------------

function Get-Listeners {
  return @(Get-NetTCPConnection -State Listen -LocalPort 8484 -ErrorAction SilentlyContinue) + @(Get-NetUDPEndpoint -LocalPort 8484 -ErrorAction SilentlyContinue)
}

# Both are installed as tray apps, and both are stopped. Whoever has set where the server's data is has done so for every program.
function Test-OnlyAWorker {
  Write-Host "`n--- Vibe Worker where a server belongs"
  $id = (Get-VibeFacts)['who it is']
  Start-Process -FilePath "$vibeApp\VibeTray.exe" -ArgumentList '--quit'
  Stop-Icon
  Wait-Until { -not (Get-Process -Name 'vibe', 'VibeTray', 'vibe-worker', 'VibeWorkerTray' -ErrorAction SilentlyContinue) } 'both are stopped'
  $variables = @{ VIBE_DATA = $vibeData; VIBE_PORT = '8484'; VIBE_DB = "$vibeData\vibe.db" }
  try {
    foreach ($name in $variables.Keys) {
      [Environment]::SetEnvironmentVariable($name, $variables[$name], 'Machine')
      # (What is started from here has the variables of this session.)
      Set-Item -LiteralPath "Env:\$name" -Value $variables[$name]
    }
    $before = Get-FolderText $vibeData
    Expect ($before -match 'vibe\.db [0-9A-F-]{95}') "the server's database is there"
    foreach ($arguments in '', 'serve', '--vibe-child=beat-this', "worker --server http://127.0.0.1:1 --key vw_x --data `"$vibeData`"") {
      $more = if ($arguments) { @{ ArgumentList = $arguments } } else { @{} }
      $lines = @(Get-ServerLines).Count
      # Like a double click: this asks Windows' shell to open it.
      $p = Start-Process -FilePath "$inProgramFiles\vibe-worker.exe" @more -PassThru
      Wait-Up 'background'
      Expect-Same "$(@(Get-Worker).Id)" "$($p.Id)" "started with $(if ($arguments) { $arguments } else { 'nothing, as by a double click,' }) it is a worker"
      # With that it is through with starting, and still belongs to its own server.
      Wait-Back $lines
      Expect (-not (Get-Listeners)) 'nobody listens at 8484'
      Expect-Same (Get-FolderText $vibeData) $before "and the server's data is as it was"
      Stop-Process -Id $p.Id -Force
      Wait-Until { -not (Get-Process -Name 'vibe-worker', 'VibeWorkerTray' -ErrorAction SilentlyContinue) } 'it is stopped' 30
      Expect-Same (Get-FolderText $vibeData) $before 'also at its end'
    }
    # The same with the server's own program: that one is a server, there and with these data. So both would have been seen.
    $p = Start-Process -FilePath "$vibeApp\vibe.exe" -PassThru
    Wait-Until { try { Invoke-RestMethod 'http://127.0.0.1:8484/api/v1/system/info' -TimeoutSec 5 | Out-Null; $true } catch { $false } } "the server's own program answers at 8484"
    Expect ((Get-Listeners) -and (Get-FolderText $vibeData) -ne $before) "the server's own program does listen there, and does change its data"
    Stop-Process -Id $p.Id -Force
    $p.WaitForExit(20000) | Out-Null
  } finally {
    foreach ($name in $variables.Keys) {
      [Environment]::SetEnvironmentVariable($name, $null, 'Machine')
      Remove-Item -LiteralPath "Env:\$name" -ErrorAction SilentlyContinue
    }
  }
  Start-Process -FilePath "$vibeApp\VibeTray.exe"
  Wait-Vibe
  Expect-Same (Get-VibeFacts)['who it is'] $id 'and the server is still the same'
  Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe"
  Wait-Up 'tray'
  Wait-Server 'here'
}

# ------------------------------ all of it ------------------------------

New-Item -ItemType Directory -Force $work | Out-Null
icacls.exe $work /grant '*S-1-1-0:(OI)(CI)M' | Out-Null
Remove-Item -LiteralPath "$work\server.txt" -ErrorAction SilentlyContinue
try {
  Write-Host '--- Vibe Worker is installed first, and gets a server'
  Expect (-not (Test-Path -LiteralPath $vibeData) -and -not (Test-Path -LiteralPath $vibeUninstallKey)) 'there has never been a server on this PC'
  Install-Worker 'background'
  Stop-ScheduledTask -TaskName 'Vibe Worker'
  Wait-Until { -not (Get-Worker) } 'the worker is stopped'
  # It may join a server on this same PC.
  [IO.File]::WriteAllText("$settingsDir\test.json", '{ "thisComputer": true }')
  Remove-Item -LiteralPath "$pageDir\page.json"
  Start-ScheduledTask -TaskName 'Vibe Worker'
  Test-Page
  $itsServer = Start-Server
  Wait-Server 'here'

  # Each round begins and ends with Vibe Worker alone. In between each of the two is installed, updated and uninstalled beside the other.
  foreach ($mode in 'background', 'tray') {
    if ($mode -eq 'tray') { Install-Worker 'tray' }
    foreach ($its in 'tray', 'service') {
      Beside 'Vibe is installed' { Install-Vibe $its }
      Beside 'Vibe is updated' { Update-Vibe }
      Beside 'Vibe Worker is updated' { Update-Worker }
      Beside 'Vibe Worker is uninstalled' { Uninstall-Worker }
      Beside 'Vibe Worker is installed' { Install-Worker $mode }
      if ("$its $mode" -eq 'tray tray') { Test-OnlyAWorker }
      Beside 'Vibe is uninstalled' { Uninstall-Vibe }
    }
  }
  Uninstall-Worker
  Write-Host "`nAll as it should be."
} catch {
  Write-Host "`n$($_.Exception.Message)`n$($_.ScriptStackTrace)"
  Write-Host "--- what runs`n$(Get-Process -Name 'vibe', 'VibeTray', 'vibe-worker', 'VibeWorkerTray', '*setup*' -ErrorAction SilentlyContinue | Format-Table Id, Path -AutoSize | Out-String)"
  Write-Host "--- setup's log`n$(Get-LogText "$work\setup.log")"
  Write-Host "--- the worker's log`n$(Get-LogText)"
  Write-Host "--- what its server says`n$((Get-ServerLines) -join "`n")"
  Write-Host "--- the server's log`n$((Get-LogText "$vibeData\logs\vibe.log") -split "`n" | Select-Object -Last 60 | Out-String)"
  exit 1
} finally {
  if ($itsServer) { Stop-Process -Id $itsServer.Id -Force -ErrorAction SilentlyContinue }
}
exit 0
