<#
  Tries Vibe Worker's setup on a real Windows: who may open which of its folders, as which account it runs, what is refused.
  For GitHub's Windows machine (.github/workflows/worker-app.yml), or one that nobody needs: it makes two accounts, installs
  and removes Vibe Worker, and takes C:\Games for itself. As administrator, in Windows PowerShell 5.1.

    scripts\worker-setup-test.ps1 -Package release\.worker-app-windows-x64 [-Part Fresh, Refusals]

  Rights are tried by accounts that have none of an administrator's, through tasks, and always beside something that must work:
  git's bash switches on privileges for all that is started from it, by which files can be opened whatever their folder says.
#>
param(
  [Parameter(Mandatory = $true)][string]$Package,
  [ValidateSet('Fresh', 'Refusals')][string[]]$Part = @('Fresh', 'Refusals')
)
$ErrorActionPreference = 'Stop'
$Package = (Resolve-Path -LiteralPath $Package).ProviderPath
$settingsDir = Join-Path $env:ProgramData 'Vibe Worker'
$pageDir = Join-Path $env:ProgramData 'Vibe Worker Page'
$keyDir = Join-Path $pageDir 'key'
$logsDir = Join-Path $pageDir 'logs'
$registryKey = 'HKLM:\SOFTWARE\Vibe Worker'
$inProgramFiles = Join-Path $env:ProgramFiles 'Vibe Worker'
$inGames = 'C:\Games\Vibe Worker'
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
function Invoke-As($Who, [string]$Code) {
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
  Wait-Until { Test-Path -LiteralPath $said } "$(if ($Who -is [string]) { $Who } else { $Who.Name }) says something" 90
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

function Get-Worker { return @(Get-Process -Name 'vibe-worker' -ErrorAction SilentlyContinue) }
function Get-ProcessSid([int]$Id) { return (Invoke-CimMethod -InputObject (Get-CimInstance Win32_Process -Filter "ProcessId=$Id") -MethodName GetOwnerSid).Sid }
function Get-WorkerTask { return Get-ScheduledTask -TaskName 'Vibe Worker' -ErrorAction SilentlyContinue }
function Get-LogText {
  $file = Join-Path $logsDir 'vibe.log'
  if (-not (Test-Path -LiteralPath $file)) { return '' }
  $stream = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite, Delete')
  try { return (New-Object IO.StreamReader $stream).ReadToEnd() } finally { $stream.Dispose() }
}
function Wait-Up([string]$How) {
  Wait-Until { @(Get-Worker).Count -eq 1 -and (Get-LogText) -match "runs in the $How" } "Vibe Worker is up in the $How"
  Write-Host "  ok: it is up, in the $How"
}

function Remove-Test {
  foreach ($task in 'Vibe Worker', 'Vibe Worker test', 'Vibe Worker test tray') {
    if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $task -Confirm:$false }
  }
  Get-Process -Name 'vibe-worker', 'ffmpeg' -ErrorAction SilentlyContinue | Stop-Process -Force
  Get-Worker | ForEach-Object { $_.WaitForExit(10000) | Out-Null }
  foreach ($dir in 'C:\Games', $inProgramFiles, "$inProgramFiles 2", $settingsDir, $pageDir) { if (Test-Path -LiteralPath $dir) { cmd.exe /c rmdir /s /q "$dir" } }
  Get-ChildItem -LiteralPath $env:ProgramData -Filter 'Vibe Worker*(before *' -Force | ForEach-Object { cmd.exe /c rmdir /s /q "$($_.FullName)" }
  if (Test-Path -LiteralPath $registryKey) { Remove-Item -LiteralPath $registryKey -Recurse }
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

function Test-Fresh([string]$App, [string]$Mode, [string]$Who) {
  Write-Host "`n--- Fresh: $App, $Mode"
  Remove-Test
  if ($App -eq $inGames) {
    New-Item -ItemType Directory -Force (Split-Path $App) | Out-Null
    Invoke-As $other "New-Item -ItemType Directory '$App' | Out-Null; Set-Content '$App\theirs.txt' 'theirs'" | Out-Null
    Expect ((Get-Acl -LiteralPath $App).GetOwner($sidType).Value -eq $other.Sid) 'the second account has made that folder, with a file in it'
  }
  $before = if (Test-Path -LiteralPath $App) { Get-List $App }
  Setup-Works $Package @('-Check', '-AppDir', $App, '-Mode', $Mode)
  Expect-Same $(if (Test-Path -LiteralPath $App) { Get-List $App }) "$before" 'looking changes nothing'
  Expect (-not (Test-Path -LiteralPath $settingsDir)) 'and makes nothing'

  New-Item -ItemType Directory -Force $App | Out-Null
  Copy-Item -Path "$Package\*" -Destination $App -Recurse -Force
  Setup-Works $App (@('-Mode', $Mode) + @(if ($Who) { '-Person', $Who }))
  $person = if ($Who) { $Who } else { $me }
  $account = if ($Mode -eq 'tray') { $person } else { $LocalService }

  $values = Get-ItemProperty -LiteralPath $registryKey
  Expect-Same "$($values.ServiceMode) $($values.TrayUser) $($values.Account)" "$([int]($Mode -eq 'background')) $person $LocalService" 'the registry has the mode, the person and the account of the task'

  # Its folders, each with its owner and the whole list.
  Expect-Same (Get-List $settingsDir) (New-Wanted @{ $account = 'M' }) 'the settings are for the account it runs as'
  Expect-Same (Get-List $pageDir) (New-Wanted @{ $account = 'M'; $Users = 'R' }) "the page's folder can be read by everybody"
  Expect-Same (Get-List $keyDir) (New-Wanted $(if ($account -eq $person) { @{ $person = 'R' } } else { @{ $account = 'R'; $person = 'R' } })) 'the key can only be read, by the account it runs as and the person'
  Expect-Same (Get-List $logsDir) (New-Wanted $(if ($account -eq $person) { @{ $person = 'M' } } else { @{ $account = 'M'; $person = 'R' } })) 'the logs can be read by the person'
  $key = [IO.File]::ReadAllBytes("$keyDir\page.key")
  Expect ($key.Length -eq 32 -and @($key | Sort-Object -Unique).Count -gt 10) 'the key has 32 bytes of chance'
  if ($App -eq $inGames) {
    Expect-Same (Get-List $App) (New-Wanted @{ $Users = 'R' }) 'the program folder is locked'
    foreach ($file in Get-Everything $App) { if ((Get-List $file) -ne (New-Wanted @{ $Users = 'R' } -FromAbove)) { throw "$file is not locked:`n$(Get-List $file)" } }
    Expect ((Get-Everything $App) -contains "$App\theirs.txt") 'and so is everything in it, also what was there before'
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

  # What it runs as.
  if ($Mode -eq 'background') {
    $task = Get-WorkerTask
    $s = $task.Settings
    $starts = @($task.Triggers | ForEach-Object { "$($_.CimClass.CimClassName) $($_.Repetition.Interval)".Trim() } | Sort-Object) -join ', '
    Expect-Same "$starts; $($s.MultipleInstances); limit $($s.ExecutionTimeLimit); not on batteries: $($s.DisallowStartIfOnBatteries) $($s.StopIfGoingOnBatteries); priority $($s.Priority); $($task.Principal.RunLevel)" `
      'MSFT_TaskBootTrigger, MSFT_TaskTimeTrigger PT5M; IgnoreNew; limit PT0S; not on batteries: False False; priority 4; Limited' 'the task is as it should be'
  } else {
    Expect (-not (Get-WorkerTask)) 'there is no task'
    Start-As $theirPerson 'Vibe Worker test tray' "$App\vibe-worker.exe" '--tray'
  }
  Wait-Up $(if ($Mode -eq 'tray') { 'tray' } else { 'background' })
  $worker = @(Get-Worker)[0]
  Expect-Same "$(Get-ProcessSid $worker.Id) $($worker.PriorityClass)" "$account Normal" 'it runs as that account, at normal priority'

  # What each account can do. The place of the page is written by the one it runs as (until the program does that itself).
  $itself = if ($Mode -eq 'tray') { $theirPerson } else { $LocalService }
  Expect-Same (Invoke-As $itself @"
Attempt 'say where the page is' { [IO.File]::WriteAllText('$pageDir\page.json', '{ "port": 8485, "startId": "test" }') }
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
  $films = '-hide_banner -loglevel error -re -f lavfi -i testsrc -f null -'
  $converter = Start-Process "$App\ffmpeg.exe" -ArgumentList $films -PassThru -WindowStyle Hidden
  $another = Start-Process "$inProgramFiles 2\ffmpeg.exe" -ArgumentList $films -PassThru -WindowStyle Hidden
  Setup-Works $App @('-Stop', '-AppDir', $App)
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
  if ($Mode -eq 'background') { Wait-Until { @(Get-Worker).Count -eq 1 } 'it runs again' }

  Setup-Works $App @('-Uninstall')
  Expect (-not (Get-WorkerTask) -and -not (Get-Worker) -and -not (Test-Path -LiteralPath $registryKey) -and -not (Test-Path -LiteralPath $pageDir)) 'uninstalled: no task, no program, nothing in the registry, no page'
  Expect (Test-Path -LiteralPath "$settingsDir\worker.db") 'the settings stay'
  New-Item -ItemType Directory -Force "$work\elsewhere" | Out-Null
  Set-Content "$work\elsewhere\film.txt" 'theirs'
  cmd.exe /c mklink /J "$settingsDir\link" "$work\elsewhere" | Out-Null
  Setup-Works $App @('-Uninstall', '-RemoveData')
  Expect (-not (Test-Path -LiteralPath $settingsDir)) 'unless they are to go as well'
  Expect (Test-Path -LiteralPath "$work\elsewhere\film.txt") 'and then only what is really in there'
}

# ------------------------------ Refusals ------------------------------

function Test-Refusals {
  Write-Host "`n--- Refusals"
  Remove-Test
  New-Item -ItemType Directory -Force $inProgramFiles | Out-Null
  Copy-Item -Path "$Package\*" -Destination $inProgramFiles -Recurse
  Setup-Works $inProgramFiles @('-Mode', 'background')
  Wait-Up 'background'
  $running = @(Get-Worker)[0].Id

  # Folders to choose from. "program" and "data" are those of a Vibe server.
  $games = 'C:\Games'
  New-Item -ItemType Directory -Force "$games\server\program\web", "$games\server\data\cache", "$games\linked", "$games\elsewhere", "$games\free" | Out-Null
  Set-Content "$games\server\program\vibe.exe" 'x'
  Set-Content "$games\server\data\vibe.db" 'x'
  cmd.exe /c mklink /J "$games\linked\link" "$games\elsewhere" | Out-Null
  cmd.exe /c mklink /J "$games\link" "$games\elsewhere" | Out-Null
  $drive = "$work\drive.vhd"
  Remove-Item -LiteralPath $drive -Force -ErrorAction SilentlyContinue
  @("create vdisk file=`"$drive`" maximum=64 type=fixed", 'attach vdisk', 'create partition primary', 'format fs=exfat quick', 'assign letter=V') -join "`r`n" | Set-Content "$work\drive.txt" -Encoding ASCII
  $made = diskpart.exe /s "$work\drive.txt" | Out-String
  if (-not (Test-Path 'V:\')) { throw "no drive with exFAT: $made" }

  # Everything that is there, with whose it is and who may do what.
  $state = { @($games) + (Get-Everything $games) + @($settingsDir, $pageDir, $inProgramFiles) | ForEach-Object { "$_`n$(Get-List $_)" } | Out-String }
  $before = & $state
  function Expect-Refused([string]$Dir, [string]$Why, [string]$What) {
    $r = Setup $Package @('-Check', '-AppDir', $Dir)
    if ($r.Code -ne 1 -or $r.Said -notmatch $Why -or $r.Said -match "`n") { throw "$What, $Dir, should be refused with one sentence ($Why), and ended with $($r.Code):`n$($r.Said)" }
    Write-Host "  ok: refused: $What ($($r.Said))"
  }
  try {
    Expect-Refused 'C:\' 'whole drive' 'a whole drive'
    Expect-Refused $env:ProgramFiles 'not a folder of Vibe' 'the folder of all programs'
    Expect-Refused $settingsDir 'data folder' 'its own settings'
    Expect-Refused "$pageDir\program" 'data folder' "a folder in the page's"
    Expect-Refused "$games\linked" 'link to another place' 'a folder with a link in it'
    Expect-Refused "$games\link" 'link to another place' 'a link'
    foreach ($its in 'program', 'data') {
      Expect-Refused "$games\server\$its" 'Vibe server is in it' "the $its folder of a server"
      Expect-Refused "$games\server\$its\Vibe Worker" 'lies in the folder of a Vibe server' "one that would lie in a server's $its folder"
    }
    Expect-Refused "$games\server\program\web" 'lies in the folder of a Vibe server' "one that lies in a server's program folder"
    Expect-Refused "$games\server" 'Vibe server is in it' 'one that a server lies in'
    Expect-Refused 'V:\Vibe Worker' 'NTFS' "one on a drive that knows no rights"
    Expect (-not (Get-ChildItem 'V:\' -Force | Where-Object { $_.Name -like '*vibe*' })) 'nothing is left there'
    Expect-Same (& $state) $before 'nothing about any of these folders is changed'
    Setup-Works $Package @('-Check', '-AppDir', "$games\free")
    Setup-Works $Package @('-Check', '-AppDir', "$games\not\there\yet")
    Expect-Same (& $state) $before 'and nothing about one that can be used'

    # -Mode looks as well, before it stops anything.
    Copy-Item -Path "$Package\*.ps1" -Destination "$games\server\program"
    $r = Setup "$games\server\program" @('-Mode', 'background')
    Expect ($r.Code -eq 1 -and $r.Said -match 'Vibe server') "installing into a server's folder is refused, too"
    Expect-Same "$(@(Get-Worker).Id)" "$running" 'the worker that was there before has been running all the time'
  } finally {
    'select vdisk file="{0}"{1}detach vdisk' -f $drive, "`r`n" | Set-Content "$work\drive.txt" -Encoding ASCII
    diskpart.exe /s "$work\drive.txt" | Out-Null
    Remove-Item -LiteralPath $drive -Force
  }

  # Tray mode needs a person. SYSTEM has nobody at its screen; the one from the last time counts.
  $asSystem = { Invoke-As $System "`$said = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File '$Package\vibe-worker-setup.ps1' -Check -AppDir '$inProgramFiles' -Mode $($args[0]); `"`$LASTEXITCODE `$said`".Trim()" }
  Expect-Same (& $asSystem 'tray') '0' 'as a tray app for the person from the last time, when nobody is signed in'
  Remove-ItemProperty -LiteralPath $registryKey -Name 'TrayUser'
  Expect ((& $asSystem 'tray') -match '^1 As a tray app .* nobody is signed in') 'as a tray app for nobody it is refused'
  Expect-Same (& $asSystem 'background') '0' 'in the background it needs nobody'
  Setup-Works $inProgramFiles @('-Uninstall', '-RemoveData')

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

# ------------------------------ all of it ------------------------------

New-Item -ItemType Directory -Force $work | Out-Null
icacls.exe $work /grant '*S-1-1-0:(OI)(CI)M' | Out-Null
$other = New-Account 'vibeother'
$theirPerson = New-Account 'vibeperson'
try {
  if ($Part -contains 'Fresh') {
    Test-Fresh $inProgramFiles 'background' ''
    Test-Fresh $inProgramFiles 'tray' $theirPerson.Sid
    Test-Fresh $inGames 'background' $theirPerson.Sid
    Test-Fresh $inGames 'tray' $theirPerson.Sid
  }
  if ($Part -contains 'Refusals') { Test-Refusals }
  Write-Host "`nAll as it should be: $($Part -join ', ')."
} catch {
  Write-Host "`n$($_.Exception.Message)`n$($_.ScriptStackTrace)"
  Write-Host "--- what runs`n$(Get-Process -Name 'vibe-worker', 'ffmpeg' -ErrorAction SilentlyContinue | Format-Table Id, Path -AutoSize | Out-String)"
  Write-Host "--- its task`n$(Get-WorkerTask | Get-ScheduledTaskInfo | Format-List LastRunTime, LastTaskResult | Out-String)"
  Write-Host "--- its log`n$(Get-LogText)"
  exit 1
} finally {
  Remove-Test
  foreach ($name in 'vibeother', 'vibeperson') { net.exe user $name /delete | Out-Null }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
