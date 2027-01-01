<#
  Tries Vibe Worker's setup on a real Windows: the setup program, without its pages, and the script that it runs. Who may open
  which of its folders, as which account it runs, what is refused, what an update and the uninstaller leave, what the icon
  does with the worker that is installed, and how it is switched between the background and the tray.
  For GitHub's Windows machine (.github/workflows/worker-app.yml), or one that nobody needs: it makes two accounts, installs
  and removes Vibe Worker, and takes C:\Games, C:\Vibe Worker and the letters S, V and W for itself. As administrator, in
  Windows PowerShell 5.1, in a signed-in session. It leaves the browser open.

    scripts\worker-setup-test.ps1 -Setup release\vibe-worker-9.9.9-windows-x64-setup.exe -Package release\.worker-app-windows-x64
      [-Next build\next\vibe-worker-9.9.10-windows-x64-setup.exe] [-Part Fresh, Refusals, Uninstall, Icon, Modes, Update] [-Short]

  -Package: the folder that the setup program was built from. The script is also called from there, to see one step of it alone.
  -Short: what is tried in more than one way only in some of them. For pull requests, which have 25 minutes for all of it.
  -Next: a second setup program, of the next version. Only "Update" needs it, which brings the one to the other.

  Rights are tried by accounts that have none of an administrator's, through tasks, and always beside something that must work.
  Not from git's bash: what is started there has other rights than a person's programs. For "Icon", "Modes" and "Update" a Vibe server runs
  beside it, out of this folder's own code: that needs `npm ci` and `npm run build -w shared`.
#>
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][string]$Package,
  [string]$Next,
  [ValidateSet('Fresh', 'Refusals', 'Uninstall', 'Icon', 'Modes', 'Update')][string[]]$Part = @('Fresh', 'Refusals', 'Uninstall', 'Icon', 'Modes', 'Update'),
  [switch]$Short
)
$ErrorActionPreference = 'Stop'
$Package = (Resolve-Path -LiteralPath $Package).ProviderPath
$Setup = (Resolve-Path -LiteralPath $Setup).ProviderPath
if ($Next) { $Next = (Resolve-Path -LiteralPath $Next).ProviderPath } elseif ($Part -contains 'Update') { throw 'For "Update" -Next is needed: the setup program of the next version' }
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
$onDrive = 'C:\Vibe Worker'
# Folders of other programs beside it.
$beside = Join-Path $env:ProgramFiles 'Vibe Worker test'
# A place that every account may use.
$work = 'C:\Users\Public\vibe-worker-test'
$sidType = [Security.Principal.SecurityIdentifier]
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$System = 'S-1-5-18'; $LocalService = 'S-1-5-19'; $Administrators = 'S-1-5-32-544'; $Users = 'S-1-5-32-545'

# ------------------------------ helpers ------------------------------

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

