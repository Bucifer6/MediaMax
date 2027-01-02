<#
  The folders, the account and the background task of Vibe Worker, the program by which another PC converts films for a Vibe
  server. The setup program runs this, as administrator or as SYSTEM, and so does the icon when somebody switches between
  background and tray (vibe-worker.iss is the setup program). In Windows PowerShell 5.1; shared.ps1 lies beside it. So does
  update-vibe-worker.ps1, for which this makes the task "Vibe Worker updater" and which runs setup again for a newer version.

    vibe-worker-setup.ps1 -Check -AppDir <folder> [-Mode background|tray]
        Before anything is stopped or changed: may the program go into this folder? Refused is one that holds, is, contains or
        lies in a folder of a Vibe server, one that isn't a folder of its own, one with a link in it or on the way to it, one
        with something in it that this setup didn't put there, one that can't be locked, and one below a folder that isn't the
        administrators' own; in Program Files, where Windows locks it, also one that others may change all the same, or could
        change what is put into it; and tray mode when nobody is known who could run it.

    vibe-worker-setup.ps1 -Stop -AppDir <folder>
        Ends what runs from that folder, and only that. The task is switched off until -Mode makes it anew. Then the folder is
        there and closed, for the files of the program. Refuses what -Check refuses, before it ends anything. When something
        can't be ended, a task that was on goes on, and the exit code is 2: an icon that was asked to quit is gone.

    vibe-worker-setup.ps1 -Resume
        Switches the task on again that -Stop or -Mode has switched off, and starts it: for when copying the files broke off, so that
        -Mode isn't reached, and for the next start of Windows when the PC went off meanwhile (update-vibe-worker.ps1). One that
        somebody else has switched off stays off.

    vibe-worker-setup.ps1 -Mode background|tray [-Person <SID>] [-Update] [-SignIn on|off]
        Sets who may open the folders, makes the task and starts it, or takes it away in tray mode. In the background the icon
        starts for whoever signs in (HKLM's Run); as a tray app the person has an entry of their own, which goes when it runs in
        the background again, or as the tray app of somebody else. -SignIn: whether there is to be one; without it that is left as
        it is, for the icon writes it when it switches.
        The program folder is the one that this script lies in. -Person: who set it up, when the one who is signed in here
        isn't meant. -Update: this runs in the task that updates, so that one stays as it is; the worker's keeps its account, and
        what starts at sign-in isn't touched. Else the graphics cards are tried first, which takes some seconds, and another way to
        run that somebody has chosen on the page and that still waits is taken back: what is chosen here counts.
        When it fails after it has stopped the worker, the folders go back to the account from before, and a task that was on
        goes on.

    vibe-worker-setup.ps1 -Uninstall [-RemoveData]
        Takes away what starts at sign-in and the two tasks, then the page's folder and the values in the registry, what the icon
        has kept for each person (the one at setup, and whoever is signed in), and what is left of a test of the graphics cards
        that was broken off; with -RemoveData the settings too. When one of them can't go the others do all the same, and it says
        at the end what is still there. The program folder is left to the uninstaller, which waits in there meanwhile.

  Whatever it refuses, or can't do, ends with a sentence and exit code 1. -Verbose tells each step.

  Who may do what (administrators own everything; they and SYSTEM may do everything; nothing comes down from above):

                             the worker's account   person at setup   everybody
    program folder           read, start            read, start       read, start   chosen.txt: another word with each -Mode
                                                                                   that is no update
    Vibe Worker              change                 -                 -             settings, and the key the server knows it by
    Vibe Worker Page         change                 read              read          page.json: where its page is
    Vibe Worker Page\key     read                   read              -             page.key: opens the page for changes
    Vibe Worker Page\logs    change                 read              -

  The worker's account is LOCAL SERVICE in the background, which has few rights, and in tray mode the person at setup. Only
  where a graphics card of this PC doesn't work for LOCAL SERVICE and does for SYSTEM is it SYSTEM in the background.
  The task that updates always runs as SYSTEM. The worker's account may start it, and that is all; everybody may see how it is.
#>
[CmdletBinding()]
param(
  [switch]$Check,
  [switch]$Stop,
  [switch]$Resume,
  [ValidateSet('background', 'tray')][string]$Mode,
  [switch]$Uninstall,
  [string]$AppDir = '',
  [string]$Person = '',
  [switch]$Update,
  [ValidateSet('on', 'off')][string]$SignIn,
  [switch]$RemoveData
)

$ErrorActionPreference = 'Stop'
$TaskName = 'Vibe Worker'
# Tries the graphics cards while the worker is set up, and is taken away right after that. (Its folder has the name, too.)
$CardsTaskName = 'Vibe Worker graphics cards'
$CardsSeconds = 60
$UpdaterTaskName = 'Vibe Worker updater'
$RegistryKey = 'HKLM:\SOFTWARE\Vibe Worker'
$SignInName = 'Vibe Worker'
$LocalServiceSid = 'S-1-5-19'
# What it ends with when it can't do what it was asked.
$Code = 1
# As Windows has them, not as a variable says.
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
function Set-Stored([string]$Name, [string]$Type, $Value) {
  if (-not (Test-Path -LiteralPath $RegistryKey)) { New-Item -Path $RegistryKey | Out-Null }
  New-ItemProperty -LiteralPath $RegistryKey -Name $Name -PropertyType $Type -Value $Value -Force | Out-Null
}
function Remove-Stored([string]$Name) {
  if (Get-Stored $Name) { Remove-ItemProperty -LiteralPath $RegistryKey -Name $Name }
}

# Setup has ended the worker, and isn't through. This key is only kept until Windows starts again: when the PC goes off meanwhile
# 'Stopped' is still there then, and this isn't.
function Set-AtWork {
  # (Else it would take the one above with it.)
  if (-not (Test-Path -LiteralPath $RegistryKey)) { New-Item -Path $RegistryKey | Out-Null }
  [Microsoft.Win32.Registry]::LocalMachine.CreateSubKey("$($RegistryKey.Substring(6))\At work", [Microsoft.Win32.RegistryKeyPermissionCheck]::Default, [Microsoft.Win32.RegistryOptions]::Volatile).Close()
}
function Clear-Stopped {
  Remove-Stored 'Stopped'
  if (Test-Path -LiteralPath "$RegistryKey\At work") { Remove-Item -LiteralPath "$RegistryKey\At work" }
}

# What Windows starts at sign-in, for everybody (HKEY_LOCAL_MACHINE) or for one person (HKEY_USERS\<their part, Use-Registry>).
function Get-SignInKey([string]$Whose) { return "Registry::$Whose\Software\Microsoft\Windows\CurrentVersion\Run" }
function Set-SignIn([string]$Dir, [string]$Whose = 'HKEY_LOCAL_MACHINE') {
  $key = Get-SignInKey $Whose
  # (An account in which nothing has ever been set to start has no such key.)
  if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
  New-ItemProperty -LiteralPath $key -Name $SignInName -PropertyType String -Value "`"$(Join-Path $Dir 'VibeWorkerTray.exe')`"" -Force | Out-Null
}
function Remove-SignIn([string]$Whose) {
  $key = Get-SignInKey $Whose
  if ((Test-Path -LiteralPath $key) -and $null -ne (Get-Item -LiteralPath $key).GetValue($SignInName)) { Remove-ItemProperty -LiteralPath $key -Name $SignInName }
}

# Whose part of the registry is there: that of everybody who is signed in, and of accounts of Windows' own.
function Get-LoadedAccounts { return [Microsoft.Win32.Registry]::Users.GetSubKeyNames() }

# The file in which Windows keeps a person's part of the registry. '': they have none here any more.
function Get-RegistryFile([string]$Sid) {
  $key = "Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$Sid"
  if (-not (Test-Path -LiteralPath $key)) { return '' }
  $folder = [string](Get-Item -LiteralPath $key).GetValue('ProfileImagePath')
  $file = if ($folder) { Join-Path $folder 'NTUSER.DAT' }
  if (-not $file -or -not (Test-Path -LiteralPath $file)) { return '' }
  foreach ($path in $folder, $file) { if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$path is a link to another place" } }
  return $file
}
function Invoke-Reg {
  # (What it complains of would end this script.)
  $ErrorActionPreference = 'Continue'
  $said = & "$([Environment]::SystemDirectory)\reg.exe" @args 2>&1
  return [pscustomobject]@{ Ok = $LASTEXITCODE -eq 0; Said = "$said".Trim() }
}

# Does something with one person's part of the registry, and tells it the name that this has under HKEY_USERS. While they aren't signed
# in Windows has it in a file only: then it is loaded for just as long, for nobody can sign in properly meanwhile.
function Use-Registry([string]$Sid, [scriptblock]$Do) {
  if ($Sid -in @(Get-LoadedAccounts)) { & $Do $Sid; return }
  $name = "Vibe Worker $Sid"
  # (What is loaded by that name was left by a setup that the PC went off in.)
  if ($name -notin @(Get-LoadedAccounts)) {
    $file = Get-RegistryFile $Sid
    if (-not $file) { return }
    $loaded = Invoke-Reg load "HKU\$name" $file
    if (-not $loaded.Ok) { throw "the part of the registry of $(Get-AccountName $Sid) can't be opened ($($loaded.Said))" }
  }
  try { & $Do $name } finally {
    for ($i = 1; ; $i++) {
      # (PowerShell holds each key that it has read until this.)
      [GC]::Collect(); [GC]::WaitForPendingFinalizers()
      $gone = Invoke-Reg unload "HKU\$name"
      if ($gone.Ok) { break }
      if ($i -ge 40) { throw "the part of the registry of $(Get-AccountName $Sid) stays open until Windows starts again ($($gone.Said))" }
      Start-Sleep -Milliseconds 250
    }
  }
}

# What the icon has kept for a person (VibeWorkerTray.cs, Told).
function Remove-Kept([string]$Part) {
  $key = "Registry::HKEY_USERS\$Part\Software\Vibe Worker"
  if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Force }
}
# Whether the icon starts when this person signs in. That they have closed that part of the registry is no reason to end here.
function Set-PersonSignIn([string]$Sid, [string]$Dir, [bool]$On) {
  try {
    Use-Registry $Sid { param($part) if ($On) { Set-SignIn $Dir "HKEY_USERS\$part" } else { Remove-SignIn "HKEY_USERS\$part" } }
  } catch { Write-Log "What starts when $(Get-AccountName $Sid) signs in stays as it is: $($_.Exception.Message)" }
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

# What is in a folder, from the top down and one at a time: in a pipeline a folder is looked into only after the next command
# has dealt with the folder itself. A link to another place ends it: what is there is not Vibe Worker's. Only for looking: who may
# do what is set by Set-AllAccess.
function Get-FolderItems([string]$Dir) {
  foreach ($item in @(Get-ChildItem -LiteralPath $Dir -Force)) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $item.LinkType) { throw "$($item.FullName) is a link to another place." }
    $item
    if ($item.PSIsContainer) { Get-FolderItems $item.FullName }
  }
}

# Also stops at a link, by Get-FolderItems. The worker still runs meanwhile: when a folder of it goes just then, the look begins again.
function Assert-NoServerInside([string]$Dir) {
  for ($i = 1; ; $i++) {
    try {
      foreach ($item in Get-FolderItems $Dir) {
        if ($item.Name -in $ServerFiles) { throw "$Dir can't be used: a Vibe server is in it ($($item.FullName))." }
      }
      return
    } catch [Management.Automation.ItemNotFoundException], [IO.DirectoryNotFoundException] { if ($i -ge 5) { throw } }
    catch [UnauthorizedAccessException] { throw "$Dir can't be used: administrators can't look into all of it ($($_.Exception.Message))." }
  }
}

function Assert-NoServerAround([string]$Dir) {
  for ($d = [IO.Path]::GetDirectoryName((Get-FullName $Dir)); $d; $d = [IO.Path]::GetDirectoryName($d)) {
    foreach ($name in $ServerFiles) {
      if (Test-Path -LiteralPath (Join-Path $d $name)) { throw "$Dir can't be used: it lies in the folder of a Vibe server ($(Join-Path $d $name))." }
    }
  }
}

# Whether a folder lies in Program Files, or will: Test-UnderProgramFiles only knows of one that is there.
function Test-InProgramFiles([string]$Dir) {
  for ($d = Get-FullName $Dir; $d; $d = [IO.Path]::GetDirectoryName($d)) {
    if (Test-Path -LiteralPath $d) { return (Test-UnderProgramFiles $d) -or $d -in @('ProgramFiles', 'ProgramFilesX86' | ForEach-Object { [Environment]::GetFolderPath($_) }) }
  }
  return $false
}

# The path says where the folder really is.
function Assert-RealPath([string]$Dir) {
  if (-not (Test-OnDrive $Dir)) { throw "$Dir can't be used: Vibe Worker needs a folder on a drive of this PC." }
  foreach ($folder in Get-FoldersAbove $Dir) {
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$Dir can't be used: $($folder.FullName) is a link to another place." }
  }
}

# Nobody else's folder is locked here, so each one on the way to the program has to be the administrators' own already.
function Assert-AdminsAbove([string]$Dir) {
  $open = Find-OpenAbove $Dir
  if ($open) { throw "$Dir can't be used: only administrators may change where Vibe Worker lies, and $($open.Folder.FullName) can also be changed by $(Get-AccountName $open.Who). $(Get-OtherPlaces $Dir $open.Folder 'Vibe Worker')" }
}

# In Program Files the program folder keeps the list that Windows gives it. It is looked at all the same, with everything in it.
function Assert-ProgramClosed([string]$Dir) {
  $folder = Get-Item -LiteralPath $Dir -Force
  foreach ($item in @($folder) + @(Get-FolderItems $Dir)) {
    $who = Find-Stranger $item -Program
    if ($who) { throw "$Dir can't be used: only administrators may change Vibe Worker's program, and $($item.FullName) can also be changed by $(Get-AccountName $who). $(Get-OtherPlaces $Dir $folder 'Vibe Worker')" }
  }
}

# What an access list allows, in a fixed order, wherever an entry comes from.
function Get-Rights($Rules) {
  $rights = foreach ($r in $Rules) { '{0} {1} 0x{2:x}' -f $r.AccessControlType, $r.IdentityReference.Value, [int]$r.FileSystemRights }
  return @($rights | Sort-Object) -join '; '
}

# Whether only administrators can have put there what is in the program folder: in Program Files nobody else may change it,
# elsewhere it has the owner and the list that this setup gives it. With a file in it: that one, too.
function Test-Closed([string]$Dir, [string]$File) {
  $folder = Get-Item -LiteralPath $Dir -Force
  if (Test-InProgramFiles $Dir) {
    foreach ($item in @($folder) + @(if ($File) { Get-Item -LiteralPath $File -Force })) { if ($item.LinkType -or (Find-Stranger $item -Program)) { return $false } }
    return $true
  }
  $rules = New-List @($UsersSid, 'ReadAndExecute')
  if ($folder.LinkType -or (Get-AccessSummary (Read-Access $folder)) -ne (Get-AccessSummary (New-Access $folder $rules))) { return $false }
  if (-not $File) { return $true }
  $acl = Read-Access (Get-Item -LiteralPath $File -Force)
  return ($acl.GetOwner($Admins.GetType()).Value -in @($AdminsSid, $SystemSid)) -and ((Get-Rights $acl.GetAccessRules($true, $true, $Admins.GetType())) -eq (Get-Rights $rules))
}

# Tried with a folder beside it, so that nothing about this one is changed. A drive without rights (exFAT) takes every list and
# keeps none. In Program Files a folder isn't locked, so there it is what a new one and a file in it get by themselves that
# counts; and in one that is there already, what is new in that one.
function Assert-Lockable([string]$Dir) {
  $inPrograms = Test-InProgramFiles $Dir
  $there = $inPrograms -and (Test-Path -LiteralPath $Dir)
  $near = if ($there) { Get-FullName $Dir } else { @(Get-FoldersAbove $Dir)[-1].FullName }
  $attempt = Join-Path $near "vibe-worker-check-$PID"
  $rules = if (-not $inPrograms) { New-List @($UsersSid, 'ReadAndExecute') }
  try {
    # (With its list from its first moment: nobody can put another one in its place.)
    $folder = if ($inPrograms) { New-Item -ItemType Directory -Path $attempt } else { New-ClosedFolder $attempt $rules }
  } catch { throw "$Dir can't be used: administrators can't make a folder in $near ($($_.Exception.Message))." }
  $why = $who = $file = $failed = ''
  $new = 'a new folder'
  try {
    try {
      if ($inPrograms) {
        $who = Find-Stranger $folder -Program
        if (-not $who) {
          $new = if ($there) { 'a new file' } else { 'a new file in a folder' }
          $file = New-Item -ItemType File -Path $(if ($there) { "$attempt.tmp" } else { Join-Path $attempt 'file' })
          $who = Find-Stranger $file -Program
        }
      } else {
        $is = Get-AccessSummary (Get-Access $folder)
        $wanted = Get-AccessSummary (New-Access $folder $rules)
        if ($is -ne $wanted) { $why = "a folder that was made in $near to try it is $is instead of $wanted" }
      }
    } finally {
      if ($file) { Remove-Item -LiteralPath $file.FullName -Force }
      Remove-Item -LiteralPath $attempt -Force
    }
  } catch { $failed = $_.Exception.Message }
  $rest = "only administrators may change Vibe Worker's program, and"
  if ($who) { throw "$Dir can't be used: $rest $new in $near can also be changed by $(Get-AccountName $who). $(Get-OtherPlaces $Dir (Get-Item -LiteralPath $near -Force) 'Vibe Worker')" }
  if ($why) {
    Write-Log "$Dir can't be locked: $why."
    throw "$Dir can't be used: $rest on that drive Windows can't keep others from it. $(Get-OtherPlaces $Dir (Get-Item -LiteralPath $near -Force).Root 'Vibe Worker')"
  }
  # (That says nothing about the drive: another one can fail in the same way.)
  if ($failed) { throw "$Dir can't be used: Windows can't make a folder in $near that only administrators may change ($failed)." }
}

# Everything that can be refused, while the one that was there before still runs.
function Assert-Usable([string]$Dir, [string]$How) {
  foreach ($own in $SettingsDir, $PageDir) {
    if ((Get-FullName $Dir) -eq $own -or (Test-Inside $Dir $own)) { throw "$Dir can't be used: Vibe Worker keeps its own files in $own. Choose another folder." }
  }
  Assert-OwnFolder $Dir '' "Vibe Worker's"
  try {
    Assert-NoServerAround $Dir
    $elsewhere = -not (Test-InProgramFiles $Dir)
    if ($elsewhere) { Assert-RealPath $Dir }
    $there = try { Get-Item -LiteralPath $Dir -Force } catch [Management.Automation.ItemNotFoundException] { $null }
    if ($there) {
      if ($there.LinkType) { throw "$Dir can't be used: it is a link to another place." }
      Assert-NoServerInside $Dir
      # In Program Files every program's folder is closed: there it is Vibe Worker's when its program is in it.
      $its = if ($elsewhere) { Test-Closed $Dir } else { Test-Path -LiteralPath (Join-Path $Dir 'vibe-worker.exe') -PathType Leaf }
      if (-not $its -and (Get-ChildItem -LiteralPath $Dir -Force | Select-Object -First 1)) {
        throw "$Dir can't be used: there is something in it already that Vibe Worker's setup didn't put there. Choose an empty folder or a new one."
      }
    }
    if ($elsewhere) {
      Assert-Lockable $Dir
      Assert-AdminsAbove $Dir
    } else {
      Assert-AdminsAbove $Dir
      if ($there) { Assert-ProgramClosed $Dir }
      Assert-Lockable $Dir
    }
  } catch [UnauthorizedAccessException] { throw "$Dir can't be used: administrators can't look into the folders on the way to it ($($_.Exception.Message))." }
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

# Each with its path as File, for whoever names it later: one that has ended by then has no path any more.
function Get-RunningFrom([string]$Dir, [switch]$ButIcons) {
  foreach ($p in Get-Process) {
    if ($ButIcons -and $p.ProcessName -eq 'VibeWorkerTray') { continue }
    # The uninstaller waits in there until this script is done, and so does the setup program that an update has fetched.
    if ($p.ProcessName -match '^unins\d+$') { continue }
    $file = try { $p.Path } catch { $null }
    if ($file -and (Test-Inside $file $Dir) -and [IO.Path]::GetDirectoryName($file) -ne (Join-Path $Dir 'updates')) { $p | Add-Member -NotePropertyName File -NotePropertyValue $file -PassThru }
  }
}

# Ends what runs from a folder. The task first, or its next look every 5 minutes would start the worker again; that it was on is
# kept in the registry until the worker is set up again. The icons end the worker themselves, so that it can say goodbye to its
# server; that is asked only of an icon in a folder that is closed. -ButIcons leaves them, for one of them can have started this
# script.
function Stop-Worker([string]$Dir, [switch]$ButIcons) {
  $task = Get-WorkerTask
  $its = $task -and (Get-TaskFolder $task) -eq (Get-FullName $Dir)
  if ($its) { Set-AtWork }
  if ($its -and $task.State -ne 'Disabled') {
    Set-Stored 'Stopped' 'DWord' 1
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
  }
  $icon = Join-Path $Dir 'VibeWorkerTray.exe'
  if (-not $ButIcons -and (Test-Path -LiteralPath $icon) -and $(try { Test-Closed $Dir $icon } catch { $false })) {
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
  throw "$($left[0].File) can't be ended."
}

# After a failure, here or in the setup program: switches the task on again that Stop-Worker has switched off.
function Resume-Worker {
  try {
    if (-not (Get-Stored 'Stopped') -or -not (Get-WorkerTask)) { return }
    Enable-ScheduledTask -TaskName $TaskName | Out-Null
    Clear-Stopped
    Start-ScheduledTask -TaskName $TaskName
  } catch { Write-Log "The task isn't started again: $($_.Exception.Message)" }
}

# The same from outside. When the PC went off in the middle of a change the folders can be for somebody else than the task runs as.
function Resume-AsBefore {
  $account = Get-Stored 'Account'
  if ((Get-Stored 'Stopped') -and (Get-Stored 'ServiceMode') -eq '1' -and $account -and (Get-WorkerTask)) {
    try {
      Set-AllFolders $account (Get-Stored 'TrayUser')
      if (Get-ScheduledTask -TaskName $UpdaterTaskName -TaskPath '\' -ErrorAction SilentlyContinue) { Set-UpdaterAccess $account }
    } catch { Write-Log "Not all is as it was before: $($_.Exception.Message)" }
  }
  Resume-Worker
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

# Who may do what with a task, as Windows writes such a list (SDDL).
function Set-TaskAccess([string]$Name, [string]$Access) {
  $tasks = New-Object -ComObject 'Schedule.Service'
  $tasks.Connect()
  $tasks.GetFolder('\').GetTask($Name).SetSecurityDescriptor($Access, 0)
}

# The task that updates (update-vibe-worker.ps1): when the worker asks for it, and with Windows, for an installation or a change that
# was cut off. It has all rights, so only the worker's account may start it, and nobody but administrators may change it. That everybody
# may see how it is the icon needs (VibeWorkerTray.cs, Updater). An update runs in it, and leaves it as it is.
function Set-UpdaterAccess([string]$Account) {
  $access = 'D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GR;;;AU)'
  if ($Account -ne $SystemSid) { $access += "(A;;GRGX;;;$Account)" }
  Set-TaskAccess $UpdaterTaskName $access
}
function Register-Updater([string]$Dir, [string]$Account) {
  if ($Update -and (Get-ScheduledTask -TaskName $UpdaterTaskName -TaskPath '\' -ErrorAction SilentlyContinue)) { return }
  $action = New-ScheduledTaskAction -Execute "$([Environment]::SystemDirectory)\WindowsPowerShell\v1.0\powershell.exe" `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$(Join-Path $Dir 'update-vibe-worker.ps1')`""
  # Queue: the worker asks for the installation as soon as it reads that all is fetched, and the task may not be quite over then.
  $how = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 1) -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -MultipleInstances Queue
  $who = New-ScheduledTaskPrincipal -UserId $SystemSid -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $UpdaterTaskName -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $how `
    -Principal $who -Description 'Installs a newer version of Vibe Worker when the Vibe server at home has one.' -Force | Out-Null
  Set-UpdaterAccess $Account
}

# ------------------------------ its graphics cards ------------------------------

# What a test of the cards has written (vibe-worker.exe --test-cards): each with its key and whether it works. $null: it is
# nothing of that kind. The account that has written it can have few rights, so it is looked at like anybody's.
function Read-Cards([string]$File) {
  try {
    if ((Get-Item -LiteralPath $File -Force).Length -gt 64KB) { return $null }
    $cards = ([IO.File]::ReadAllText($File) | ConvertFrom-Json).cards
  } catch { return $null }
  if ($cards -isnot [array]) { return $null }
  foreach ($card in $cards) { if ($card.key -isnot [string] -or $card.works -isnot [bool]) { return $null } }
  return ,$cards
}

# Takes away what there is of a test of the cards: its task, its programs and its folder. Also of an earlier one that nobody has
# ended, as when the PC went off in the middle of setup. (Of the worker itself nothing runs then.)
function Remove-CardsTests([string]$Dir) {
  try {
    if (Get-ScheduledTask -TaskName $CardsTaskName -TaskPath '\' -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $CardsTaskName
      Unregister-ScheduledTask -TaskName $CardsTaskName -Confirm:$false
    }
    # (Also the converters. Until they are gone Windows keeps their files.)
    for ($i = 0; $i -lt 25; $i++) {
      $left = @(Get-RunningFrom $Dir -ButIcons)
      if (-not $left) { break }
      $left | Stop-Process -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 200
    }
    foreach ($folder in @(Get-ChildItem -LiteralPath $ProgramData -Filter "$CardsTaskName *" -Directory -Force)) {
      Remove-OwnFolder $folder.FullName | Out-Null
    }
  } catch { Write-Log "The test of the graphics cards is not all taken away: $($_.Exception.Message)" }
}

# Tries the cards as this account, which is how the task would run. $null: nothing was said within a minute. (A card that hangs
# can hold it up for that long.)
function Test-CardsAs([string]$Dir, [string]$Account) {
  $cards = $null
  Remove-CardsTests $Dir
  $folder = Join-Path $ProgramData "$CardsTaskName $([guid]::NewGuid().ToString('N'))"
  $file = Join-Path $folder 'cards.json'
  try {
    # Closed from its first moment, but for the account that writes into it. (The program has all of its own files in there, too.)
    New-ClosedFolder $folder (New-List @($Account, 'Modify')) | Out-Null
    $action = New-ScheduledTaskAction -Execute (Join-Path $Dir 'vibe-worker.exe') -Argument "--test-cards `"$file`"" -WorkingDirectory $Dir
    $how = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds $CardsSeconds) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 4
    $who = New-ScheduledTaskPrincipal -UserId $Account -LogonType ServiceAccount
    Register-ScheduledTask -TaskName $CardsTaskName -Action $action -Settings $how -Principal $who -Force | Out-Null
    Start-ScheduledTask -TaskName $CardsTaskName
    $until = (Get-Date).AddSeconds($CardsSeconds)
    do {
      Start-Sleep -Milliseconds 200
      $code = (Get-ScheduledTaskInfo -TaskName $CardsTaskName).LastTaskResult
      # 0x41301: it runs, 0x41303: it hasn't run yet, 0x41325: it is about to.
    } while ($code -in 0x41301, 0x41303, 0x41325 -and (Get-Date) -lt $until)
    if ($code -eq 0) { $cards = Read-Cards $file }
    Write-Log "The graphics cards for $(Get-AccountName $Account), exit code ${code}: $(if ($null -eq $cards) { 'nothing was said' } else { @($cards | ForEach-Object { "$($_.key) $(if ($_.works) { 'works' } else { 'fails' })" }) -join ', ' })."
  } catch { Write-Log "The graphics cards can't be tried for $(Get-AccountName $Account): $($_.Exception.Message)" }
  Remove-CardsTests $Dir
  return ,$cards
}

# The account for the background, by what the cards do for each of the two: LOCAL SERVICE, unless there is one that only works
# with the rights of SYSTEM. $null: nothing is known of them.
function Select-Account($asService, $asSystem) {
  if ($null -eq $asService) { return $LocalServiceSid }
  $works = @($asService | Where-Object { $_.works } | ForEach-Object { $_.key })
  $alone = @($asSystem | Where-Object { $_.works -and $_.key -notin $works })
  if ($alone) { return $SystemSid }
  return $LocalServiceSid
}
function Find-Account([string]$Dir) {
  $asService = Test-CardsAs $Dir $LocalServiceSid
  $asSystem = $null
  if ($asService | Where-Object { -not $_.works }) { $asSystem = Test-CardsAs $Dir $SystemSid }
  return Select-Account $asService $asSystem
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

# A new folder that has its list from its first moment. (One that is there already stays as it is.)
function New-ClosedFolder([string]$Dir, $Rules) {
  [IO.Directory]::CreateDirectory($Dir, (New-Access ([pscustomobject]@{ PSIsContainer = $true }) $Rules)) | Out-Null
  return Get-Item -LiteralPath $Dir -Force
}

# Only the folder itself counts, never a link.
function Test-MadeByAdmins($Item) {
  if ($Item.LinkType) { return $false }
  try { return (Get-Access $Item).GetOwner([Security.Principal.SecurityIdentifier]).Value -in $AdminsSid, $SystemSid }
  catch [UnauthorizedAccessException] { return $false }
}

# Settings and page lie only in folders that administrators have made. One that somebody else has made gets another name, and a
# clean one is made, which is closed from its first moment and looked at like any other. Answers with the folder in the hand of this
# script (Open-Folder). $In: the folder that it lies in, held as well.
function Open-OwnFolder([string]$Dir, $In) {
  $name = [IO.Path]::GetFileName($Dir)
  for ($i = 0; $i -lt 3; $i++) {
    foreach ($erase in $false, $true) {
      $there = if ($In) { $In.Item($name, $erase) } else { Open-Folder $Dir -Erase:$erase }
      if (-not $there) { break }
      if ($there.PSIsContainer -and (Test-MadeByAdmins $there)) { return $there }
      try {
        if (-not $erase) { continue }
        $before = "$name (before $(Get-Date -Format 'yyyy-MM-dd'))"
        $around = [IO.Path]::GetDirectoryName($Dir)
        for ($n = 2; Test-Path -LiteralPath (Join-Path $around $before); $n++) { $before = "$name (before $(Get-Date -Format 'yyyy-MM-dd'), $n)" }
        $there.Rename($before)
        Write-Host "$Dir was not made by an administrator. It is now called $(Join-Path $around $before), and Vibe Worker begins with an empty one."
      } finally { $there.Dispose() }
    }
    if ($In) { $In.MakeFolder($name, (Get-ListText (New-List) 'top')).Dispose() } else { New-ClosedFolder $Dir (New-List) | Out-Null }
  }
  throw "$Dir is made again and again by somebody who isn't an administrator."
}

# Deletes a folder of Vibe Worker's own, if administrators have made it. Answers whether nothing is there any more.
function Remove-OwnFolder([string]$Dir) {
  $there = Open-Folder $Dir -Erase
  if (-not $there) { return $true }
  try {
    if (-not (Test-MadeByAdmins $there)) { return $false }
    try { $there.Delete('') } catch { throw $_.Exception.GetBaseException() }
    return $true
  } finally { $there.Dispose() }
}

# The program folder, before a file is copied into it: there and closed from its first moment, in Program Files by the list that
# Windows gives it. One that is closed already stays as it is, and so does what is in it. (Assert-Usable has let no other pass but
# an empty one.)
function New-ProgramFolder([string]$Dir) {
  $there = Test-Path -LiteralPath $Dir
  if ($there -and (Test-Closed $Dir)) { return }
  if (Test-InProgramFiles $Dir) {
    New-Item -ItemType Directory -Path $Dir | Out-Null
    # What was looked at before still has to be so.
    Assert-AdminsAbove $Dir
    Assert-ProgramClosed $Dir
    return
  }
  $rules = New-List @($UsersSid, 'ReadAndExecute')
  try {
    if ($there) { [IO.Directory]::Delete((Get-FullName $Dir)) }
    New-ClosedFolder (Get-FullName $Dir) $rules | Out-Null
  } catch { throw "$Dir can't be used: Windows can't make it anew ($($_.Exception.GetBaseException().Message))." }
  # What was looked at before still has to be so.
  Assert-RealPath $Dir
  if (-not (Test-Closed $Dir) -or (Get-ChildItem -LiteralPath $Dir -Force | Select-Object -First 1)) {
    throw "$Dir can't be used: somebody else has just made it. Run the setup program again."
  }
  Assert-AdminsAbove $Dir
}

# Whether a folder is there with the administrators as its owners and exactly this list.
function Test-FolderAccess([string]$Dir, $Rules) {
  $there = Get-Item -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
  if (-not $there -or $there.LinkType -or -not $there.PSIsContainer) { return $false }
  return (Get-AccessSummary (Read-Access $there)) -eq (Get-AccessSummary (New-Access $there $Rules))
}

# Gives the folders to the worker's account and to the person at setup, with everything in them. -NewKey: the page gets another key,
# for the person at setup isn't the one from before. Nothing is done when each folder is right already, as with every update that
# changes neither of the two: then all that is in there is right, too, for a folder gets its list last.
#
# Else they stay in the hand of this script all the while (Open-Folder). What can't be put aside, an old key that can't go, and links
# end it while nothing is changed yet. Then only administrators get in, and each folder is for the others again when it is done.
function Set-AllFolders([string]$Worker, [string]$Who, [switch]$NewKey) {
  $lists = [ordered]@{
    $SettingsDir = New-List @($Worker, 'Modify')
    $PageDir = New-List @($Worker, 'Modify') @($UsersSid, 'ReadAndExecute')
    $KeyDir = New-List @($Worker, 'ReadAndExecute') @($Who, 'ReadAndExecute')
    $LogsDir = New-List @($Worker, 'Modify') @($Who, 'ReadAndExecute')
  }
  $closed = New-List
  $file = Join-Path $KeyDir 'page.key'
  if (-not $NewKey -and -not (@($lists.Keys) | Where-Object { -not (Test-FolderAccess $_ $lists[$_]) }) -and
      (Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file -Force).Length -eq 32) {
    Write-Log 'The folders are right already.'
    return
  }
  $held = [ordered]@{}
  try {
    foreach ($dir in $SettingsDir, $PageDir) { $held[$dir] = Open-OwnFolder $dir }
    $page = $held[$PageDir]
    (Open-OwnFolder $LogsDir $page).Dispose()
    $there = Open-OwnFolder $KeyDir $page
    try {
      $old = $there.Item('page.key', $false)
      $fresh = $NewKey -or -not $old -or $old.Length -ne 32
      if ($old) { $old.Dispose(); if ($fresh) { $there.Item('page.key', $true).Dispose() } }
    } finally { $there.Dispose() }
    foreach ($dir in $SettingsDir, $PageDir) { $held[$dir].LookInside(@()) }

    foreach ($dir in $SettingsDir, $PageDir) { $held[$dir].SetList((Get-ListText $closed 'top')) }
    # (Until now somebody could still put another folder in the place of these two.)
    foreach ($dir in $KeyDir, $LogsDir) { $held[$dir] = Open-OwnFolder $dir $page }
    foreach ($dir in $KeyDir, $LogsDir) { $held[$dir].SetList((Get-ListText $closed 'top')) }
    foreach ($dir in $held.Keys) { $held[$dir].SetInside((Get-ListText $closed 'folder'), (Get-ListText $closed 'file'), @($KeyDir, $LogsDir), $null) | Out-Null }

    foreach ($dir in $SettingsDir, $PageDir, $LogsDir, $KeyDir) {
      if ($dir -eq $KeyDir -and $fresh) {
        $old = $held[$dir].Item('page.key', $true)
        if ($old) { try { $old.Delete('') } finally { $old.Dispose() } }
        $key = New-Object byte[] 32
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($key)
        $held[$dir].MakeFile('page.key', (Get-ListText $closed 'file'), $key)
      }
      $held[$dir].SetInside((Get-ListText $lists[$dir] 'folder'), (Get-ListText $lists[$dir] 'file'), @($KeyDir, $LogsDir), $null) | Out-Null
      $held[$dir].SetList((Get-ListText $lists[$dir] 'top'))
      Write-Log "Access to $dir is now: $(Get-AccessSummary (Get-Access $held[$dir]))."
    }
  } catch { throw $_.Exception.GetBaseException() } finally { foreach ($folder in $held.Values) { $folder.Dispose() } }
}

# Somebody has chosen how it runs. By another word in there the worker knows that, and what was chosen on its page before doesn't wait
# any more (server/src/worker/app.ts, lookAtSetup). It lies in the program folder: nobody but administrators changes anything there or in
# the folders above (Assert-Usable), so this goes by its path. And whoever the worker runs as can read there, or it couldn't start.
function Write-Chosen([string]$Dir) {
  try { [IO.File]::WriteAllText((Join-Path $Dir 'chosen.txt'), [guid]::NewGuid().ToString('N')) }
  catch { Write-Log "What was chosen on the page before may still wait: $($_.Exception.Message)" }
}

# ------------------------------ the ways to call it ------------------------------

function Stop-ForFiles([string]$Dir) {
  Assert-Usable $Dir $Mode
  try { Stop-Worker $Dir } catch {
    $failed = $_
    Resume-Worker
    $script:Code = 2
    throw $failed
  }
  New-ProgramFolder $Dir
}

function Set-Mode([string]$Dir) {
  Assert-Usable $Dir $Mode
  $who = Find-Person
  $account = $LocalServiceSid
  if ($Update -and (Get-Stored 'Account') -eq $SystemSid) { $account = $SystemSid }
  # Whose the folders are until now: nobody's when there was no Vibe Worker.
  $whoBefore = Get-Stored 'TrayUser'
  $before = if ((Get-Stored 'ServiceMode') -eq '1') { Get-Stored 'Account' } else { $whoBefore }
  $newKey = $who -ne $whoBefore
  $wasTray = (Get-Stored 'ServiceMode') -eq '0'

  $given = $early = $false
  try {
    # (It can have been in another folder until now.)
    $task = Get-WorkerTask
    if ($task -and (Get-TaskFolder $task) -ne (Get-FullName $Dir)) { Stop-Worker (Get-TaskFolder $task) -ButIcons }
    Stop-Worker $Dir -ButIcons

    Protect-ProgramFolder $Dir $SettingsDir | Out-Null
    # The cards can take two minutes, and the entry of the tray app's person is gone by then: if the PC goes off meanwhile the
    # icon, and with it the worker, starts by this one.
    if ($Mode -eq 'background' -and $wasTray -and -not $Update) { Set-SignIn $Dir; $early = $true }
    # (Only from a folder that is closed is anything started as SYSTEM.)
    if ($Mode -eq 'background' -and -not $Update) { $account = Find-Account $Dir }
    $given = $true
    $worker = if ($Mode -eq 'tray') { $who } else { $account }
    Set-AllFolders $worker $who -NewKey:$newKey

    Register-Updater $Dir $worker
    if ($Mode -eq 'background') { Register-Worker $Dir $account }
    elseif (Get-WorkerTask) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
    # From here on the folders fit the task.
    $given = $false

    Set-Stored 'ServiceMode' 'DWord' ([int]($Mode -eq 'background'))
    Set-Stored 'TrayUser' 'String' $who
    Set-Stored 'Account' 'String' $account
    if (-not $Update) { Write-Chosen $Dir }

    if ($Mode -eq 'background') {
      if (-not $Update -and -not $early) { Set-SignIn $Dir }
      Start-ScheduledTask -TaskName $TaskName
      # (The person of the tray app until now can be another one than whoever does this, and their own icon isn't asked.)
      if ($whoBefore -and ($wasTray -or $whoBefore -in @(Get-LoadedAccounts))) { Set-PersonSignIn $whoBefore $Dir $false }
      $now = "Vibe Worker runs in the background, as $(Get-AccountName $account)."
    } else {
      # (When the PC went off during a change to the background the entry for everybody can be the only one that starts the icon.)
      if (-not $Update) {
        Remove-SignIn 'HKEY_LOCAL_MACHINE'
        if ($whoBefore -and $whoBefore -ne $who) { Set-PersonSignIn $whoBefore $Dir $false }
        if ($SignIn) { Set-PersonSignIn $who $Dir ($SignIn -eq 'on') }
      }
      $now = "Vibe Worker runs while $(Get-AccountName $who) is signed in."
    }
    Clear-Stopped
    Write-Host $now
  } catch {
    $failed = $_
    if ($early -and (Get-Stored 'ServiceMode') -eq '0') {
      try { Remove-SignIn 'HKEY_LOCAL_MACHINE' } catch { Write-Log "The icon still starts for everybody: $($_.Exception.Message)" }
    }
    # The PC goes on helping as before, so the folders are again for the account that it did that with. In the same order: where
    # the change came to an end, this may too, and what comes after was not changed.
    if ($given -and $before) {
      try { Set-AllFolders $before $whoBefore -NewKey:$newKey } catch { Write-Log "Not all folders have their list from before: $($_.Exception.Message)" }
      try { Register-Updater $Dir $before } catch { Write-Log "The task that updates is not for the account from before: $($_.Exception.Message)" }
    }
    Resume-Worker
    throw $failed
  }
}

# There is no second try, for the uninstaller is gone afterwards: so whatever can't go keeps nothing else from it. What starts at
# sign-in comes first: nothing may start from the program folder once that isn't Vibe Worker's any more.
function Remove-Worker([string]$Dir) {
  $left = New-Object Collections.Generic.List[string]
  function Try-To([string]$What, [scriptblock]$Do) {
    try { & $Do } catch {
      Write-Log "${What}: $($_.Exception.Message) $($_.ScriptStackTrace)"
      $left.Add("$What ($($_.Exception.Message.Trim().TrimEnd('.')))")
    }
  }
  $who = Get-Stored 'TrayUser'
  # (Before the others, so that it installs nothing meanwhile.)
  Try-To 'the task that updates it' {
    if (Get-ScheduledTask -TaskName $UpdaterTaskName -TaskPath '\' -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $UpdaterTaskName
      Unregister-ScheduledTask -TaskName $UpdaterTaskName -Confirm:$false
    }
  }
  Try-To 'what starts its icon at sign-in' { Remove-SignIn 'HKEY_LOCAL_MACHINE' }
  if ($who) {
    Try-To "what starts it when $(Get-AccountName $who) signs in" {
      Use-Registry $who { param($part) Remove-SignIn "HKEY_USERS\$part"; Remove-Kept $part }
    }
  }
  Try-To 'its programs' { Stop-Worker $Dir }
  Try-To 'its task' { if (Get-WorkerTask) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false } }
  foreach ($sid in @(Get-LoadedAccounts | Where-Object { Test-PersonSid $_ })) { Try-To "what its icon has kept for $(Get-AccountName $sid)" { Remove-Kept $sid } }
  Remove-CardsTests $Dir
  Try-To 'its values in the registry' { if (Test-Path -LiteralPath $RegistryKey) { Remove-Item -LiteralPath $RegistryKey -Recurse -Force } }
  foreach ($own in @($PageDir) + @(if ($RemoveData) { $SettingsDir })) {
    Try-To $(if ($own -eq $PageDir) { "the folder of its page, $own" } else { "its settings with the key by which your Vibe server knows this computer, $own" }) {
      if (-not (Remove-OwnFolder $own)) { Write-Host "$own was not made by an administrator, and is left there." }
    }
  }
  if ($left.Count) { throw "Still there: $($left -join '; ')." }
}

try {
  if (@($Check, $Stop, $Resume, $Uninstall, ($Mode -and -not $Check) | Where-Object { $_ }).Count -ne 1) { throw 'It needs one of -Check, -Stop, -Resume, -Mode and -Uninstall.' }
  $me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Only an administrator can do this.' }
  if ($Check -or $Stop) {
    if (-not $AppDir) { throw '-AppDir is missing.' }
    if ($Stop) { Stop-ForFiles $AppDir } else { Assert-Usable $AppDir $Mode }
  } elseif ($Resume) { Resume-AsBefore } elseif ($Uninstall) { Remove-Worker $PSScriptRoot } else { Set-Mode $PSScriptRoot }
  exit 0
} catch {
  Write-Log $_.ScriptStackTrace
  Write-Host $_.Exception.Message
  exit $Code
}
