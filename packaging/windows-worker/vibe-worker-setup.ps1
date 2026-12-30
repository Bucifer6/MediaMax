<#
  The folders, the account and the background task of Vibe Worker, the program by which another PC converts films for a Vibe
  server. The setup program runs this, as administrator or as SYSTEM, and so does the icon when somebody switches between
  background and tray. In Windows PowerShell 5.1; shared.ps1 lies beside it.

    vibe-worker-setup.ps1 -Check -AppDir <folder> [-Mode background|tray]
        Before anything is stopped or changed: may the program go into this folder? Refused is one that holds, is, contains or
        lies in a folder of a Vibe server, one that isn't a folder of its own, one with a link in it and one that can't be
        locked; and tray mode when nobody is known who could run it.

    vibe-worker-setup.ps1 -Stop -AppDir <folder>
        Ends what runs from that folder, and only that. The task is switched off until -Mode makes it anew.

    vibe-worker-setup.ps1 -Mode background|tray [-Person <SID>] [-Update]
        Sets who may open the folders, makes the task and starts it, or takes it away in tray mode. The program folder is the
        one that this script lies in. -Person: who set it up, when the one who is signed in here isn't meant. -Update: the
        task keeps its account.

    vibe-worker-setup.ps1 -Uninstall [-RemoveData]
        Takes away the task, the page's folder and the values in the registry, with -RemoveData the settings too. The program
        folder is left to the uninstaller.

  Whatever it refuses ends with a sentence and exit code 1. -Verbose tells each step.

  Who may do what (administrators own everything; they and SYSTEM may do everything; nothing comes down from above):

                             the worker's account   person at setup   everybody
    program folder           read, start            read, start       read, start
    Vibe Worker              change                 -                 -             settings, and the key the server knows it by
    Vibe Worker Page         change                 read              read          page.json: where its page is
    Vibe Worker Page\key     read                   read              -             page.key: opens the page for changes
    Vibe Worker Page\logs    change                 read              -

  The worker's account is LOCAL SERVICE in the background, which has few rights, and in tray mode the person at setup.
#>
[CmdletBinding()]
param(
  [switch]$Check,
  [switch]$Stop,
  [ValidateSet('background', 'tray')][string]$Mode,
  [switch]$Uninstall,
  [string]$AppDir = '',
  [string]$Person = '',
  [switch]$Update,
  [switch]$RemoveData
)

$ErrorActionPreference = 'Stop'
$TaskName = 'Vibe Worker'
$RegistryKey = 'HKLM:\SOFTWARE\Vibe Worker'
$LocalServiceSid = 'S-1-5-19'
# Not by the variable: whoever starts this could have set it to another folder.
$ProgramData = [Environment]::GetFolderPath('CommonApplicationData')
$SettingsDir = Join-Path $ProgramData 'Vibe Worker'
$PageDir = Join-Path $ProgramData 'Vibe Worker Page'
$KeyDir = Join-Path $PageDir 'key'
$LogsDir = Join-Path $PageDir 'logs'

function Write-Log([string]$Message) { Write-Verbose $Message }
. (Join-Path $PSScriptRoot 'shared.ps1')

function Get-Stored([string]$Name) {
  if (-not (Test-Path -LiteralPath $RegistryKey)) { return '' }
  return [string](Get-Item -LiteralPath $RegistryKey).GetValue($Name, '')
}

# The person at setup: whoever is signed in at the screen, also when Windows asked for the password of an administrator. With
# nobody there (an update is run by SYSTEM) it is the one from before, or nobody.
function Find-Person {
  if ($Person) {
    if (-not (Test-PersonSid $Person)) { throw "$Person isn't the account of a person." }
    return $Person
  }
  foreach ($sid in (Get-SessionUserSid), (Get-Stored 'TrayUser')) { if ($sid -and (Test-PersonSid $sid)) { return $sid } }
  return ''
}

# ------------------------------ what is refused ------------------------------

# A server is known by its program or its database, wherever it was put: its folders can have any name.
$ServerFiles = 'vibe.exe', 'kinora.exe', 'VibeTray.exe', 'vibe.db', 'mediamax.db'

# Also stops at a link, by Get-FolderItems. The worker still runs meanwhile: when a folder of it goes just then, the look begins again.
function Assert-NoServerInside([string]$Dir) {
  for ($i = 1; ; $i++) {
    try {
      foreach ($item in Get-FolderItems $Dir) {
        if ($item.Name -in $ServerFiles) { throw "$Dir can't be used: a Vibe server is in it ($($item.FullName))." }
      }
      return
    } catch [Management.Automation.ItemNotFoundException], [IO.DirectoryNotFoundException] { if ($i -ge 5) { throw } }
  }
}