# The setup program, without its pages, as this account or as SYSTEM. Gives its exit code and its log.
function Install([string]$App, [string[]]$More = @(), [switch]$AsSystem) {
  $log = "$work\setup.log"
  Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue
  $arguments = (@('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$log`"", "/DIR=`"$App`"") + $More) -join ' '
  if ($AsSystem) {
    $code = [int](Invoke-As $System "`$p = Start-Process -FilePath '$Setup' -ArgumentList '$arguments' -PassThru; `$null = `$p.Handle; `$p.WaitForExit(); `$p.ExitCode" 240)
  } else {
    $p = Start-Process -FilePath $Setup -ArgumentList $arguments -PassThru
    # (Without having asked for it now there is no exit code later.)
    $null = $p.Handle
    if (-not $p.WaitForExit(240000)) { Stop-Setup; throw "setup into $App isn't done after 4 minutes:`n$(Get-SetupLog)" }
    $code = $p.ExitCode
  }
  return [pscustomobject]@{ Code = $code; Log = Get-SetupLog }
}
function Get-SetupLog { if (Test-Path -LiteralPath "$work\setup.log") { Get-Content -Raw -LiteralPath "$work\setup.log" -Encoding UTF8 } }
function Install-Works([string]$App, [string[]]$More = @(), [switch]$AsSystem) {
  $r = Install $App $More -AsSystem:$AsSystem
  if ($r.Code) { throw "setup $More into $App ended with $($r.Code):`n$($r.Log)" }
  Write-Host "  ok: setup $More$(if ($AsSystem) { ', as SYSTEM' })"
}
# What runs of it: the program itself, and the one that it has unpacked.
function Stop-Setup { Get-Process | Where-Object { $_.ProcessName -like 'vibe-worker-*-setup*' } | Stop-Process -Force -ErrorAction SilentlyContinue }

# The script under test, as the setup program calls it. Gives what it said and its exit code.
function Setup([string]$From, [string[]]$Arguments) {
  $said = @(& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$From\vibe-worker-setup.ps1" @Arguments) -join "`n"
  return [pscustomobject]@{ Code = $LASTEXITCODE; Said = $said.Trim() }
}
function Setup-Works([string]$From, [string[]]$Arguments) {
  $r = Setup $From ($Arguments + '-Verbose')
  if ($r.Code) { throw "vibe-worker-setup.ps1 $Arguments ended with $($r.Code):`n$($r.Said)" }
  Write-Host "  ok: vibe-worker-setup.ps1 $Arguments"
}

function New-Account([string]$Name) {
  # (14 characters: with more "net user" asks whether that is meant.)
  $password = 'Vw!7' + [guid]::NewGuid().ToString('N').Substring(0, 10)
  net.exe user $Name $password /add | Out-Null
  if ($LASTEXITCODE) { throw "no account $Name" }
  # Lets it run a task, and nothing else that matters here.
  net.exe localgroup 'Performance Log Users' $Name /add | Out-Null
  if ($LASTEXITCODE) { throw "$Name can't run tasks" }
  $sid = (New-Object Security.Principal.NTAccount "$env:COMPUTERNAME\$Name").Translate($sidType).Value
  return [pscustomobject]@{ Name = "$env:COMPUTERNAME\$Name"; Password = $password; Sid = $sid }
}

# Starts a program as another account: one of New-Account, or the number of SYSTEM or LOCAL SERVICE.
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

# Whose something is and who may do what with it, one line each.
function Get-List([string]$Path) {
  $acl = Get-Acl -LiteralPath $Path
  $rules = $acl.GetAccessRules($true, $true, $sidType) | ForEach-Object {
    $down = if ((Test-Path -LiteralPath $Path -PathType Container) -and "$($_.InheritanceFlags)/$($_.PropagationFlags)" -ne 'ContainerInherit, ObjectInherit/None') { ' (not for what is in it)' }
    '{0} {1} 0x{2:x}{3}' -f $_.AccessControlType, $_.IdentityReference.Value, [int]$_.FileSystemRights, $down
  }
  return (@("owner $($acl.GetOwner($sidType).Value)", "from above: $(-not $acl.AreAccessRulesProtected)") + @($rules | Sort-Object)) -join "`n"
}
$rights = @{ F = '0x1f01ff'; M = '0x1301bf'; R = '0x1200a9' }
# The list that something should have: SYSTEM and administrators everything, and $Others: account -> M or R.
function New-Wanted([hashtable]$Others, [switch]$FromAbove) {
  $all = @{ $System = 'F'; $Administrators = 'F' } + $Others
  return (@("owner $Administrators", "from above: $([bool]$FromAbove)") + @($all.Keys | ForEach-Object { "Allow $_ $($rights[$all[$_]])" } | Sort-Object)) -join "`n"
}
function Get-Everything([string]$Dir) { return @(Get-ChildItem -LiteralPath $Dir -Recurse -Force | ForEach-Object { $_.FullName }) }

# The value by which Windows starts the icon at sign-in, for everybody (HKLM) or for this account (HKCU).
# (An account in which nothing has ever been set to start then has no such key: that is nothing, too.)
function Get-SignIn([string]$Whose) {
  if (-not (Test-Path -LiteralPath "${Whose}:\$signIn")) { return '' }
  return [string](Get-Item -LiteralPath "${Whose}:\$signIn").GetValue('Vibe Worker')
}
function Start-Converter([string]$Program) {
  $p = Start-Process $Program -ArgumentList '-hide_banner -loglevel error -re -f lavfi -i testsrc -f null -' -PassThru -WindowStyle Hidden
  $null = $p.Handle
  return $p
}

function Get-Worker { return @(Get-Process -Name 'vibe-worker' -ErrorAction SilentlyContinue) }
function Get-ProcessSid([int]$Id) { return (Invoke-CimMethod -InputObject (Get-CimInstance Win32_Process -Filter "ProcessId=$Id") -MethodName GetOwnerSid).Sid }
function Get-WorkerTask { return Get-ScheduledTask -TaskName 'Vibe Worker' -ErrorAction SilentlyContinue }
# The icons that run. (The worker's own copy of that program is none.)
function Get-Icon { return @(Get-CimInstance Win32_Process -Filter "Name='VibeWorkerTray.exe'" | Where-Object { $_.CommandLine -notlike '*--watch' }) }
function Stop-Icon { Get-Icon | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }
# In the place of the icon program: notes that it was started, and with what. (One that runs can't be written over, but moved.)
function Copy-Icon([string]$Dir) {
  Stop-Icon
  Move-Item -LiteralPath "$Dir\VibeWorkerTray.exe" -Destination "$work\icon-$([guid]::NewGuid().ToString('N')).exe"
  Copy-Item -LiteralPath "$work\VibeWorkerTray.exe" -Destination "$Dir\VibeWorkerTray.exe"
}
# The icon that was asked to quit has been started again, for a person: without a word more.
function Expect-IconAgain {
  Wait-Until { (Test-Path -LiteralPath "$work\asked.txt") -and [IO.File]::ReadAllText("$work\asked.txt") -eq '' } 'the icon is started again' 20
  Get-Asked | Out-Null
  Write-Host '  ok: the icon is started again'
}
function Get-Asked { if (Test-Path -LiteralPath "$work\asked.txt") { [IO.File]::ReadAllText("$work\asked.txt").Trim(); [IO.File]::Delete("$work\asked.txt") } }

# A small drive of its own, as Windows makes it.
function New-Drive([string]$Letter, [string]$Format) {
  Remove-Item -LiteralPath "$work\$Letter.vhd" -Force -ErrorAction SilentlyContinue
  @("create vdisk file=`"$work\$Letter.vhd`" maximum=64 type=fixed", 'attach vdisk', 'create partition primary', "format fs=$Format quick", "assign letter=$Letter") -join "`r`n" | Set-Content "$work\drive.txt" -Encoding ASCII
  $made = diskpart.exe /s "$work\drive.txt" | Out-String
  if (-not (Test-Path "${Letter}:\")) { throw "no drive with ${Format}: $made" }
}
function Remove-Drive([string]$Letter) {
  if (-not (Test-Path -LiteralPath "$work\$Letter.vhd")) { return }
  'select vdisk file="{0}"{1}detach vdisk' -f "$work\$Letter.vhd", "`r`n" | Set-Content "$work\drive.txt" -Encoding ASCII
  diskpart.exe /s "$work\drive.txt" | Out-Null
  Remove-Item -LiteralPath "$work\$Letter.vhd" -Force
}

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
# The entry in the Start menu.
function Test-StartMenu([string]$App) {
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($startMenu)
  Expect-Same "$($link.TargetPath) $($link.Arguments)" "$App\VibeWorkerTray.exe --open" 'the Start menu has it'
  # Beside an icon that runs already it only opens the page.
  if (-not (Get-Icon)) { Start-Process -FilePath "$App\VibeWorkerTray.exe" }
  Wait-Until { @(Get-Icon).Count -eq 1 } 'there is an icon' 20
  $p = Start-Process -FilePath $startMenu -PassThru
  $null = $p.Handle
  Expect ($p.WaitForExit(30000) -and $p.ExitCode -eq 0) 'and opens the page with it'
}

# What a test of the graphics cards leaves when the PC goes off in the middle of setup.
function New-BrokenOffTest {
  $folder = "$env:ProgramData\Vibe Worker graphics cards broken off"
  New-Item -ItemType Directory -Path "$folder\its-own" -Force | Out-Null
  Set-Content -LiteralPath "$folder\its-own\worker.db" -Value 'x'
  icacls.exe $folder /setowner '*S-1-5-32-544' /T | Out-Null
  $who = New-ScheduledTaskPrincipal -UserId $LocalService -LogonType ServiceAccount
  Register-ScheduledTask -TaskName 'Vibe Worker graphics cards' -Action (New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c exit') -Principal $who -Force | Out-Null
}
# What there is of tests of the cards.
function Get-CardsTests {
  Get-ChildItem -Path "$env:ProgramData\Vibe Worker graphics cards*" -Force
  Get-ScheduledTask -TaskName 'Vibe Worker graphics cards' -ErrorAction SilentlyContinue
}

function Remove-Test {
  foreach ($task in $updaterTask, 'Vibe Worker', 'Vibe Worker test', 'Vibe Worker test tray', 'Vibe Worker graphics cards') {
    if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $task -Confirm:$false }
  }
  Stop-Setup
  Get-Process -Name 'vibe-worker', 'ffmpeg', 'VibeWorkerTray' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Get-Process -Name 'vibe-worker', 'VibeWorkerTray' -ErrorAction SilentlyContinue | ForEach-Object { $_.WaitForExit(10000) | Out-Null }
  foreach ($dir in 'C:\Games', $onDrive, $inProgramFiles, "$inProgramFiles 2", $beside, $settingsDir, $pageDir) { if (Test-Path -LiteralPath $dir) { cmd.exe /c rmdir /s /q "$dir" } }
  @(Get-ChildItem -LiteralPath $env:ProgramData -Filter 'Vibe Worker*(before *' -Force) + @(Get-CardsTests) | ForEach-Object { cmd.exe /c rmdir /s /q "$($_.FullName)" }
  foreach ($key in $registryKey, $uninstallKey, $keptKey) { if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse } }
  foreach ($whose in 'HKLM', 'HKCU') { Remove-ItemProperty -LiteralPath "${whose}:\$signIn" -Name 'Vibe Worker' -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $startMenu) { Remove-Item -LiteralPath $startMenu }
}

# The uninstaller, without its questions, and what must be gone then. (It runs from a copy of itself, which goes on for a moment.)
function Uninstall-Works([string]$App) {
  # (As the icon keeps it for a person who was told something.)
  New-Item -Path $keptKey -Force | Out-Null
  Set-ItemProperty -LiteralPath $keptKey -Name 'Told' -Value 'removed'
  New-BrokenOffTest
  $its = [regex]::Match((Get-ItemProperty -LiteralPath $uninstallKey).UninstallString, '^"([^"]+)"').Groups[1].Value
  Expect-Same (Split-Path -Parent $its) $App "Windows knows its uninstaller ($its)"
  $p = Start-Process -FilePath $its -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$work\setup.log`"" -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit(120000)) { throw "the uninstaller isn't done after 2 minutes:`n$(Get-SetupLog)" }
  if ($p.ExitCode) { throw "the uninstaller ended with $($p.ExitCode):`n$(Get-SetupLog)" }
  try { Wait-Until { -not (Test-Path -LiteralPath $App) } 'the program folder is gone' } catch { throw "$_`n$((Get-Everything $App) -join "`n")`n$(Get-SetupLog)" }
  Expect (-not (Get-WorkerTask) -and -not (Get-ScheduledTask -TaskName $updaterTask -ErrorAction SilentlyContinue)) 'uninstalled: there is no task, nor the one that updates'
  Expect (-not (Get-Process -Name 'vibe-worker', 'VibeWorkerTray', 'ffmpeg' -ErrorAction SilentlyContinue)) 'no program and no converter'
  Expect (-not (Test-Path -LiteralPath $registryKey) -and -not (Test-Path -LiteralPath $uninstallKey) -and -not (Test-Path -LiteralPath $keptKey)) 'nothing in the registry'
  Expect-Same "$(Get-SignIn 'HKLM')$(Get-SignIn 'HKCU')" '' 'nothing that starts at sign-in'
  Expect (-not (Test-Path -LiteralPath $startMenu)) 'no entry in the Start menu'
  Expect (-not (Test-Path -LiteralPath $pageDir)) 'and no page'
  $left = @(Get-CardsTests)
  Expect (-not $left) "nor anything of a test of the graphics cards that was broken off ($left)"
}

# ------------------------------ Fresh ------------------------------

# What somebody with an ordinary account can do.
function Get-OthersAttempts([string]$App) {
  return Invoke-As $other @"
Attempt 'look into the settings' { Get-ChildItem -LiteralPath '$settingsDir' }
Attempt 'read the settings' { [IO.File]::Open('$settingsDir\worker.db', 'Open', 'Read', 'ReadWrite, Delete').Close() }
Attempt 'write into the settings' { [IO.File]::WriteAllText('$settingsDir\x', 'x') }
Attempt 'read the key of the page' { [IO.File]::ReadAllBytes('$keyDir\page.key') }
Attempt 'read the log' { [IO.File]::Open('$logsDir\vibe.log', 'Open', 'Read', 'ReadWrite, Delete').Close() }
Attempt 'read where the page is' { if ((Get-Content -Raw -LiteralPath '$pageDir\page.json') -notmatch 'startId') { throw } }
Attempt 'say that it is somewhere else' { [IO.File]::Open('$pageDir\page.json', 'Open', 'Write', 'ReadWrite, Delete').Close() }
Attempt 'add something beside it' { [IO.File]::WriteAllText('$pageDir\x', 'x') }
Attempt 'read the program' { [IO.File]::Open('$App\vibe-worker-setup.ps1', 'Open', 'Read', 'ReadWrite, Delete').Close() }
Attempt 'start a program there' { & '$App\ffmpeg.exe' -hide_banner -version; if (`$LASTEXITCODE) { throw } }
Attempt 'add something to the program' { [IO.File]::WriteAllText('$App\x.dll', 'x') }
foreach (`$file in Get-ChildItem -LiteralPath '$App' -Recurse -File) {
  Attempt "change `$(`$file.Name)" { [IO.File]::Open(`$file.FullName, 'Open', 'Write', 'ReadWrite, Delete').Close() }
  Attempt "exchange `$(`$file.Name)" { [IO.File]::Move(`$file.FullName, "`$(`$file.FullName).old") }
}
"@
}
$othersWanted = @(
  'no look into the settings', 'no read the settings', 'no write into the settings', 'no read the key of the page', 'no read the log', 'yes read where the page is',
  'no say that it is somewhere else', 'no add something beside it', 'yes read the program', 'yes start a program there', 'no add something to the program'
)

# Only administrators may change anything in the program folder.
function Test-ProgramFolder([string]$App) {
  if ($App -eq $onDrive) {
    Expect-Same (Get-List $App) (New-Wanted @{ $Users = 'R' }) 'the program folder is locked'
    foreach ($file in Get-Everything $App) { if ((Get-List $file) -ne (New-Wanted @{ $Users = 'R' } -FromAbove)) { throw "$file is not locked:`n$(Get-List $file)" } }
    Write-Host '  ok: and so is everything in it'
  } else {
    # Windows' own lock, with more entries: none of them lets anybody else change something.
    $may = 0x40000000 -bor 0x10000000 -bor 0xd0156
    foreach ($file in @($App) + (Get-Everything $App)) {
      foreach ($rule in (Get-Acl -LiteralPath $file).GetAccessRules($true, $true, $sidType)) {
        if ($rule.IdentityReference.Value -notmatch '^S-1-(5-18|5-32-544|3-0|5-80-956008885-.*)$' -and ([int]$rule.FileSystemRights -band $may)) { throw "$file can be changed by $($rule.IdentityReference): $(Get-List $file)" }
      }
    }
    Write-Host '  ok: Windows itself locks the program folder'
  }
}

function Test-Fresh([string]$App, [string]$Mode, [string]$Who) {
  Write-Host "`n--- Fresh: $App, $Mode"
  Remove-Test
  if ($App -eq $onDrive) {
    Invoke-As $other "New-Item -ItemType Directory '$App' | Out-Null" | Out-Null
    Expect ((Get-Acl -LiteralPath $App).GetOwner($sidType).Value -eq $other.Sid) 'the second account has made that folder'
  }
  if ($Mode -eq 'tray') {
    # One step after the other: the folder is closed first, then the files come.
    $before = if (Test-Path -LiteralPath $App) { Get-List $App }
    Setup-Works $Package @('-Check', '-AppDir', $App, '-Mode', $Mode)
    Expect-Same $(if (Test-Path -LiteralPath $App) { Get-List $App }) "$before" 'looking changes nothing'
    Expect (-not (Test-Path -LiteralPath $settingsDir)) 'and makes nothing'
    Setup-Works $Package @('-Stop', '-AppDir', $App)
    if ($App -eq $onDrive) { Expect-Same (Get-List $App) (New-Wanted @{ $Users = 'R' }) 'the program folder is closed before a file is in it' }
    Expect ((Test-Path -LiteralPath $App) -and -not (Get-Everything $App)) 'it is there, and empty'
    Expect-Same (Invoke-As $other "Attempt 'put something into it' { [IO.File]::WriteAllText('$App\x', 'x') }") 'no put something into it' 'a second account puts nothing there'
  }
  if ($Mode -eq 'background') { New-BrokenOffTest }
  # In the background it runs when nobody has chosen.
  # (As a tray app it doesn't start at sign-in: that would be an entry of whoever is signed in here, who isn't the person below.)
  Install-Works $App $(if ($Mode -eq 'tray') { '/TASKS="tray"' } else { @() })
  Expect (Test-Path -LiteralPath "$App\pages\index.html" -PathType Leaf) 'the page of the program is beside it'
  # In the background it runs as the account for which its cards work, and only that one can say so. (GitHub's machine has none.)
  if ($Mode -eq 'background') {
    $said = [regex]::Matches((Get-SetupLog), 'The graphics cards for .*') | ForEach-Object { $_.Value.Trim() }
    Expect ("$said" -match ', exit code 0: [^,]*\.$' -and "$said" -notmatch 'nothing was said') "the cards were tried once, by that account ($said)"
    $left = @(Get-CardsTests)
    Expect (-not $left) "and nothing is left of that, nor of one that was broken off before ($left)"
  }
  # As a tray app it runs in the session of its person, where the icon that setup has started takes care of it.
  if ($Mode -eq 'tray') {
    Wait-Up 'tray'
    Stop-Icon
    Wait-Until { -not (Get-Worker) } 'the worker ends with its icon' 20
  }
  # The one who is signed in here is the person, unless another one is named.
  if ($Who) { Setup-Works $App @('-Mode', $Mode, '-Person', $Who) }
  $person = if ($Who) { $Who } else { $me }
  $account = if ($Mode -eq 'tray') { $person } else { $LocalService }

  $values = Get-ItemProperty -LiteralPath $registryKey
  Expect-Same "$($values.ServiceMode) $($values.TrayUser) $($values.Account)" "$([int]($Mode -eq 'background')) $person $LocalService" 'the registry has the mode, the person and the account of the task'

  Expect-Same (Get-SignIn 'HKLM') $(if ($Mode -eq 'background') { "`"$App\VibeWorkerTray.exe`"" }) 'in the background the icon starts for whoever signs in, as a tray app not'

  # Its folders, each with its owner and the whole list.
  Expect-Same (Get-List $settingsDir) (New-Wanted @{ $account = 'M' }) 'the settings are for the account it runs as'
  Expect-Same (Get-List $pageDir) (New-Wanted @{ $account = 'M'; $Users = 'R' }) "the page's folder can be read by everybody"
  Expect-Same (Get-List $keyDir) (New-Wanted $(if ($account -eq $person) { @{ $person = 'R' } } else { @{ $account = 'R'; $person = 'R' } })) 'the key can only be read, by the account it runs as and the person'
  Expect-Same (Get-List $logsDir) (New-Wanted $(if ($account -eq $person) { @{ $person = 'M' } } else { @{ $account = 'M'; $person = 'R' } })) 'the logs can be read by the person'
  $key = [IO.File]::ReadAllBytes("$keyDir\page.key")
  Expect ($key.Length -eq 32 -and @($key | Sort-Object -Unique).Count -gt 10) 'the key has 32 bytes of chance'
  Test-ProgramFolder $App

  # What it runs as.
  if ($Mode -eq 'background') {
    $task = Get-WorkerTask
    $s = $task.Settings
    $starts = @($task.Triggers | ForEach-Object { "$($_.CimClass.CimClassName) $($_.Repetition.Interval)".Trim() } | Sort-Object) -join ', '
    Expect-Same "$starts; $($s.MultipleInstances); limit $($s.ExecutionTimeLimit); not on batteries: $($s.DisallowStartIfOnBatteries) $($s.StopIfGoingOnBatteries); priority $($s.Priority); $($task.Principal.RunLevel)" `
      'MSFT_TaskBootTrigger, MSFT_TaskTimeTrigger PT5M; IgnoreNew; limit PT0S; not on batteries: False False; priority 4; Limited' 'the task is as it should be'
  } else {
    Expect (-not (Get-WorkerTask)) 'there is no task'
    # In the place of that person's icon: it holds the worker's input open.
    @"
`$start = New-Object Diagnostics.ProcessStartInfo '$App\vibe-worker.exe', '--tray'
`$start.UseShellExecute = `$false
`$start.RedirectStandardInput = `$true
[Diagnostics.Process]::Start(`$start).WaitForExit()
"@ | Set-Content -LiteralPath "$work\holds.ps1" -Encoding UTF8
    Start-As $theirPerson 'Vibe Worker test tray' 'powershell.exe' "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$work\holds.ps1`""
  }
  Wait-Up $(if ($Mode -eq 'tray') { 'tray' } else { 'background' })
  $worker = @(Get-Worker)[0]
  Expect-Same "$(Get-ProcessSid $worker.Id) $($worker.PriorityClass)" "$account Normal" 'it runs as that account, at normal priority'

  Test-Page
  Test-StartMenu $App

  # What each account can do.
  $itself = if ($Mode -eq 'tray') { $theirPerson } else { $LocalService }
  Expect-Same (Invoke-As $itself @"
Attempt 'say where the page is' { [IO.File]::Open('$pageDir\page.json', 'Open', 'Write', 'ReadWrite, Delete').Close() }
Attempt 'write into the settings' { [IO.File]::WriteAllText('$settingsDir\x', 'x'); [IO.File]::Delete('$settingsDir\x') }
Attempt 'read the key of the page' { [IO.File]::ReadAllBytes('$keyDir\page.key') }
Attempt 'change the key of the page' { [IO.File]::Open('$keyDir\page.key', 'Open', 'Write', 'ReadWrite, Delete').Close() }
Attempt 'change the program' { [IO.File]::WriteAllText('$App\x.dll', 'x') }
"@) "yes say where the page is`nyes write into the settings`nyes read the key of the page`nno change the key of the page`nno change the program" 'the account it runs as can do what it needs, and no more'
  $files = @(Get-ChildItem -LiteralPath $App -Recurse -File | ForEach-Object { "no change $($_.Name)"; "no exchange $($_.Name)" })
  Expect-Same (Get-OthersAttempts $App) (($othersWanted + $files) -join "`n") 'a second account can read where the page is and start the program, and nothing else'
  if ($person -eq $theirPerson.Sid -and $Mode -eq 'background') {
    Expect-Same (Invoke-As $theirPerson @"
Attempt 'read the settings' { [IO.File]::Open('$settingsDir\worker.db', 'Open', 'Read', 'ReadWrite, Delete').Close() }
Attempt 'read the key of the page' { [IO.File]::ReadAllBytes('$keyDir\page.key') }
Attempt 'read the log' { [IO.File]::Open('$logsDir\vibe.log', 'Open', 'Read', 'ReadWrite, Delete').Close() }
Attempt 'change the log' { [IO.File]::Open('$logsDir\vibe.log', 'Open', 'Write', 'ReadWrite, Delete').Close() }
"@) "no read the settings`nyes read the key of the page`nyes read the log`nno change the log" 'the person at setup can read key and log, and not the settings'
  }
  Expect-Same (Invoke-As $other "`"it ended with `$((Start-Process '$App\vibe-worker.exe' -PassThru -Wait -WindowStyle Hidden).ExitCode)`"") 'it ended with 4' 'started by a second account it ends at once, for the settings are closed'

  # It ends what runs from there, and only that.
  New-Item -ItemType Directory -Force "$inProgramFiles 2" | Out-Null
  Copy-Item -LiteralPath "$Package\ffmpeg.exe" -Destination "$inProgramFiles 2\ffmpeg.exe"
  $converter = Start-Converter "$App\ffmpeg.exe"
  $another = Start-Converter "$inProgramFiles 2\ffmpeg.exe"
  Copy-Icon $App
  Get-Asked | Out-Null
  $files = Get-Everything $App
  Setup-Works $App @('-Stop', '-AppDir', $App)
  Expect-Same (Get-Asked) '--quit' 'the icon in the closed folder was asked to quit'
  Expect-Same ((Get-Everything $App) -join "`n") ($files -join "`n") 'all that was in the closed folder is still there'
  Expect ($converter.HasExited -and -not (Get-Worker)) 'the worker is gone, and a converter from its folder too'
  Expect (-not $another.HasExited) 'one from another folder still runs'
  $another.Kill()
  if ($Mode -eq 'background') { Expect ((Get-WorkerTask).State -eq 'Disabled') 'its task starts nothing meanwhile' }
  Expect-Same (Invoke-As $other "Attempt 'exchange the whole folder' { [IO.Directory]::Move('$App', '$App old') }") 'no exchange the whole folder' "also now that nothing runs there, a second account can't exchange the folder"

  # Over itself, as an update does it.
  Setup-Works $App @('-Mode', $Mode, '-Person', $person, '-Update')
  Expect-Same ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$keyDir\page.key"))) ([Convert]::ToBase64String($key)) 'the key of the page is still the same'
  Expect-Same (Get-List $settingsDir) (New-Wanted @{ $account = 'M' }) 'and so is the list of the settings'
  Expect-Same (Get-List "$settingsDir\worker.db") (New-Wanted @{ $account = 'M' } -FromAbove) 'which reaches what the worker has made in it'
  if ($Mode -eq 'background') {
    Wait-Until { @(Get-Worker).Count -eq 1 } 'it runs again'
    # Another person sets it up.
    Setup-Works $App @('-Mode', $Mode, '-Person', $other.Sid)
    Expect ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$keyDir\page.key")) -ne [Convert]::ToBase64String($key)) 'for another person the page has another key'
    Expect-Same (Get-List $keyDir) (New-Wanted @{ $account = 'R'; $other.Sid = 'R' }) 'which only that one can read'
    Expect-Same (Get-List "$keyDir\page.key") (New-Wanted @{ $account = 'R'; $other.Sid = 'R' } -FromAbove) 'the file, too'
  }

  # Setup over itself while a film is converted, by the task that updates: it runs on as it did, and for the same person.
  Setup-Works $App @('-Mode', $Mode, '-Person', $person)
  $key = [IO.File]::ReadAllBytes("$keyDir\page.key")
  if ($Mode -eq 'tray') { Start-ScheduledTask -TaskName 'Vibe Worker test tray' }
  Wait-Until { @(Get-Worker).Count -eq 1 } 'it runs'
  $worker = @(Get-Worker)[0].Id
  $converter = Start-Converter "$App\ffmpeg.exe"
  Set-Content "$App\pages\old.js" 'from an earlier version'
  Install-Works $App @('/FROMUPDATER=1') -AsSystem
  # (The new one starts converters of its own at once, to try the graphics card.)
  Expect ($converter.HasExited -and -not (Get-Process -Id $worker -ErrorAction SilentlyContinue)) 'the worker from before is gone, and its converter is not left behind'
  Expect (-not (Test-Path -LiteralPath "$App\pages\old.js") -and (Test-Path -LiteralPath "$App\pages\index.html")) 'the page has only files of this version'
  if ($Mode -eq 'background') {
    Wait-Until { @(Get-Worker).Count -eq 1 } 'the new one runs'
    Expect-Same (Get-ProcessSid @(Get-Worker)[0].Id) $account 'as the same account'
    Test-Page
  } else { Expect (-not (Get-WorkerTask) -and -not (Get-Worker)) 'it is still a tray app, and nothing is started without its person' }
  $values = Get-ItemProperty -LiteralPath $registryKey
  Expect-Same "$($values.ServiceMode) $($values.TrayUser)" "$([int]($Mode -eq 'background')) $person" 'the registry still has the mode and the person'
  Expect-Same ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$keyDir\page.key"))) ([Convert]::ToBase64String($key)) 'the key of the page is still the same'
  Expect-Same (Get-List $settingsDir) (New-Wanted @{ $account = 'M' }) 'and so are the rights to the settings'
  Test-ProgramFolder $App

  Uninstall-Works $App
  Expect (Test-Path -LiteralPath "$settingsDir\worker.db") 'the settings stay'
  New-Item -ItemType Directory -Force "$work\elsewhere" | Out-Null
  Set-Content "$work\elsewhere\film.txt" 'theirs'
  cmd.exe /c mklink /J "$settingsDir\link" "$work\elsewhere" | Out-Null
  Setup-Works $Package @('-Uninstall', '-RemoveData')
  Expect (-not (Test-Path -LiteralPath $settingsDir)) 'unless they are to go as well'
  Expect (Test-Path -LiteralPath "$work\elsewhere\film.txt") 'and then only what is really in there'
}

# ------------------------------ Refusals ------------------------------

function Test-Refusals {
  Write-Host "`n--- Refusals"
  Remove-Test
  Install-Works $inProgramFiles
  Wait-Up 'background'
  $running = @(Get-Worker)[0].Id

  # Folders to choose from. "program" and "data" are those of a Vibe server.
  $games = 'C:\Games'
  # The look is setup's, which ends with 7 and has the sentence in its log; to end what runs is asked of the script alone.
  function Expect-Refused([string]$Dir, [string]$Why, [string]$What, [string]$How = '-Check') {
    if ($How -eq '-Check') {
      $r = Install $Dir
      $said = [regex]::Match([string]$r.Log, 'PrepareToInstall failed: (.*)').Groups[1].Value.Trim()
      if ($r.Code -ne 7 -or $said -notmatch $Why) { throw "$What, $Dir, should be refused by setup ($Why), which ended with $($r.Code):`n$($r.Log)" }
    } else {
      $r = Setup $Package @($How, '-AppDir', $Dir)
      $said = $r.Said
      if ($r.Code -ne 1 -or $said -notmatch $Why -or $said -match "`n") { throw "$What, $Dir, should be refused with one sentence ($Why), and ended with $($r.Code):`n$said" }
    }
    Write-Host "  ok: refused: $What ($said)"
  }
  Invoke-As $other "New-Item -ItemType Directory '$games' | Out-Null" | Out-Null
  foreach ($how in '-Check', '-Stop') {
    Expect-Refused "$games\Vibe Worker" "Games can also be changed by .*vibeother\. Choose C:\\Vibe Worker or a folder in C:\\Program Files\.$" 'one below a folder of the second account' $how
  }
  Expect (-not (Get-ChildItem -LiteralPath $games -Force)) 'nothing is made there'
  Remove-Item -LiteralPath $games

  # From here on it is the administrators' own: others may only add something, and what they add is theirs. (What comes down from
  # the drive would let them change all of it.)
  New-Item -ItemType Directory $games | Out-Null
  icacls.exe $games /inheritance:r /grant:r "*${System}:(OI)(CI)F" "*${Administrators}:(OI)(CI)F" "*${Users}:(OI)(CI)RX" '*S-1-5-11:(AD)' '*S-1-3-0:(OI)(CI)(IO)F' | Out-Null
  New-Item -ItemType Directory -Force "$games\server\program\web", "$games\server\data\cache", "$games\linked", "$games\elsewhere", "$games\free", "$games\left", "$games\open", "$games\below" | Out-Null
  icacls.exe $games /setowner "*$Administrators" /T | Out-Null
  Set-Content "$games\left\old.txt" 'x'
  icacls.exe "$games\open" /grant '*S-1-5-11:(M)' | Out-Null
  icacls.exe "$games\below" /grant '*S-1-5-11:(OI)(CI)(IO)(M)' | Out-Null
  Invoke-As $other "New-Item -ItemType Directory '$games\theirs' | Out-Null; Set-Content '$games\theirs\theirs.txt' 'theirs'; Copy-Item '$work\VibeWorkerTray.exe' '$games\theirs'; New-Item -ItemType Directory '$games\empty' | Out-Null" | Out-Null
  Set-Content "$games\server\program\vibe.exe" 'x'
  Set-Content "$games\server\data\vibe.db" 'x'
  cmd.exe /c mklink /J "$games\linked\link" "$games\elsewhere" | Out-Null
  cmd.exe /c mklink /J "$games\link" "$games\elsewhere" | Out-Null

  # The same in Program Files. What runs from the folder of another program goes on.
  New-Item -ItemType Directory -Force "$beside\other", "$beside\its", "$beside\file", "$beside\empty", "$beside\adds", "$beside\open", "$beside\hands", "$beside\files" | Out-Null
  Copy-Item -LiteralPath "$Package\ffmpeg.exe" -Destination "$beside\other"
  foreach ($dir in 'its', 'file') { Set-Content "$beside\$dir\vibe-worker.exe" 'x' }
  icacls.exe "$beside\file\vibe-worker.exe" /grant "*${Users}:(M)" | Out-Null
  icacls.exe "$beside\adds" /grant "*${Users}:(WD)" | Out-Null
  icacls.exe "$beside\open" /grant "*${Users}:(M)" | Out-Null
  icacls.exe "$beside\hands" /grant "*${Users}:(OI)(CI)(IO)(M)" | Out-Null
  icacls.exe "$beside\files" /grant "*${Users}:(OI)(IO)(M)" | Out-Null
  $another = Start-Converter "$beside\other\ffmpeg.exe"

  # Everything that is there, with whose it is and who may do what.
  $state = { @($games) + (Get-Everything $games) + @($beside) + (Get-Everything $beside) + @($settingsDir, $pageDir, $inProgramFiles) | ForEach-Object { "$_`n$(Get-List $_)" } | Out-String }
  $before = & $state
  try {
    New-Drive 'V' 'exfat'
    New-Drive 'W' 'ntfs'
    subst.exe S: "$games\free"
    Expect-Refused 'C:\' "whole drive, not a folder of Vibe Worker's own" 'a whole drive'
    Get-Asked | Out-Null
    Expect-Refused 'C:\' 'whole drive' 'ending what runs on a whole drive' '-Stop'
    Expect-Refused $env:ProgramFiles 'not a folder of Vibe' 'ending all programs' '-Stop'
    Expect-Refused "$games\server\program" 'Vibe server is in it' 'ending a server' '-Stop'
    foreach ($how in '-Check', '-Stop') {
      Expect-Refused "$games\theirs" 'something in it already' "a folder with somebody else's files in it" $how
      Expect-Refused "$games\left" 'something in it already' 'a folder with a file in it that this setup did not put there' $how
    }
    Expect (-not (Get-Asked)) 'no program in there was started'
    Expect-Refused "$games\link\Vibe Worker" 'Games\\link is a link to another place' 'one that a link leads to'
    Expect-Refused "$games\link\not\there\yet" 'Games\\link is a link to another place' 'one far behind a link'
    Expect-Refused "$games\open\Vibe Worker" 'Games\\open can also be changed by' 'one below a folder that others may change'
    $places = 'Choose C:\\Vibe Worker or another folder in C:\\Program Files\.$'
    foreach ($how in '-Check', '-Stop') {
      Expect-Refused "$beside\other" 'something in it already' "another program's folder in Program Files" $how
      Expect-Refused "$beside\adds" "test\\adds can also be changed by .*$places" 'one in Program Files where others may add something' $how
      Expect-Refused "$beside\file" "vibe-worker\.exe can also be changed by .*$places" 'one with a file that others may change' $how
      Expect-Refused "$beside\open\Vibe Worker" "test\\open can also be changed by .*$places" 'one below a folder there that others may change' $how
      Expect-Refused "$beside\hands\Vibe Worker" "a new folder in .*test\\hands can also be changed by .*$places" 'one that others could change once it is made' $how
      Expect-Refused "$beside\hands" "a new folder in .*test\\hands can also be changed by .*$places" 'one that is there, where others could change a folder that is put into it' $how
      Expect-Refused "$beside\files" "a new file in .*test\\files can also be changed by .*$places" 'one that is there, where others could change a file that is put into it' $how
    }
    Expect (-not $another.HasExited) 'what runs from another program there goes on'
    $another.Kill()
    Expect-Refused "\\localhost\C$\Games\free" 'on a drive of this PC' 'one in the network'
    Expect-Refused 'S:\Vibe Worker' 'on a drive of this PC' 'one on a letter that stands for a folder'
    Expect-Refused $env:ProgramFiles 'not a folder of Vibe' 'the folder of all programs'
    Expect-Refused $settingsDir 'keeps its own files in .*Vibe Worker\. Choose another folder\.$' 'its own settings'
    Expect-Refused "$pageDir\program" 'keeps its own files in .*Vibe Worker Page\. Choose another folder\.$' "a folder in the page's"
    Expect-Refused "$games\linked" 'link to another place' 'a folder with a link in it'
    Expect-Refused "$games\link" 'link to another place' 'a link'
    foreach ($its in 'program', 'data') {
      Expect-Refused "$games\server\$its" 'Vibe server is in it' "the $its folder of a server"
      Expect-Refused "$games\server\$its\Vibe Worker" 'lies in the folder of a Vibe server' "one that would lie in a server's $its folder"
    }
    Expect-Refused "$games\server\program\web" 'lies in the folder of a Vibe server' "one that lies in a server's program folder"
    Expect-Refused "$games\server" 'Vibe server is in it' 'one that a server lies in'
    # (Asked of the script: setup itself has something to say about such a small drive.)
    $r = Setup $Package @('-Check', '-AppDir', 'V:\Vibe Worker')
    Expect ($r.Code -eq 1 -and $r.Said -match "can't keep others from it\. Choose a folder in C:\\Program Files\.$" -and $r.Said -notmatch 'S-1-') "refused: one on a drive that knows no rights ($($r.Said))"
    Expect ((Setup $Package @('-Check', '-AppDir', 'V:\Vibe Worker', '-Verbose')).Said -match "can't be locked: .*owner S-1-") 'the log has the rights that it found'
    Expect (-not (Get-ChildItem 'V:\' -Force | Where-Object { $_.Name -like '*vibe*' })) 'nothing is left there'
    Expect-Same (& $state) $before 'nothing about any of these folders is changed'
    Setup-Works $Package @('-Check', '-AppDir', "$games\free")
    Setup-Works $Package @('-Check', '-AppDir', "$games\not\there\yet")
    Setup-Works $Package @('-Check', '-AppDir', "$games\empty")
    Setup-Works $Package @('-Check', '-AppDir', "$games\below\Vibe Worker")
    foreach ($dir in 'its', 'empty', 'not\there\yet') { Setup-Works $Package @('-Check', '-AppDir', "$beside\$dir") }
    Expect-Same (& $state) $before 'and nothing about one that can be used'

    # A drive as Windows makes it, and one with the list that C: has in Windows 10 and 11, where every account may make folders
    # and files. Below a folder there it is refused, for others may delete that one.
    Write-Host "  another drive: $((Get-List 'W:\') -replace "`n", '; ')"
    Setup-Works $Package @('-Check', '-AppDir', 'W:\Vibe Worker')
    icacls.exe W:\ /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' '*S-1-5-11:(OI)(CI)(IO)M' | Out-Null
    icacls.exe W:\ /grant '*S-1-5-11:(AD)' | Out-Null
    icacls.exe W:\ /setowner '*S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464' | Out-Null
    Write-Host "  as C: in Windows 10: $((Get-List 'W:\') -replace "`n", '; ')"
    Expect-Same (Invoke-As $other "Attempt 'make a folder' { [IO.Directory]::CreateDirectory('W:\Vibe Worker') }") 'yes make a folder' 'the second account may make a folder on that drive'
    Setup-Works $Package @('-Stop', '-AppDir', 'W:\Vibe Worker')
    Expect-Same (Get-List 'W:\Vibe Worker') (New-Wanted @{ $Users = 'R' }) 'there, too, it is closed'
    Expect-Same (Invoke-As $other "Attempt 'exchange it' { [IO.Directory]::Move('W:\Vibe Worker', 'W:\old') }") 'no exchange it' 'and stays where it is'
    New-Item -ItemType Directory 'W:\Games' | Out-Null
    Expect-Refused 'W:\Games\Vibe Worker' 'Games can also be changed by .* Choose W:\\Vibe Worker or a folder in' 'one below a folder that others may delete'

    # -Stop makes the folder, and those on the way to it that aren't there yet; nobody else can change them.
    foreach ($dir in "$games\not\there\yet", "$games\empty") {
      Setup-Works $Package @('-Stop', '-AppDir', $dir)
      Expect-Same (Get-List $dir) (New-Wanted @{ $Users = 'R' }) "$dir is there and closed"
      Setup-Works $Package @('-Stop', '-AppDir', $dir)
    }
    Expect-Same (Invoke-As $other "Attempt 'exchange a folder on the way' { [IO.Directory]::Move('$games\not', '$games\old') }") 'no exchange a folder on the way' 'and so are the folders above it'

    foreach ($dir in 'its', 'empty', 'not\there\yet') {
      Setup-Works $Package @('-Stop', '-AppDir', "$beside\$dir")
      Expect-Same (Invoke-As $other "Attempt 'put something into it' { [IO.File]::WriteAllText('$beside\$dir\x', 'x') }") 'no put something into it' "$dir in Program Files is there, and a second account puts nothing there"
    }
    Expect (Test-Path -LiteralPath "$beside\its\vibe-worker.exe") 'what was in its own folder is still there'

    # Folders that administrators can't look into, or that don't say who may change them.
    Invoke-As $other @"
New-Item -ItemType Directory '$games\shut', '$games\silent' | Out-Null
icacls.exe '$games\shut' /inheritance:r /grant:r '*$($other.Sid):(OI)(CI)F' | Out-Null
icacls.exe '$games\silent' /inheritance:r /grant:r '*$($other.Sid):(OI)(CI)F' '*${Administrators}:(OI)(CI)(RD,WD,AD,REA,WEA,X,DC,RA,WA,S)' | Out-Null
"@ | Out-Null
    Expect-Refused "$games\shut" "administrators can't look into" "a folder that administrators can't look into"
    Expect-Refused "$games\shut\Vibe Worker" "administrators can't" 'one below it'
    Expect-Refused "$games\silent" "Windows doesn't say who may change it" "a folder whose list can't be read"
    Expect-Refused "$games\silent\Vibe Worker" "Windows doesn't say who may change it" 'one below it'
    Invoke-As $other "Remove-Item -LiteralPath '$games\shut', '$games\silent' -Recurse -Force" | Out-Null

    # -Mode looks as well, before it stops anything.
    Copy-Item -Path "$Package\*.ps1" -Destination "$games\server\program"
    $r = Setup "$games\server\program" @('-Mode', 'background')
    Expect ($r.Code -eq 1 -and $r.Said -match 'Vibe server') "installing into a server's folder is refused, too"
    Copy-Item -Path "$Package\*.ps1" -Destination "$games\free"
    $r = Setup "$games\free" @('-Mode', 'background')
    Expect ($r.Code -eq 1 -and $r.Said -match 'something in it already') 'and so is a folder that was not closed before the files came'
    Expect-Same "$(@(Get-Worker).Id)" "$running" 'the worker that was there before has been running all the time'
  } finally {
    subst.exe S: /D | Out-Null
    foreach ($letter in 'V', 'W') { Remove-Drive $letter }
  }

  # Tray mode needs a person. SYSTEM has nobody at its screen; the one from the last time counts.
  $asSystem = { Invoke-As $System "`$said = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File '$Package\vibe-worker-setup.ps1' -Check -AppDir '$inProgramFiles' -Mode $($args[0]); `"`$LASTEXITCODE `$said`".Trim()" }
  Expect-Same (& $asSystem 'tray') '0' 'as a tray app for the person from the last time, when nobody is signed in'
  Remove-ItemProperty -LiteralPath $registryKey -Name 'TrayUser'
  Expect ((& $asSystem 'tray') -match '^1 As a tray app .* nobody is signed in') 'as a tray app for nobody it is refused'
  Expect-Same (& $asSystem 'background') '0' 'in the background it needs nobody'

  # A change that fails when the worker is stopped already: a folder can't be put aside, for a file in it is open.
  $held = [IO.File]::Open("$keyDir\held", 'Create', 'ReadWrite', 'Read')
  try {
    icacls.exe $keyDir /setowner "*$($other.Sid)" | Out-Null
    $change = {
      $r = Setup $inProgramFiles @('-Mode', 'background')
      Expect ($r.Code -eq 1) "the change fails ($($r.Said))"
    }
    $running = @(Get-Worker)[0].Id
    & $change
    Wait-Until { @(Get-Worker).Count -eq 1 -and @(Get-Worker)[0].Id -ne $running } 'the worker runs again'
    Expect ((Get-WorkerTask).State -ne 'Disabled') 'and its task is on'
    Setup-Works $inProgramFiles @('-Stop', '-AppDir', $inProgramFiles)
    Expect (-not (Get-Worker) -and (Get-WorkerTask).State -eq 'Disabled') 'now setup has stopped it'
    & $change
    Wait-Until { @(Get-Worker).Count -eq 1 } 'the worker runs again'
    Expect ((Get-WorkerTask).State -ne 'Disabled') 'then, too, its task is on again'
    Disable-ScheduledTask -TaskName 'Vibe Worker' | Out-Null
    Stop-ScheduledTask -TaskName 'Vibe Worker'
    & $change
    Expect ((Get-WorkerTask).State -eq 'Disabled') 'a task that somebody has switched off stays off'
  } finally { $held.Dispose() }
  Setup-Works $inProgramFiles @('-Mode', 'background')
  Wait-Until { @(Get-Worker).Count -eq 1 } 'and once it works, the worker runs'

  # A switch to another account that fails: before the first folder has its new list, and after the last one has. Each time the
  # folders are again for the account of the task, which can go on with them.
  $lists = { @($settingsDir, "$settingsDir\worker.db", $pageDir, $logsDir, "$logsDir\vibe.log") | ForEach-Object { "$_`n$(Get-List $_)" } | Out-String }
  $before = & $lists
  $keyBefore = Get-List $keyDir
  $values = { $v = Get-ItemProperty -LiteralPath $registryKey; "$($v.ServiceMode) $($v.TrayUser) $($v.Account)" }
  $valuesBefore = & $values
  foreach ($what in 'the folder of the key', 'the key') {
    $running = @(Get-Worker)[0].Id
    if ($what -eq 'the key') { $held = [IO.File]::Open("$keyDir\page.key", 'Open', 'Read', 'Read') }
    else {
      $held = [IO.File]::Open("$keyDir\held", 'Create', 'ReadWrite', 'Read')
      icacls.exe $keyDir /setowner "*$($other.Sid)" | Out-Null
    }
    try {
      $r = Setup $inProgramFiles @('-Mode', 'tray', '-Person', $theirPerson.Sid)
      Expect ($r.Code -eq 1) "the switch to the tray fails, for $what is in use ($($r.Said))"
    } finally { $held.Dispose() }
    Expect-Same (& $lists) $before 'settings, page and logs have the lists from before'
    Wait-Until { @(Get-Worker).Count -eq 1 -and @(Get-Worker)[0].Id -ne $running } 'the worker runs again'
    Start-Sleep -Seconds 3
    Expect (@(Get-Worker).Count -eq 1 -and (Get-WorkerTask).State -eq 'Running') 'and goes on, for its folders are open to it'
    Expect-Same (& $values) $valuesBefore 'the registry has what it had'
    icacls.exe $keyDir /setowner "*$Administrators" | Out-Null
    Remove-Item -LiteralPath "$keyDir\held" -Force -ErrorAction SilentlyContinue
    Expect-Same (Get-List $keyDir) $keyBefore 'and so has the folder of the key'
  }
  Expect ($null -eq (Get-Item -LiteralPath $registryKey).GetValue('Stopped')) 'nothing of that is left in the registry'
  Setup-Works $inProgramFiles @('-Uninstall', '-RemoveData')
  Expect-Same (Get-SignIn 'HKLM') '' 'uninstalled, no icon starts at sign-in'

  # An icon in a folder that isn't closed is never started, not when it is uninstalled either.
  Copy-Item -Path "$Package\*.ps1" -Destination "$games\theirs"
  Setup-Works "$games\theirs" @('-Uninstall')
  Expect (-not (Get-Asked)) 'the icon of somebody else is not started'

  # Somebody else was there first.
  $date = Get-Date -Format 'yyyy-MM-dd'
  New-Item -ItemType Directory -Force "$games\target" | Out-Null
  Set-Content "$games\target\film.txt" 'theirs'
  $target = { @("$games\target", "$games\target\film.txt") | ForEach-Object { "$_`n$(Get-List $_)" } | Out-String }
  $before = & $target
  Invoke-As $other "New-Item -ItemType Directory '$settingsDir' | Out-Null; Set-Content '$settingsDir\worker.db' 'a pairing'; cmd.exe /c mklink /J '$settingsDir\link' '$games\target'; New-Item -ItemType Directory '$pageDir\key' -Force | Out-Null; Set-Content '$pageDir\key\page.key' 'known'" | Out-Null
  Expect (Test-Path -LiteralPath "$settingsDir\link\film.txt") 'the second account has made settings of its own, with a link in them'
  Setup-Works $inProgramFiles @('-Mode', 'background')
  Wait-Up 'background'
  Expect-Same (Get-List $settingsDir) (New-Wanted @{ $LocalService = 'M' }) 'the settings are clean ones, for the account it runs as'
  Expect (-not (Test-Path -LiteralPath "$settingsDir\link") -and (Get-Item -LiteralPath "$keyDir\page.key").Length -eq 32) 'nothing of the others is in them or in the key'
  Expect ((Get-Content -Raw -LiteralPath "$settingsDir (before $date)\worker.db") -match 'a pairing' -and (Test-Path -LiteralPath "$pageDir (before $date)\key\page.key")) 'those are put aside'
  Expect-Same (& $target) $before 'where the link leads nothing is changed'
  Setup-Works $inProgramFiles @('-Uninstall', '-RemoveData')

  # The folder itself can be the link.
  Invoke-As $other "cmd.exe /c mklink /J '$settingsDir' '$games\target'" | Out-Null
  Expect (Test-Path -LiteralPath "$settingsDir\film.txt") 'now it is a link itself'
  Setup-Works $inProgramFiles @('-Mode', 'background')
  Wait-Up 'background'
  Expect ((Get-Item -LiteralPath "$settingsDir (before $date, 2)" -Force).LinkType -eq 'Junction' -and -not (Get-Item -LiteralPath $settingsDir -Force).LinkType) 'the link is put aside, beside the one from before'
  Expect-Same (& $target) $before 'and where it leads nothing is changed'

  # A link among the settings of the worker itself: nothing goes on, neither the look nor the change.
  Setup-Works $inProgramFiles @('-Stop', '-AppDir', $inProgramFiles)
  cmd.exe /c mklink /J "$settingsDir\link" "$games\target" | Out-Null
  foreach ($call in @('-Check', '-AppDir', $inProgramFiles), @('-Mode', 'background')) {
    $r = Setup $inProgramFiles $call
    Expect ($r.Code -eq 1 -and $r.Said -match 'link to another place') "$($call[0]) stops at a link in its own settings"
  }
  Expect-Same (& $target) $before 'and there, too, nothing is changed'
}

# ------------------------------ Uninstall ------------------------------

function Test-Uninstall {
  Write-Host "`n--- Uninstall"
  Remove-Test

  # Ended in the middle, setup can be run again. (In Program Files it takes only a folder with its own program in it.)
  $p = Start-Process -FilePath $Setup -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /DIR=`"$inProgramFiles`"" -PassThru
  Wait-Until { Test-Path -LiteralPath "$inProgramFiles\vibe-worker.exe" } 'the first file is there'
  Stop-Setup
  $p.WaitForExit(10000) | Out-Null
  Expect (-not (Test-Path -LiteralPath "$inProgramFiles\VibeWorkerTray.exe") -and -not (Get-WorkerTask)) "ended in the middle: the last file isn't there, and nothing is set up"
  Set-Content "$inProgramFiles\is-ABCDE.tmp" 'a file that was being unpacked'

  # A Vibe server on the same PC, as far as setup can tell.
  $server = "$uninstallKeys\{6F1C3B52-8E4A-4C1D-9B7E-2A5D0C9E4F17}_is1"
  $isServer = Test-Path -LiteralPath $server
  if (-not $isServer) { New-Item -Path $server | Out-Null }
  try { $r = Install $inProgramFiles } finally { if (-not $isServer) { Remove-Item -LiteralPath $server } }
  if ($r.Code) { throw "run again, setup ended with $($r.Code):`n$($r.Log)" }
  Expect ($r.Log -match "Vibe itself is installed on this computer") "run again it works, and where a Vibe server is installed its log says that it wouldn't help there"
  Expect (-not (Get-ChildItem -LiteralPath $inProgramFiles -Recurse -Force -Filter 'is-*.tmp')) 'nothing half unpacked is left'
  Wait-Up 'background'
  Test-Page

  # Copying that breaks off, at the first file and at a later one, for something else has it open as a virus scanner can. Setup
  # gives up without asking, and the PC goes on helping, with its icon.
  Copy-Icon $inProgramFiles
  Get-Asked | Out-Null
  foreach ($file in 'vibe-worker.exe', 'ffmpeg.exe') {
    $running = @(Get-Worker)[0].Id
    $held = [IO.File]::Open("$inProgramFiles\$file", 'Open', 'Read', 'Read')
    try {
      $r = Install $inProgramFiles
      if ($r.Code -in 0, 7, 9 -or $r.Log -notmatch 'vibe-worker-setup\.ps1 -Stop' -or $r.Log -match 'vibe-worker-setup\.ps1 -Mode') { throw "with $file in use the copying should break off, and setup ended with $($r.Code):`n$($r.Log)" }
      Write-Host "  ok: with $file in use the copying breaks off (setup ended with $($r.Code))"
      Expect (Test-Path -LiteralPath "$inProgramFiles\pages\index.html") 'the program that is there has its page'
      Expect ((Get-WorkerTask).State -ne 'Disabled' -and $null -eq (Get-Item -LiteralPath $registryKey).GetValue('Stopped')) 'its task is on again'
      Wait-Until { @(Get-Worker).Count -eq 1 -and @(Get-Worker)[0].Id -ne $running } 'the worker runs again'
      Expect-IconAgain
    } finally { $held.Dispose() }
  }

  # Something from its folder that can't be ended, for it always comes back. Nothing is installed then, and what was ended before
  # that is noticed goes on. Only for the task that updates no icon is started: nobody is there.
  @"
while (-not (Test-Path -LiteralPath '$work\enough')) {
  (Start-Process -FilePath '$inProgramFiles\ffmpeg.exe' -ArgumentList '-hide_banner -loglevel error -re -f lavfi -i testsrc -f null -' -WindowStyle Hidden -PassThru).WaitForExit()
}
"@ | Set-Content -LiteralPath "$work\again.ps1" -Encoding UTF8
  $keepers = 1..3 | ForEach-Object { Start-Process -FilePath 'powershell.exe' -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$work\again.ps1`"" -WindowStyle Hidden -PassThru }
  try {
    Wait-Until { @(Get-Process -Name 'ffmpeg' -ErrorAction SilentlyContinue).Count -ge 3 } 'it runs'
    foreach ($updater in @(if (-not $Short) { $false }) + $true) {
      $running = @(Get-Worker)[0].Id
      $r = Install $inProgramFiles $(if ($updater) { '/FROMUPDATER=1' } else { @() }) -AsSystem:$updater
      $said = [regex]::Match([string]$r.Log, 'PrepareToInstall failed: (.*)').Groups[1].Value.Trim()
      if ($r.Code -ne 7 -or $said -notmatch "can't be ended\.$") { throw "with something that can't be ended setup should end with 7, and ended with $($r.Code):`n$($r.Log)" }
      Write-Host "  ok: setup ends with 7 when something can't be ended ($said)"
      Expect ((Get-WorkerTask).State -ne 'Disabled' -and $null -eq (Get-Item -LiteralPath $registryKey).GetValue('Stopped')) 'its task is on again'
      Wait-Until { @(Get-Worker).Count -eq 1 -and @(Get-Worker)[0].Id -ne $running } 'the worker runs again'
      if (-not $updater) { Expect-IconAgain; continue }
      Expect-Same (Get-Asked) '--quit' 'the icon was asked to quit, and'
      Expect ($r.Log -notmatch 'icon is started again') 'is not started again when the task that updates runs setup'
    }
  } finally {
    Set-Content "$work\enough" 'x'
    Wait-Until {
      Get-Process -Name 'ffmpeg' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
      -not ($keepers | Where-Object { -not $_.HasExited })
    } 'nothing starts it any more'
  }

  # As a tray app for the one who is signed in here, and an update of it by hand.
  Install-Works $inProgramFiles @('/TASKS="tray,tray\autostart"')
  $values = Get-ItemProperty -LiteralPath $registryKey
  Expect-Same "$($values.ServiceMode) $($values.TrayUser)" "0 $me" 'changed to the tray, for this account'
  Expect (-not (Get-WorkerTask) -and -not (Get-SignIn 'HKLM')) 'the task is gone, and what starts the icon for everybody'
  if (-not (Test-Path -LiteralPath "HKCU:\$signIn")) { New-Item -Path "HKCU:\$signIn" -Force | Out-Null }
  New-ItemProperty -LiteralPath "HKCU:\$signIn" -Name 'Vibe Worker test' -Value 'something else' -Force | Out-Null
  foreach ($start in @(if (-not $Short) { 'off' }) + 'on') {
    Remove-ItemProperty -LiteralPath "HKCU:\$signIn" -Name 'Vibe Worker' -ErrorAction SilentlyContinue
    if ($start -eq 'on') { New-ItemProperty -LiteralPath "HKCU:\$signIn" -Name 'Vibe Worker' -Value "`"$inProgramFiles\VibeWorkerTray.exe`"" | Out-Null }
    $r = Install $inProgramFiles
    if ($r.Code) { throw "setup over the tray app ended with $($r.Code):`n$($r.Log)" }
    Expect ((Get-ItemProperty -LiteralPath $registryKey).ServiceMode -eq 0 -and -not (Get-WorkerTask)) 'without a choice it stays a tray app'
    Expect-Same "$([regex]::Matches($r.Log, '--autostart \w+'))" "--autostart $start" "and whether it starts at sign-in stays $start"
    Expect-Same (Get-SignIn 'HKCU') $(if ($start -eq 'on') { "`"$inProgramFiles\VibeWorkerTray.exe`"" }) 'which the icon has written for this account'
  }

  Set-Content "$settingsDir\kept.txt" 'x'
  Uninstall-Works $inProgramFiles
  Expect ((Get-Item -LiteralPath "HKCU:\$signIn").GetValue('Vibe Worker test') -eq 'something else') 'what else starts at sign-in still does'
  Remove-ItemProperty -LiteralPath "HKCU:\$signIn" -Name 'Vibe Worker test'
  Expect ((Test-Path -LiteralPath "$settingsDir\kept.txt") -and (Test-Path -LiteralPath "$settingsDir\worker.db")) 'the settings stay'

  # A folder's name can hold what PowerShell reads as something else, and letters of any language.
  $odd = "C:\Vibe Worker\it's `$x & $([char]0xE4)$([char]0x2019)$([char]0x65E5)"
  Install-Works $odd
  Wait-Up 'background'
  Uninstall-Works $odd
}

# ------------------------------ Icon ------------------------------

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
// (Computers are told of an update only by what Tell-Server sends, or it would come twice, and too early.)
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
  $root = Split-Path -Parent $PSScriptRoot
  Set-Content -LiteralPath "$work\server.mjs" -Value $serverCode -Encoding ASCII
  return Start-Process -FilePath 'node.exe' -WorkingDirectory "$root\server" -WindowStyle Hidden -PassThru `
    -ArgumentList "--disable-warning=ExperimentalWarning --import tsx `"$work\server.mjs`" `"$root`" `"$pageDir`" `"$work\server.txt`" $More"
}
function Tell-Server($What) {
  [IO.File]::WriteAllText("$work\todo.txt", (ConvertTo-Json $What -Compress -Depth 5))
  [IO.File]::Move("$work\todo.txt", "$work\server.txt.todo")
  Wait-Until { -not (Test-Path -LiteralPath "$work\server.txt.todo") } 'the server has done it' 20
}
function Get-ServerLines { return @(Get-Content -LiteralPath "$work\server.txt" -ErrorAction SilentlyContinue) }
function Wait-Server([string]$Says) {
  try { Wait-Until { @(Get-ServerLines)[-1] -eq $Says } "the server says `"$Says`"" 90 }
  catch { throw "$_`n$((Get-ServerLines) -join "`n")" }
  Write-Host "  ok: the server says: $Says"
}

function Test-Icon {
  Write-Host "`n--- Icon"
  Remove-Test
  # The program's exit code, once it has ended.
  function Invoke-Icon([string[]]$Arguments) {
    $more = if ($Arguments) { @{ ArgumentList = $Arguments } } else { @{} }
    $p = Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe" @more -PassThru
    $null = $p.Handle
    if (-not $p.WaitForExit(20000)) { throw "the icon's program doesn't end: $Arguments" }
    return $p.ExitCode
  }

  Install-Works $inProgramFiles
  Wait-Up 'background'
  Wait-Until { @(Get-Icon).Count -eq 1 } 'setup has started the icon' 20
  $icon = @(Get-Icon)[0].ProcessId
  Expect-Same (Invoke-Icon) '0' 'a second one ends at once'
  Expect-Same "$(@(Get-Icon).ProcessId)" "$icon" 'and there is still the one that setup has started'

  # It may join a server on this same PC.
  Stop-ScheduledTask -TaskName 'Vibe Worker'
  Wait-Until { -not (Get-Worker) } 'the worker is stopped'
  [IO.File]::WriteAllText("$settingsDir\test.json", '{ "thisComputer": true }')
  Remove-Item -LiteralPath "$pageDir\page.json"
  Start-ScheduledTask -TaskName 'Vibe Worker'
  Test-Page
  $server = Start-Server
  try {
    Wait-Server 'here'
    Expect-Same (Invoke-Icon '--quit') '0' 'told to quit, all that runs from the folder is gone'
    Expect (-not (Get-Process -Name 'vibe-worker', 'VibeWorkerTray' -ErrorAction SilentlyContinue)) 'the icon, the worker and its copy'
    Wait-Server 'gone stop'

    Start-ScheduledTask -TaskName 'Vibe Worker'
    Wait-Server 'here'
    Expect-Same (Invoke-Icon '--leave') '0' 'the worker has left its server, and that has heard it'
    Wait-Server 'forgotten'
    Expect-Same (Invoke-Icon '--leave') '0' 'without a server there is none to tell'
    Stop-ScheduledTask -TaskName 'Vibe Worker'
    Wait-Until { -not (Get-Worker) } 'the worker is stopped'
    Expect-Same (Invoke-Icon '--leave') '1' 'and without the worker nobody can say so'
  } finally { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
  Uninstall-Works $inProgramFiles
}

# ------------------------------ Modes ------------------------------

# How it runs, as Windows has it: the mode, the person and the account of the task; whether there is that task; what starts the
# icon at sign-in, for everybody and for who is signed in here; and as whom the worker runs. One line.
function Get-Mode {
  $values = Get-ItemProperty -LiteralPath $registryKey
  # (One can end while it is asked.)
  $its = Get-Worker | ForEach-Object { try { Get-ProcessSid $_.Id } catch { 'nobody any more' } }
  return "mode $($values.ServiceMode), $($values.TrayUser), $($values.Account); task: $([bool](Get-WorkerTask)); at sign-in: all $([bool](Get-SignIn 'HKLM')), me $([bool](Get-SignIn 'HKCU')); runs as $its"
}
$inBackground = "mode 1, $me, $LocalService; task: True; at sign-in: all True, me False; runs as $LocalService"
function Get-InTray([bool]$AtSignIn = $true, [string]$RunsAs = $me) { return "mode 0, $me, $LocalService; task: False; at sign-in: all False, me $AtSignIn; runs as $RunsAs" }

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
# Somebody chooses on the page how it is to run. The icon hears of it and has the script do it.
function Switch-Mode([string]$To, [string]$Is) {
  $lines = @(Get-ServerLines).Count
  $p = Start-Server "mode $To"
  $null = $p.Handle
  if (-not $p.WaitForExit(60000) -or $p.ExitCode) { throw "the page doesn't take the choice: $((Get-ServerLines) -join "`n")" }
  try { Wait-Until { (Test-Path -LiteralPath $registryKey) -and (Get-Mode) -eq $Is } "it is switched to $To" 90 } catch { throw "$_`n--- is`n$(Get-Mode)`n--- should be`n$Is" }
  Write-Host "  ok: switched on the page: $Is"
  Wait-Until { @(Get-ServerLines).Count -gt $lines } 'the server hears of the end' 30
  Wait-Server 'here'
  # (What runs in the background is ended by the script, and says none.)
  if ($To -eq 'background') { Expect-Same (@(Get-ServerLines | Select-Object -Skip $lines) -join ', ') 'gone stop, here' 'the tray app has said goodbye first' }
}

function Test-Modes {
  Write-Host "`n--- Modes"
  Remove-Test
  Remove-Item -LiteralPath "$work\server.txt" -ErrorAction SilentlyContinue

  # As whom it runs in the background, by what its cards do as LOCAL SERVICE and as SYSTEM.
  $ast = [Management.Automation.Language.Parser]::ParseFile("$Package\vibe-worker-setup.ps1", [ref]$null, [ref]$null)
  $its = $ast.Find({ $args[0] -is [Management.Automation.Language.FunctionDefinitionAst] -and $args[0].Name -eq 'Select-Account' }, $true)
  $LocalServiceSid = $LocalService
  $SystemSid = $System
  . ([scriptblock]::Create($its.Extent.Text))
  $card = { param([string]$Key, [bool]$Works) [pscustomobject]@{ key = $Key; name = $Key; works = $Works; error = $null } }
  $all = @((& $card 'a' $true), (& $card 'b' $true)); $one = @((& $card 'a' $true), (& $card 'b' $false)); $none = @((& $card 'a' $false), (& $card 'b' $false))
  $table = [ordered]@{
    'no card' = (Select-Account @() @()); 'all work' = (Select-Account $all $all); 'none works' = (Select-Account $none $none)
    'one works in both' = (Select-Account $one $one); 'one works as SYSTEM alone' = (Select-Account $one $all); 'both do' = (Select-Account $none $all)
    'less works as SYSTEM' = (Select-Account $all $none)
  }
  Expect-Same (@($table.Keys | ForEach-Object { "$_`: $($table[$_])" }) -join "`n") (@(
    "no card: $LocalService", "all work: $LocalService", "none works: $LocalService", "one works in both: $LocalService"
    "one works as SYSTEM alone: $System", "both do: $System", "less works as SYSTEM: $LocalService") -join "`n") 'the account by what the cards do'

  # By this the worker knows that setup has given it another account, and tests its cards anew.
  Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination "$work\account.exe"
  $names = @($LocalService, $System | ForEach-Object { Invoke-As $_ "& '$work\account.exe' -p `"require('os').userInfo().username`"" })
  Expect ($names[0] -and $names[1] -and $names[0] -ne $names[1]) "Node has a name for each of the two accounts ($($names -join ', '))"

  # Another administrator starts setup in this session, as a tray app: it is for the one who is signed in.
  Copy-Item -LiteralPath $Setup -Destination "$work\setup.exe"
  net.exe localgroup (Get-LocalGroup -SID $Administrators).Name $second.Name /add | Out-Null
  if ($LASTEXITCODE) { throw "$($second.Name) is no administrator" }
  @"
`$p = Start-Process -FilePath '$work\setup.exe' -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="$work\setup.log" /DIR="$inProgramFiles" /TASKS="tray"' -Verb RunAs -PassThru
`$null = `$p.Handle
`$p.WaitForExit()
[IO.File]::WriteAllText('$work\second.part', "`$(whoami.exe /user /fo csv /nh) `$(`$p.ExitCode)")
[IO.File]::Move('$work\second.part', '$work\second.txt')
"@ | Set-Content -LiteralPath "$work\second.ps1" -Encoding UTF8
  $credential = New-Object Management.Automation.PSCredential $second.Name, (ConvertTo-SecureString $second.Password -AsPlainText -Force)
  Start-Process -FilePath 'powershell.exe' -Credential $credential -LoadUserProfile -WorkingDirectory $work -WindowStyle Hidden `
    -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$work\second.ps1`""
  Wait-Until { Test-Path -LiteralPath "$work\second.txt" } 'setup of the second administrator is done' 240
  $said = Get-Content -Raw -LiteralPath "$work\second.txt"
  Expect ($said -match [regex]::Escape($second.Sid) -and $said -match ' 0$') "a second administrator has set it up ($said)"
  Expect-Same (Get-Mode) (Get-InTray $false '') 'it is a tray app, for the one who is signed in here'

  # The icon of the one who is signed in starts the worker, and gets a ticket for its page.
  # (Setup has started one as that administrator, who isn't the person: it goes first.)
  Wait-Until { @(Get-Icon).Count -eq 1 } 'setup has started an icon' 30
  Expect-Same (Get-ProcessSid @(Get-Icon)[0].ProcessId) $second.Sid 'as the one who has started setup'
  Stop-Icon
  [IO.File]::WriteAllText("$settingsDir\test.json", '{ "thisComputer": true }')
  Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe"
  Wait-Up 'tray'
  Test-Page
  Expect-Same (Get-Mode) (Get-InTray $false) 'the icon has started it, as this person'
  $name = "VibeWorkerTray.Ticket.$([guid]::NewGuid().ToString('N'))"
  $pipe = New-Object IO.Pipes.NamedPipeServerStream $name, 'In', 1, 'Byte', 'Asynchronous'
  try {
    $connected = $pipe.WaitForConnectionAsync()
    $p = Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe" -ArgumentList "--ticket $name" -PassThru
    $null = $p.Handle
    Expect ($connected.Wait(20000)) 'its program answers for a ticket'
    Expect ((New-Object IO.StreamReader $pipe).ReadLine() -match '^http://127\.0\.0\.1:\d+/#ticket=t1\.') 'and makes one'
    Expect ($p.WaitForExit(20000) -and $p.ExitCode -eq 0) 'without a complaint'
  } finally { $pipe.Dispose() }

  $server = Start-Server
  try {
    Wait-Server 'here'
    $who = Get-Who
    Switch-Mode 'background' $inBackground
    Expect-Same (Get-Who) $who 'it is still the same computer, of the same server'
    Expect-Same "$(@(Get-Icon).Count)" '1' 'the icon has stayed'

    # An update doesn't ask how it is to run.
    Install-Works $inProgramFiles @('/FROMUPDATER=1') -AsSystem
    Wait-Until { (Get-Mode) -eq $inBackground } 'updated, it runs in the background again'
    Expect-Same (Get-Mode) $inBackground 'an update leaves it in the background'
    Expect (-not (Get-Icon)) 'and starts no icon'
    Wait-Server 'here'

    Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe"
    Wait-Until { @(Get-Icon).Count -eq 1 } 'there is an icon' 20
    Switch-Mode 'tray' (Get-InTray)
    Expect-Same (Get-Who) $who 'and back: still the same computer, of the same server'
    Expect-Same (Get-List $settingsDir) (New-Wanted @{ $me = 'M' }) 'its settings are for the person now'

    # The worker goes with its icon, also when that is ended hard: and the server hears that it is over.
    Stop-Icon
    Wait-Server 'gone stop'
    Wait-Until { -not (Get-Worker) } 'the worker is gone' 20
    Install-Works $inProgramFiles @('/FROMUPDATER=1') -AsSystem
    Expect-Same (Get-Mode) (Get-InTray $true '') 'an update leaves it a tray app, and where it starts at sign-in'
  } finally { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
  Uninstall-Works $inProgramFiles
}

# ------------------------------ Update ------------------------------

# Where releases come from here: every file in a folder, and a list of what it was asked for.
$releasesCode = @'
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const [folder, asked, said] = process.argv.slice(2);
const server = http.createServer((req, res) => {
  fs.appendFileSync(asked, req.url + '\n');
  const file = path.join(folder, path.normalize(req.url));
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-length': fs.statSync(file).size });
  fs.createReadStream(file).pipe(res);
});
server.listen(0, '127.0.0.1', () => fs.writeFileSync(said, String(server.address().port)));
'@

function Test-Update {
  Write-Host "`n--- Update"
  Remove-Test
  Remove-Item -LiteralPath "$work\server.txt" -ErrorAction SilentlyContinue
  $old, $new = $Setup, $Next | ForEach-Object { [regex]::Match([IO.Path]::GetFileName($_), '^vibe-worker-(.+)-windows-x64-setup\.exe$').Groups[1].Value }
  $none, $wrong = '99.0.1', '99.0.2'
  $updates = "$inProgramFiles\updates"
  function Get-SetupName([string]$Version) { return "vibe-worker-$Version-windows-x64-setup.exe" }
  function Get-Installed { return [string](Get-ItemProperty -LiteralPath $uninstallKey).DisplayVersion }
  function Get-Fetched { return (@(Get-ChildItem -LiteralPath $updates -Force | ForEach-Object { $_.Name } | Sort-Object) -join ', ') }
  # (It isn't there for a moment when it is written anew.)
  function Get-Result { try { $its = Get-Content -Raw -LiteralPath "$updates\result.json" | ConvertFrom-Json } catch { return '' }; return "$($its.ok) $($its.version) $($its.step) $($its.reason)".Trim() }
  function Get-UpdaterState { return [string](Get-ScheduledTask -TaskName $updaterTask).State }
  # What the web server was asked for since the last look.
  function Get-WebAsked { if (Test-Path -LiteralPath "$work\asked-for.txt") { [IO.File]::ReadAllText("$work\asked-for.txt").Trim() -replace '\n', ', '; [IO.File]::Delete("$work\asked-for.txt") } }
  # Starts the task as an account, with or without a request, and waits until it is over.
  function Start-Updater($Who, [string]$Request) {
    $before = (Get-ScheduledTaskInfo -TaskName $updaterTask).LastRunTime
    $write = if ($Request) { "[IO.File]::WriteAllText('$settingsDir\update-request.json', '$Request')" }
    Expect-Same (Invoke-As $Who "$write`nAttempt 'start the task that updates' { schtasks.exe /Run /TN '$updaterTask'; if (`$LASTEXITCODE) { throw } }") 'yes start the task that updates' "asked for $(if ($Request) { $Request } else { 'nothing' })"
    Wait-Until { (Get-ScheduledTaskInfo -TaskName $updaterTask).LastRunTime -ne $before } 'the task runs' 30
  }
  function Wait-Updater([int]$Seconds = 60) { Wait-Until { (Get-UpdaterState) -eq 'Ready' } 'the task that updates is done' $Seconds }
  function Ask([string]$Version, [string]$Step) { return (ConvertTo-Json ([ordered]@{ version = $Version; step = $Step }) -Compress) }
  # Every file of the program, and what is in it. (Not what only this PC has: the uninstaller's list, and what came of updates.)
  function Get-Files {
    return (@(Get-ChildItem -LiteralPath $inProgramFiles -Recurse -File -Force | Where-Object { $_.Name -notlike 'unins*' -and $_.DirectoryName -ne $updates } |
      ForEach-Object { "$($_.FullName.Substring($inProgramFiles.Length)) $((Get-FileHash -LiteralPath $_.FullName).Hash)" } | Sort-Object) -join "`n")
  }
  # Who may start the task, and that everybody may see how it is: by that the icon knows when it can come back.
  function Get-UpdaterAttempts($Who) {
    return Invoke-As $Who @"
`$tasks = New-Object -ComObject Schedule.Service
`$tasks.Connect()
Attempt 'see how it is' { if (`$tasks.GetFolder('\').GetTask('$updaterTask').State -ne 3) { throw } }
Attempt 'change it' { `$tasks.GetFolder('\').GetTask('$updaterTask').SetSecurityDescriptor('D:(A;;FA;;;WD)', 0) }
Attempt 'start it' { `$tasks.GetFolder('\').GetTask('$updaterTask').Run(`$null) }
"@
  }

  # The releases: the next version, and one whose file isn't what its list says. (That one would leave a note if it ran.)
  $releases = "$work\releases"
  New-Item -ItemType Directory -Path "$releases\v$new", "$releases\v$wrong" -Force | Out-Null
  Copy-Item -LiteralPath $Next -Destination "$releases\v$new\$(Get-SetupName $new)"
  [IO.File]::WriteAllText("$releases\v$new\SHA256SUMS.txt", "$('0' * 64)  vibe-$new-windows-x64-setup.exe`n$((Get-FileHash -LiteralPath $Next).Hash.ToLowerInvariant())  $(Get-SetupName $new)`n")
  Copy-Item -LiteralPath "$work\VibeWorkerTray.exe" -Destination "$releases\v$wrong\$(Get-SetupName $wrong)"
  [IO.File]::WriteAllText("$releases\v$wrong\SHA256SUMS.txt", "$('0' * 64)  $(Get-SetupName $wrong)`n")
  Set-Content -LiteralPath "$work\releases.mjs" -Value $releasesCode -Encoding ASCII
  $web = Start-Process -FilePath 'node.exe' -ArgumentList "`"$work\releases.mjs`" `"$releases`" `"$work\asked-for.txt`" `"$work\web.txt`"" -WindowStyle Hidden -PassThru
  $server = $null
  try {
    Wait-Until { (Test-Path -LiteralPath "$work\web.txt") -and [IO.File]::ReadAllText("$work\web.txt") } 'the web server runs' 20
    $base = "http://127.0.0.1:$([IO.File]::ReadAllText("$work\web.txt"))"

    Install-Works $inProgramFiles
    Wait-Up 'background'
    Set-ItemProperty -LiteralPath $registryKey -Name 'UpdateBase' -Value $base
    $task = Get-ScheduledTask -TaskName $updaterTask
    Expect ($task.Principal.UserId -in 'SYSTEM', $System -and $task.Triggers[0].CimClass.CimClassName -eq 'MSFT_TaskBootTrigger' -and $task.Settings.ExecutionTimeLimit -eq 'PT1H') 'the task that updates is SYSTEM''s, starts with Windows, too, and has an hour'

    # Nothing newer is asked for: nothing happens at all.
    foreach ($request in '', (Ask $old 'fetch'), (Ask '0.0.1' 'fetch'), (Ask "$new & more" 'fetch'), (Ask $new 'remove'), 'no request') {
      Start-Updater $LocalService $request
      Wait-Updater
      Expect (-not (Test-Path -LiteralPath $updates) -and -not (Test-Path -LiteralPath "$settingsDir\update-request.json") -and -not (Get-WebAsked)) 'and nothing has happened'
    }

    # What goes wrong while it is fetched.
    $running = @(Get-Worker)[0].Id
    Start-Updater $LocalService (Ask $none 'fetch')
    Wait-Updater
    Expect-Same (Get-Result) "False $none fetch gone" 'there is no such release'
    Expect-Same (Get-WebAsked) "/v$none/SHA256SUMS.txt" 'that is where it has looked'
    Set-ItemProperty -LiteralPath $registryKey -Name 'UpdateBase' -Value 'http://127.0.0.1:1'
    Start-Updater $LocalService (Ask $new 'fetch')
    Wait-Updater
    Expect-Same (Get-Result) "False $new fetch offline" 'nobody answers'
    Set-ItemProperty -LiteralPath $registryKey -Name 'UpdateBase' -Value $base
    Get-Asked | Out-Null
    Start-Updater $LocalService (Ask $wrong 'fetch')
    Wait-Updater
    Expect-Same (Get-Result) "False $wrong fetch checksum" 'the file is another one than its release says'
    Expect-Same (Get-Fetched) 'result.json' 'and is gone'
    Start-Updater $LocalService (Ask $wrong 'install')
    Wait-Updater
    Expect-Same (Get-Result) "False $wrong install checksum" 'nor can it be installed'
    Expect (-not (Get-Asked)) 'it has not run'

    # Fetched, and then changed before it is installed.
    Get-WebAsked | Out-Null
    Start-Updater $LocalService (Ask $new 'fetch')
    Wait-Updater 180
    Expect-Same (Get-Result) "True $new fetch" 'the next version is fetched'
    Expect-Same (Get-WebAsked) "/v$new/SHA256SUMS.txt, /v$new/$(Get-SetupName $new)" 'both files of it'
    Expect-Same (Get-Fetched) "fetched.json, result.json, $(Get-SetupName $new)" 'and is there'
    Expect-Same (Get-UpdaterAttempts $other) "yes see how it is`nno change it`nno start it" 'a second account may only see how the task is'
    Expect-Same (Invoke-As $other "Attempt 'read the result' { [IO.File]::ReadAllText('$updates\result.json') }`nAttempt 'write one' { [IO.File]::WriteAllText('$updates\result.json', 'x') }`nAttempt 'change what is fetched' { [IO.File]::Open('$updates\$(Get-SetupName $new)', 'Open', 'Write').Close() }") "yes read the result`nno write one`nno change what is fetched" 'nor change what is fetched'
    $file = [IO.File]::Open("$updates\$(Get-SetupName $new)", 'Append')
    try { $file.WriteByte(0) } finally { $file.Dispose() }
    Start-Updater $LocalService (Ask $new 'install')
    Wait-Updater
    Expect-Same (Get-Result) "False $new install checksum" 'changed since then it is not installed'
    Expect-Same "$(Get-Fetched) $(Get-Installed) $(@(Get-Worker).Id)" "result.json $old $running" 'it is gone, and the worker has gone on all the time'

    # All of it, by the word of its server: paused here, as it stays.
    Stop-ScheduledTask -TaskName 'Vibe Worker'
    Wait-Until { -not (Get-Worker) } 'the worker is stopped'
    [IO.File]::WriteAllText("$settingsDir\test.json", '{ "thisComputer": true }')
    Remove-Item -LiteralPath "$pageDir\page.json"
    Start-ScheduledTask -TaskName 'Vibe Worker'
    Test-Page
    function Get-Page { return "http://127.0.0.1:$((Get-Content -Raw -LiteralPath "$pageDir\page.json" | ConvertFrom-Json).port)" }
    $page = Get-Page
    $server = Start-Server
    Wait-Server 'here'
    Invoke-WebRequest -UseBasicParsing "$page/local/pause" -Method Post -Headers @{ Origin = $page } -ContentType 'text/plain' -Body '{"on":true}' -TimeoutSec 5 | Out-Null
    Wait-Until { (Invoke-RestMethod "$page/local/state" -TimeoutSec 5).status.paused } 'it is paused' 10
    Wait-Until { @(Get-Icon).Count -eq 1 } 'there is an icon' 20
    Expect-Same (Get-Mode) $inBackground 'it runs in the background'
    $who = Get-Who
    $key = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$keyDir\page.key"))
    $icon = @(Get-Icon)[0].ProcessId
    $lines = @(Get-ServerLines).Count
    Tell-Server @{ version = $new }
    Start-Sleep -Seconds 2
    Wait-Until { @(Get-ServerLines).Count -gt $lines } 'the server is back as the next version' 60
    Wait-Server 'here'
    # (The last one has failed, and that was just now. Only somebody who presses it has it tried again.)
    Tell-Server @{ tell = @{ type = 'update'; version = $new; install = $false; byHand = $true } }
    Wait-Until { (Get-Result) -eq "True $new fetch" } 'it is fetched' 180
    Wait-Updater
    Expect-Same "$(Get-Installed) $(@(Get-ServerLines)[-1])" "$old here" 'the worker has started the task, and is still the old one'
    $lines = @(Get-ServerLines).Count
    Start-Sleep -Seconds 3
    Tell-Server @{ tell = @{ type = 'update'; version = $new; install = $true } }
    Wait-Until { @(Get-ServerLines).Count -ge $lines + 2 } 'the worker goes and comes back' 180
    Expect-Same (@(Get-ServerLines | Select-Object -Skip $lines) -join ', ') 'gone update, here' 'it has said goodbye for the update, and is back'
    Wait-Updater 120
    Expect-Same "$(Get-Result), $(Get-Installed)" "True $new install, $new" 'the next version is installed'
    Expect-Same (Get-Fetched) 'result.json, setup.log' 'and what was fetched for it is gone'
    Expect-Same (Get-Mode) $inBackground 'it runs as before'
    Expect-Same (Get-Who) $who 'as the same computer, of the same server'
    Expect-Same ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$keyDir\page.key"))) $key 'the page has the same key'
    Wait-Until { try { (Invoke-RestMethod "$(Get-Page)/local/state" -TimeoutSec 5).status.paused } catch { $false } } 'it is still paused' 20
    Write-Host '  ok: and it is still paused'
    Wait-Until { @(Get-Icon).Count -eq 1 -and @(Get-Icon)[0].ProcessId -ne $icon } 'the icon is back' 60
    Expect-Same (Get-ProcessSid @(Get-Icon)[0].ProcessId) $me 'a new icon, of the one who is signed in'
    $files = Get-Files

    # Setup breaks off each time after its first files, for something else has the next one open. The new program runs beside older
    # files then, and is of its server's version, which asks it for nothing. So it says itself that this has failed, and is asked by hand.
    Install-Works $inProgramFiles
    Expect (-not (Test-Path -LiteralPath "$updates\result.json")) 'installed by hand, what came of an update before counts no more'
    Wait-Up 'background'
    Wait-Server 'here'
    Expect ((Get-Files) -ne $files -and (Get-Installed) -eq $old) 'the old version is here again'
    function Get-Told { return [string](Get-ItemProperty -LiteralPath $keptKey -ErrorAction SilentlyContinue).Told }
    Wait-Until { -not (Get-Told) } 'nobody is told of anything' 30
    Tell-Server @{ tell = @{ type = 'update'; version = $new; install = $false } }
    Wait-Until { (Get-Result) -eq "True $new fetch" } 'it is fetched' 180
    Wait-Updater
    Start-Sleep -Seconds 3
    $held = [IO.File]::Open("$inProgramFiles\ffmpeg.exe", 'Open', 'Read', 'Read')
    try {
      Tell-Server @{ tell = @{ type = 'update'; version = $new; install = $true } }
      Wait-Until { (Get-Result) -eq "False $new install setup" } 'setup has broken off each time' 240
      Wait-Updater
      $its = Get-Content -Raw -LiteralPath "$updates\result.json" | ConvertFrom-Json
      Expect ($its.message -match 'runs: 3') "it was run again before that ($($its.message))"
      Expect-Same "$(Get-Installed) $($its.installed)" "$old $old" 'Windows lists the old version'
      Expect-Same (Get-Fetched) "installing.json, result.json, setup.log, $(Get-SetupName $new)" 'and all is there to go on with'
      Wait-Until { try { (Invoke-RestMethod "$(Get-Page)/local/state" -TimeoutSec 5).status.update.failed } catch { $false } } 'its page says that it has failed' 60
      $state = Invoke-RestMethod "$(Get-Page)/local/state" -TimeoutSec 5
      Expect-Same "$($state.version), to $($state.status.update.to)" "$new, to $new" 'and the program that says so is the new one'
      Wait-Until { (Get-Told) -eq 'update' } 'and the icon tells the person' 60
      Write-Host '  ok: the icon has told the person'
    } finally { $held.Dispose() }
    Wait-Server 'here'
    $lines = @(Get-ServerLines).Count
    Tell-Server @{ tell = @{ type = 'update'; version = $new; install = $false; byHand = $true } }
    Wait-Until { (Get-Result) -eq "True $new install" } 'tried again by hand it is installed to its end' 180
    Wait-Updater
    Wait-Until { @(Get-ServerLines).Count -ge $lines + 2 } 'the worker is back' 60
    Expect-Same (@(Get-ServerLines | Select-Object -Skip $lines) -join ', ') 'gone update, here' 'by hand it goes on, with a goodbye before'
    Expect-Same "$(Get-Installed) $(Get-Fetched)" "$new result.json, setup.log" 'Windows lists the new version'
    Expect-Same (Get-Files) $files 'and every file is of that one'
    Wait-Until { try { $s = Invoke-RestMethod "$(Get-Page)/local/state" -TimeoutSec 5; $s.status -and -not $s.status.update } catch { $false } } 'the page says nothing more of it' 20
    Stop-Process -Id $server.Id -Force

    # The PC goes off when the first file of the new version is there. At the next start of Windows that is finished. Just then
    # somebody signs in, and an icon starts from the folder that setup is copying into.
    Install-Works $inProgramFiles
    Wait-Up 'background'
    Expect ((Get-Files) -ne $files -and (Get-Installed) -eq $old) 'the old version is here again'
    Start-Updater $LocalService (Ask $new 'fetch')
    Wait-Updater 180
    $first = (Get-Item -LiteralPath "$inProgramFiles\vibe-worker.exe").LastWriteTimeUtc
    Start-Updater $LocalService (Ask $new 'install')
    Wait-Until { (Get-Item -LiteralPath "$inProgramFiles\vibe-worker.exe" -ErrorAction SilentlyContinue).LastWriteTimeUtc -notin $null, $first } 'the first file is exchanged' 90
    Stop-ScheduledTask -TaskName $updaterTask
    Stop-Setup
    Wait-Until { (Get-UpdaterState) -eq 'Ready' -and -not (Get-Process | Where-Object { $_.ProcessName -like 'vibe-worker-*-setup*' }) } 'all of it is ended' 20
    Expect-Same "$(Get-Installed) $(@(Get-Worker).Count)" "$old 0" 'broken off: Windows knows the old version, and nothing runs'
    Expect ((Get-Files) -ne $files -and (Get-Fetched) -match 'installing\.json') 'the files are of both versions, and what was being installed is written down'
    Remove-Item -LiteralPath "$updates\setup.log"
    Start-ScheduledTask -TaskName $updaterTask
    Wait-Until { (Get-LogText "$updates\setup.log") -match '(?s)vibe-worker-setup\.ps1 -Stop .*?It ended with 0\.' } 'setup has ended what runs' 60
    Start-Process -FilePath "$inProgramFiles\VibeWorkerTray.exe"
    Wait-Until { (Get-Result) -eq "True $new install" } 'it is installed to its end' 180
    Wait-Updater
    # (Without that the icon would have come too late, and nothing would be tried here.)
    $its = Get-Content -Raw -LiteralPath "$updates\result.json" | ConvertFrom-Json
    Expect ($its.message -match 'runs of setup: [23]\)') "the icon was in the way, and setup was run again ($($its.message))"
    Expect-Same "$(Get-Installed) $(Get-Fetched)" "$new result.json, setup.log" 'Windows knows the new version'
    Expect-Same (Get-Files) $files 'and every file is of that one'
    Wait-Up 'background'
    Expect-Same (Get-Mode) $inBackground 'in the background, as before'

    # As a tray app the worker's account is a person, and only that one may start the task.
    Setup-Works $inProgramFiles @('-Mode', 'tray', '-Person', $theirPerson.Sid)
    Expect-Same (Get-UpdaterAttempts $theirPerson) "yes see how it is`nno change it`nyes start it" 'as a tray app its person may start the task'
    Wait-Updater
    foreach ($who in $LocalService, $other) { Expect-Same (Get-UpdaterAttempts $who) "yes see how it is`nno change it`nno start it" 'and nobody else' }
    Stop-Icon
    Install-Works $inProgramFiles @('/TASKS="tray,tray\autostart"')
    Wait-Until { (Get-Mode) -eq (Get-InTray) } 'the old version is a tray app for the one who is signed in here' 60
    $icon = @(Get-Icon)[0].ProcessId
    foreach ($step in 'fetch', 'install') {
      [IO.File]::WriteAllText("$settingsDir\update-request.json", (Ask $new $step))
      Start-ScheduledTask -TaskName $updaterTask
      Wait-Until { (Get-Result) -eq "True $new $step" } "the $step is done" 180
      Wait-Updater
    }
    Expect-Same (Get-Installed) $new 'updated as a tray app'
    Wait-Until { @(Get-Icon).Count -eq 1 -and @(Get-Icon)[0].ProcessId -ne $icon -and (Get-Mode) -eq (Get-InTray) } 'the icon is back, and has started the worker' 60
    Expect-Same (Get-Mode) (Get-InTray) 'it is a tray app of the same person, and starts at sign-in as before'
    Uninstall-Works $inProgramFiles
  } catch {
    Write-Host "--- the task that updates: $(try { "$(Get-UpdaterState), $(Get-Fetched)`n$([IO.File]::ReadAllText("$updates\result.json"))" } catch { $_ })"
    Write-Host "--- what the server says`n$((Get-ServerLines) -join "`n")"
    if (Test-Path -LiteralPath "$updates\setup.log") { Copy-Item -LiteralPath "$updates\setup.log" -Destination "$work\setup.log" -Force }
    throw
  } finally {
    Stop-Process -Id (@($web.Id) + @($server | ForEach-Object { $_.Id })) -Force -ErrorAction SilentlyContinue
  }
}

# ------------------------------ all of it ------------------------------

New-Item -ItemType Directory -Force $work | Out-Null
icacls.exe $work /grant '*S-1-1-0:(OI)(CI)M' | Out-Null
# (The worker starts the icon's program too, with --watch, and that is no icon.)
Add-Type -OutputAssembly "$work\VibeWorkerTray.exe" -OutputType ConsoleApplication -TypeDefinition @"
public static class Icon { public static void Main(string[] asked) { if (asked.Length == 0 || asked[0] != "--watch") System.IO.File.WriteAllText(@"$work\asked.txt", string.Join(" ", asked)); } }
"@
$other = New-Account 'vibeother'
$theirPerson = New-Account 'vibeperson'
$second = New-Account 'vibesecond'
try {
  if ($Part -contains 'Fresh') {
    if (-not $Short) { Test-Fresh $inProgramFiles 'background' '' }
    Test-Fresh $inProgramFiles 'tray' $theirPerson.Sid
    Test-Fresh $onDrive 'background' $theirPerson.Sid
    if (-not $Short) { Test-Fresh $onDrive 'tray' $theirPerson.Sid }
  }
  if ($Part -contains 'Refusals') { Test-Refusals }
  if ($Part -contains 'Uninstall') { Test-Uninstall }
  if ($Part -contains 'Icon') { Test-Icon }
  if ($Part -contains 'Modes') { Test-Modes }
  if ($Part -contains 'Update') { Test-Update }
  Write-Host "`nAll as it should be: $($Part -join ', ')$(if ($Short) { ', in short' })."
} catch {
  Write-Host "`n$($_.Exception.Message)`n$($_.ScriptStackTrace)"
  Write-Host "--- what runs`n$(Get-Process -Name 'vibe-worker', 'ffmpeg' -ErrorAction SilentlyContinue | Format-Table Id, Path -AutoSize | Out-String)"
  Write-Host "--- its task`n$(Get-WorkerTask | Get-ScheduledTaskInfo | Format-List LastRunTime, LastTaskResult | Out-String)"
  Write-Host "--- its log`n$(Get-LogText)"
  Write-Host "--- setup's log`n$(Get-SetupLog)"
  Write-Host "--- what the worker wrote to the icon`n$(Get-Content -Raw -LiteralPath "$logsDir\worker-console.log" -ErrorAction SilentlyContinue)"
  exit 1
} finally {
  Remove-Test
  foreach ($name in 'vibeother', 'vibeperson', 'vibesecond') { net.exe user $name /delete | Out-Null }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