function Assert-NoServerAround([string]$Dir) {
  for ($d = [IO.Path]::GetDirectoryName((Get-FullName $Dir)); $d; $d = [IO.Path]::GetDirectoryName($d)) {
    foreach ($name in $ServerFiles) {
      if (Test-Path -LiteralPath (Join-Path $d $name)) { throw "$Dir can't be used: it lies in the folder of a Vibe server ($(Join-Path $d $name))." }
    }
  }
}

# Tried with a folder beside it, so that nothing about this one is changed. A drive without rights (exFAT) takes every list and
# keeps none.
function Assert-Lockable([string]$Dir) {
  $near = [IO.Path]::GetDirectoryName((Get-FullName $Dir))
  while (-not (Test-Path -LiteralPath $near)) {
    $near = [IO.Path]::GetDirectoryName($near)
    if (-not $near) { throw "$Dir can't be used: there is no such drive." }
  }
  $attempt = Join-Path $near "vibe-worker-check-$PID"
  $why = ''
  try {
    $folder = New-Item -ItemType Directory -Path $attempt
    try {
      $rules = New-List @($UsersSid, 'ReadAndExecute')
      Set-ItemAccess $folder $rules
      $is = Get-AccessSummary (Get-Access $folder)
      if ($is -ne (Get-AccessSummary (New-Access $folder $rules))) { $why = "its access is $is" }
    } finally { Remove-Item -LiteralPath $attempt -Force }
  } catch { $why = $_.Exception.Message }
  if ($why) { throw "$Dir can't be used: only administrators may change Vibe Worker's program, and Windows can't lock a folder there ($why). Choose a folder on a drive with NTFS." }
}

# Everything that can be refused, while the one that was there before still runs.
function Assert-Usable([string]$Dir, [string]$How) {
  foreach ($own in $SettingsDir, $PageDir) { Assert-OwnFolder $Dir $own }
  Assert-NoServerAround $Dir
  $there = Get-Item -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
  if ($there) {
    if ($there.LinkType) { throw "$Dir can't be used: it is a link to another place." }
    Assert-NoServerInside $Dir
  }
  # (Test-UnderProgramFiles only knows of a folder that is there.)
  if (-not $there -or -not (Test-UnderProgramFiles $Dir)) { Assert-Lockable $Dir }
  # (One that somebody else made is put aside: what is in there doesn't matter.)
  foreach ($own in $SettingsDir, $PageDir) {
    $there = Get-Item -LiteralPath $own -Force -ErrorAction SilentlyContinue
    if ($there -and (Test-MadeByAdmins $there)) { Assert-NoServerInside $own }
  }
  if ($How -eq 'tray' -and -not (Find-Person)) {
    throw 'As a tray app Vibe Worker runs while the person who set it up is signed in, and nobody is signed in here. Sign in and run the setup program again, or let it run in the background.'
  }
}

# ------------------------------ what runs ------------------------------

function Get-WorkerTask { return Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction SilentlyContinue }

function Get-TaskFolder($Task) { return Get-FullName ([IO.Path]::GetDirectoryName($Task.Actions[0].Execute.Trim('"'))) }

function Get-RunningFrom([string]$Dir, [switch]$ButIcons) {
  foreach ($p in Get-Process) {
    if ($ButIcons -and $p.ProcessName -eq 'VibeWorkerTray') { continue }
    # (Asked for once: a program that ends in between has no path the second time.)
    $file = try { $p.Path } catch { $null }
    if ($file -and (Test-Inside $file $Dir)) { $p }
  }
}

# Ends what runs from a folder. The task first, or its next look every 5 minutes would start the worker again. The icons end the
# worker themselves, so that it can say goodbye to its server; -ButIcons leaves them, for one of them can have started this script.
function Stop-Worker([string]$Dir, [switch]$ButIcons) {
  $task = Get-WorkerTask
  $its = $task -and (Get-TaskFolder $task) -eq (Get-FullName $Dir)
  if ($its) { Disable-ScheduledTask -TaskName $TaskName | Out-Null }
  $icon = Join-Path $Dir 'VibeWorkerTray.exe'
  if (-not $ButIcons -and (Test-Path -LiteralPath $icon)) {
    $quit = Start-Process -FilePath $icon -ArgumentList '--quit' -PassThru
    if (-not $quit.WaitForExit(20000)) { Write-Log 'The icon took more than 20 s to quit.' }
  }
  if ($its) { Stop-ScheduledTask -TaskName $TaskName }
  for ($i = 0; $i -lt 50; $i++) {
    $left = @(Get-RunningFrom $Dir -ButIcons:$ButIcons)
    if (-not $left) { return }
    Write-Log "Still running from ${Dir}: $($left.ProcessName -join ', ')."
    $left | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 200
  }
  throw "$($left[0].Path) can't be ended."
}

# The account by its number: its name is another one in each language of Windows.
function Register-Worker([string]$Dir, [string]$Account) {
  $action = New-ScheduledTaskAction -Execute (Join-Path $Dir 'vibe-worker.exe') -WorkingDirectory $Dir
  $again = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
  # 4: like any program that somebody starts. What a task has otherwise also slows down its use of disk and memory.
  $how = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -Priority 4
  $who = New-ScheduledTaskPrincipal -UserId $Account -LogonType ServiceAccount
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @((New-ScheduledTaskTrigger -AtStartup), $again) -Settings $how `
    -Principal $who -Description 'Vibe Worker: converts films for the Vibe server at home.' -Force | Out-Null
}

# ------------------------------ its folders ------------------------------

# The list of a folder: SYSTEM and administrators may do everything, then @(<SID>, <right>) for whoever else. The first word on an
# account counts: in tray mode the worker's is the person's.
function New-List {
  $list = [ordered]@{ $SystemSid = 'FullControl'; $AdminsSid = 'FullControl' }
  foreach ($entry in $args) {
    [string]$sid, [string]$right = $entry
    if ($sid -and -not $list.Contains($sid)) { $list[$sid] = $right }
  }
  foreach ($sid in @($list.Keys)) { New-Rule $sid $list[$sid] }
}

# Never a link: Windows would say whose the folder is that it leads to.
function Test-MadeByAdmins($Item) {
  if ($Item.LinkType) { return $false }
  try { return (Get-Access $Item).GetOwner([Security.Principal.SecurityIdentifier]).Value -in $AdminsSid, $SystemSid }
  catch [UnauthorizedAccessException] { return $false }
}

# Every account may make folders in ProgramData, so somebody can have made this one, with a pairing or a link in it. Then it gets
# another name and a clean one is made. That one is closed from its first moment, and looked at like any other: it could have
# been made again in between.
function New-OwnFolder([string]$Dir) {
  $closed = New-Access ([pscustomobject]@{ PSIsContainer = $true }) (New-List)
  for ($i = 0; $i -lt 3; $i++) {
    $there = Get-Item -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
    if ($there -and $there.PSIsContainer -and (Test-MadeByAdmins $there)) { return }
    if ($there) {
      $before = "$Dir (before $(Get-Date -Format 'yyyy-MM-dd'))"
      for ($n = 2; Test-Path -LiteralPath $before; $n++) { $before = "$Dir (before $(Get-Date -Format 'yyyy-MM-dd'), $n)" }
      Rename-Item -LiteralPath $Dir -NewName ([IO.Path]::GetFileName($before))
      Write-Host "$Dir was not made by an administrator. It is now called $before, and Vibe Worker begins with an empty one."
    }
    [IO.Directory]::CreateDirectory($Dir, $closed) | Out-Null
  }
  throw "$Dir is made again and again by somebody who isn't an administrator."
}

# Gives a folder exactly this list, and everything in it what comes down from there. -But: folders in it that have one of their own.
function Set-FolderAccess([string]$Dir, $Rules, [string[]]$But = @()) {
  function Get-Inside {
    Get-FolderItems $Dir | Where-Object { $name = $_.FullName; -not ($But | Where-Object { $name -eq $_ -or (Test-Inside $name $_) }) }
  }
  # Links are looked for while nothing is changed yet. A folder that administrators can't look into ends this first look, and is
  # dealt with below.
  try { Get-Inside | Out-Null } catch [UnauthorizedAccessException] { }
  Set-ExactAccess $Dir $Rules | Out-Null
  Get-Inside | ForEach-Object { Set-ItemAccess $_ }
  # Read back: a list that wasn't taken must be noticed.
  $wanted = Get-Rights $Rules
  foreach ($item in @(Get-Item -LiteralPath $Dir -Force) + @(Get-Inside)) {
    $acl = Get-Access $item
    if ($acl.GetOwner($Admins.GetType()).Value -ne $AdminsSid -or $acl.AreAccessRulesProtected -ne ($item.FullName -eq $Dir) -or
        (Get-Rights $acl.GetAccessRules($true, $true, $Admins.GetType())) -ne $wanted) {
      throw "$($item.FullName) is not as it was set: $(Get-AccessSummary $acl)."
    }
  }
}

function Set-AllFolders([string]$Worker, [string]$Who) {
  foreach ($dir in $SettingsDir, $PageDir) { New-OwnFolder $dir }
  Set-FolderAccess $SettingsDir (New-List @($Worker, 'Modify'))
  Set-FolderAccess $PageDir (New-List @($Worker, 'Modify') @($UsersSid, 'ReadAndExecute')) -But $KeyDir, $LogsDir
  foreach ($dir in $KeyDir, $LogsDir) { New-OwnFolder $dir }
  $file = Join-Path $KeyDir 'page.key'
  if (-not (Test-Path -LiteralPath $file) -or (Get-Item -LiteralPath $file -Force).Length -ne 32) {
    $key = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($key)
    [IO.File]::WriteAllBytes($file, $key)
  }
  Set-FolderAccess $KeyDir (New-List @($Worker, 'ReadAndExecute') @($Who, 'ReadAndExecute'))
  Set-FolderAccess $LogsDir (New-List @($Worker, 'Modify') @($Who, 'ReadAndExecute'))
}

# ------------------------------ the four ways to call it ------------------------------

function Set-Mode([string]$Dir) {
  Assert-Usable $Dir $Mode
  $who = Find-Person
  $account = $LocalServiceSid
  if ($Update -and (Get-Stored 'Account') -eq $SystemSid) { $account = $SystemSid }

  # (It can have been in another folder until now.)
  $task = Get-WorkerTask
  if ($task -and (Get-TaskFolder $task) -ne (Get-FullName $Dir)) { Stop-Worker (Get-TaskFolder $task) -ButIcons }
  Stop-Worker $Dir -ButIcons

  Protect-ProgramFolder $Dir $SettingsDir | Out-Null
  Set-AllFolders $(if ($Mode -eq 'tray') { $who } else { $account }) $who

  if (-not (Test-Path -LiteralPath $RegistryKey)) { New-Item -Path $RegistryKey | Out-Null }
  New-ItemProperty -LiteralPath $RegistryKey -Name 'ServiceMode' -PropertyType DWord -Value ([int]($Mode -eq 'background')) -Force | Out-Null
  New-ItemProperty -LiteralPath $RegistryKey -Name 'TrayUser' -PropertyType String -Value $who -Force | Out-Null
  New-ItemProperty -LiteralPath $RegistryKey -Name 'Account' -PropertyType String -Value $account -Force | Out-Null

  if ($Mode -eq 'background') {
    Register-Worker $Dir $account
    Start-ScheduledTask -TaskName $TaskName
    Write-Host "Vibe Worker runs in the background, as $(Get-AccountName $account)."
  } else {
    if (Get-WorkerTask) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
    Write-Host "Vibe Worker runs while $(Get-AccountName $who) is signed in."
  }
}

function Remove-Worker([string]$Dir) {
  Stop-Worker $Dir
  if (Get-WorkerTask) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  if (Test-Path -LiteralPath $RegistryKey) { Remove-Item -LiteralPath $RegistryKey -Recurse -Force }
  foreach ($own in @($PageDir) + @(if ($RemoveData) { $SettingsDir })) {
    $there = Get-Item -LiteralPath $own -Force -ErrorAction SilentlyContinue
    if (-not $there) { continue }
    if (Test-MadeByAdmins $there) { Remove-Folder $own; continue }
    Write-Host "$own was not made by an administrator, and is left there."
  }
}

try {
  if (@($Check, $Stop, $Uninstall, ($Mode -and -not $Check) | Where-Object { $_ }).Count -ne 1) { throw 'It needs one of -Check, -Stop, -Mode and -Uninstall.' }
  $me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Only an administrator can do this.' }
  if ($Check -or $Stop) {
    if (-not $AppDir) { throw '-AppDir is missing.' }
    if ($Check) { Assert-Usable $AppDir $Mode } else { Stop-Worker $AppDir }
  } elseif ($Uninstall) { Remove-Worker $PSScriptRoot } else { Set-Mode $PSScriptRoot }
  exit 0
} catch {
  Write-Log $_.ScriptStackTrace
  Write-Host $_.Exception.Message
  exit 1
}
