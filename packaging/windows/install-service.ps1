<#
.SYNOPSIS
  Installs Vibe to start at boot in the background (Windows Task Scheduler, running as SYSTEM).

.DESCRIPTION
  Run from an elevated PowerShell, in the folder you extracted the Vibe zip to:

      powershell -ExecutionPolicy Bypass -File .\install-service.ps1

  The script:
    1. copies vibe.exe, ffmpeg, ffprobe and the web app into -InstallDir (default C:\Program Files\Vibe, or C:\Program Files\Kinora if an earlier install is there),
       a folder only administrators can change. A task that runs as SYSTEM must never start a program
       from a folder ordinary users can write to (such as Downloads);
    2. registers a scheduled task "Vibe" that starts at boot as SYSTEM, has no run-time limit, and is
       started again within 5 minutes if it ever exits (to stop it for good: Disable-ScheduledTask Vibe);
    3. opens the port in Windows Firewall (TCP, plus UDP 1900 for DLNA discovery and UDP 8484, by which computers
       that are to help with converting find this server);
    4. starts it now.

  Run it again from a newer zip to upgrade: it stops the task, replaces the program files and starts it
  again. Data (database, artwork, logs) lives in %ProgramData%\Vibe. On a machine set up before the rename to Vibe
  the old %ProgramData%\Kinora (or %ProgramData%\MediaMax) folder is renamed to %ProgramData%\Vibe while Vibe is
  stopped, and the old "Kinora"/"MediaMax" task and firewall rules are replaced by the Vibe ones. If the folder
  cannot be renamed it is left where it is and used from there.

  Uses only what ships with Windows (Task Scheduler and Windows Firewall); no service wrapper.

.PARAMETER Uninstall
  Stops and removes the task and the firewall rules, and deletes -InstallDir. Data in %ProgramData%\Vibe
  is kept unless -RemoveData is also given. A data folder chosen with VIBE_DATA is then deleted with everything in it,
  but never a whole drive, somebody's whole user folder or one of Windows' own: the script says so and deletes no data.

.PARAMETER Port
  HTTP port (default 8484). A non-default port is stored in the machine environment variable VIBE_PORT
  (the server also reads the former KINORA_PORT and MEDIAMAX_PORT; VIBE_PORT wins).

.PARAMETER User
  Run the service as this Windows account (for example "nasuser", "PC-NAME\nasuser" or "DOMAIN\nasuser")
  instead of SYSTEM. Needed for network shares (\\nas\media) that ask for a username and password: SYSTEM
  connects as the computer and is usually refused, and has no mapped drive letters. The account's password is
  read from -PasswordFile, or asked for. Use an administrator account if Admin > Updates should be able to install
  updates by itself.

.PARAMETER PasswordFile
  A file holding the -User account's password (one line). It is deleted after reading.

.PARAMETER System
  Go back to running the service as SYSTEM. Without -User or -System, an existing install keeps its account.

.PARAMETER AllNetworkProfiles
  Also open the firewall on networks Windows classifies as Public. By default only Private and Domain
  networks are opened.

.EXAMPLE
  .\install-service.ps1
.EXAMPLE
  .\install-service.ps1 -Port 9000 -AllNetworkProfiles
.EXAMPLE
  .\install-service.ps1 -User nasuser
.EXAMPLE
  .\install-service.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  [switch]$Uninstall,
  [switch]$RemoveData,
  [ValidateRange(1, 65535)][int]$Port = 8484,
  # Default: Program Files\Vibe, or Program Files\Kinora when an earlier install is already there (see below).
  [string]$InstallDir = '',
  [switch]$AllNetworkProfiles,
  [string]$User = '',
  [string]$PasswordFile = '',
  [switch]$System
)

$ErrorActionPreference = 'Stop'
if (-not $InstallDir) {
  $legacyDir = Join-Path $env:ProgramFiles 'Kinora'
  $InstallDir = if ((Test-Path (Join-Path $legacyDir 'vibe.exe')) -or (Test-Path (Join-Path $legacyDir 'kinora.exe'))) { $legacyDir } else { Join-Path $env:ProgramFiles 'Vibe' }
}
$TaskName = 'Vibe'
$RuleName = 'Vibe'
# Names used before the rename to Vibe: their task, firewall rules and processes are replaced.
$LegacyNames = 'Kinora', 'MediaMax'
$EnvNames = 'VIBE', 'KINORA', 'MEDIAMAX'

function Get-EnvSetting([string]$Name) {
  foreach ($p in $EnvNames) {
    $v = [Environment]::GetEnvironmentVariable("${p}_$Name")
    if ($v) { return $v }
  }
  return $null
}

# Same rule as the server (server/src/config.ts): VIBE_DATA (or KINORA_DATA / MEDIAMAX_DATA), else %ProgramData%\Vibe,
# else a folder still named Kinora or MediaMax. A variable in it (%SystemDrive%\Vibe\data) is resolved.
$CustomData = [Environment]::ExpandEnvironmentVariables("$(Get-EnvSetting 'DATA')")
function Find-DataDir {
  if ($CustomData) { return $CustomData }
  foreach ($n in @('Vibe') + $LegacyNames) {
    $d = Join-Path $env:ProgramData $n
    if (Test-Path $d) { return $d }
  }
  return Join-Path $env:ProgramData 'Vibe'
}
$DataDir = Find-DataDir

# Rename %ProgramData%\Kinora (or \MediaMax) to %ProgramData%\Vibe. Only while Vibe is stopped, and only when no Vibe
# folder exists yet; if Windows refuses (a file still open), the old folder stays in use.
function Move-LegacyData {
  if ($CustomData) { return }
  $new = Join-Path $env:ProgramData 'Vibe'
  if (Test-Path $new) { return }
  foreach ($n in $LegacyNames) {
    $old = Join-Path $env:ProgramData $n
    if (-not (Test-Path $old)) { continue }
    try {
      Rename-Item -LiteralPath $old -NewName 'Vibe' -ErrorAction Stop
      Write-Host "Moved the data folder $old to $new."
      $script:DataDir = $new
    } catch {
      Write-Host "Could not rename $old to $new ($($_.Exception.Message)); Vibe keeps using $old." -ForegroundColor Yellow
    }
    return
  }
}

function Clear-PortVariables {
  foreach ($p in $EnvNames) {
    $v = "${p}_PORT"
    if ([Environment]::GetEnvironmentVariable($v, 'Machine')) { [Environment]::SetEnvironmentVariable($v, $null, 'Machine') }
  }
}

# Tasks registered before the rename ("Kinora", "MediaMax").
function Get-LegacyTasks { foreach ($n in $LegacyNames) { Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue } }

# An install made before the rename: remove its task, firewall rules and processes (its data is moved, see above).
function Remove-LegacyInstall {
  foreach ($t in Get-LegacyTasks) {
    Stop-ScheduledTask -TaskName $t.TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $t.TaskName -Confirm:$false
    Write-Host "Removed the old '$($t.TaskName)' scheduled task."
  }
  Get-Process -Name 'kinora', 'mediamax' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  foreach ($n in $LegacyNames) { Get-NetFirewallRule -DisplayName "$n*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Please run this script as Administrator (right-click PowerShell > Run as administrator).' -ForegroundColor Red
  exit 1
}

# The account an existing service runs as (kept on upgrade unless -User or -System says otherwise).
# A task from before the rename counts too: its account carries over to the new "Vibe" task.
$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$legacyTask = Get-LegacyTasks | Select-Object -First 1
$existingUser = if ($existingTask) { $existingTask.Principal.UserId } elseif ($legacyTask) { $legacyTask.Principal.UserId } else { $null }
$isAccount = $existingUser -and $existingUser -notmatch '^(NT AUTHORITY\\)?SYSTEM$'

function Stop-Vibe {
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($task) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  }
  # Also stop copies started by hand (Vibe.cmd, the tray app) from the install folder, so files can be replaced.
  $dir = $InstallDir.TrimEnd('\')
  # Read each process's path once: a process that exits between two reads returns a null path the second time,
  # which made Split-Path throw and the upgrade fail.
  foreach ($p in @(Get-Process -Name 'vibe', 'kinora' -ErrorAction SilentlyContinue)) {
    $exe = $null
    try { $exe = $p.Path } catch { }
    if ($exe -and ((Split-Path $exe -Parent) -ieq $dir)) {
      Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Seconds 2
}

function Remove-FirewallRules {
  Get-NetFirewallRule -DisplayName "$RuleName (*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}

# Each step in words, for whoever runs this with -Verbose.
function Write-Log([string]$Message) { Write-Verbose $Message }

# From here to Get-PlaceWarning word for word as in the setup program's tray-data-access.ps1 (not in the zip):
# server/test/setup-scripts.test.ts compares them.
$SystemSid = 'S-1-5-18'; $AdminsSid = 'S-1-5-32-544'; $UsersSid = 'S-1-5-32-545'
$Admins = New-Object Security.Principal.SecurityIdentifier $AdminsSid
# Windows' installer, to whom the drive with Windows and Program Files belong.
$InstallerSid = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'

function New-Rule([string]$Sid, [Security.AccessControl.FileSystemRights]$Rights) {
  New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier $Sid),
    $Rights, [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
    [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
}

# Windows PowerShell has these two on the file or folder itself, PowerShell 7 as extension methods. Not Set-Acl: it
# would also try to write an empty owner.
function Get-Access($Item) {
  if ($Item.PSObject.Methods['GetAccessControl']) { return $Item.GetAccessControl('Access, Owner') }
  return [IO.FileSystemAclExtensions]::GetAccessControl($Item, 'Access, Owner')
}
function Set-Access($Item, $Acl) {
  if ($Item.PSObject.Methods['SetAccessControl']) { $Item.SetAccessControl($Acl) }
  else { [IO.FileSystemAclExtensions]::SetAccessControl($Item, $Acl) }
}

# "owner SID; protected; SID rights inheritance [inherited]; ..." in a fixed order, to compare access with the one wanted.
function Get-AccessSummary($Acl) {
  $rules = foreach ($r in $Acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    '{0} {1} {2} 0x{3:x} {4}{5}' -f $r.AccessControlType, $r.IdentityReference.Value, $r.InheritanceFlags, [int]$r.FileSystemRights,
      $r.PropagationFlags, $(if ($r.IsInherited) { ' inherited' } else { '' })
  }
  $head = if ($Acl.AreAccessRulesProtected) { 'protected' } else { 'inherits' }
  return (@("owner $($Acl.GetOwner([Security.Principal.SecurityIdentifier]))", $head) + @($rules | Sort-Object)) -join '; '
}

# A whole access list, and Administrators as the owner: exactly these entries and nothing inherited or, without entries,
# only what the folder above hands down.
function New-Access($Item, $Rules, [switch]$ListOnly) {
  $acl = if ($Item.PSIsContainer) { New-Object Security.AccessControl.DirectorySecurity } else { New-Object Security.AccessControl.FileSecurity }
  $acl.SetAccessRuleProtection([bool]$Rules, $false)
  foreach ($rule in $Rules) { $acl.AddAccessRule($rule) }
  if (-not $ListOnly) { $acl.SetOwner($Admins) }
  return $acl
}

# Sets that for one file or folder, list and owner in one step. A list without administrators in it answers "access
# denied": then the item is given to them first, once, and as its owners they may set the list (but not the owner again).
function Set-ItemAccess($Item, $Rules) {
  try { Set-Access $Item (New-Access $Item $Rules) } catch [UnauthorizedAccessException] {
    Write-Log "$($Item.FullName) is given to Administrators first: $($_.Exception.Message)"
    & takeown.exe /F $Item.FullName /A | Out-Null
    Set-Access $Item (New-Access $Item $Rules -ListOnly)
  }
}

# Replaces a folder's access list in one step (no moment where ProgramData's "Users: read" applies), and its owner in the
# same step, because an owner may always change the list. The folder alone: what is in it is up to the caller. $false when
# all of it was right already.
function Set-ExactAccess([string]$Dir, $Rules) {
  $folder = Get-Item -LiteralPath $Dir -Force
  $was = try { Get-AccessSummary (Get-Access $folder) } catch [UnauthorizedAccessException] { 'not readable' }
  if ($was -eq (Get-AccessSummary (New-Access $folder $Rules))) {
    Write-Log "Access to $Dir is already right: $was."
    return $false
  }
  Write-Log "Access to $Dir was: $was."
  Set-ItemAccess $folder $Rules
  Write-Log "Access to $Dir is now: $(Get-AccessSummary (Get-Access $folder))."
  return $true
}

# A folder's whole path, without a backslash at the end. "D:" alone would mean the folder last used on that drive.
function Get-FullName([string]$Dir) { return [IO.Path]::GetFullPath($Dir.TrimEnd('\') + '\').TrimEnd('\') }

# Whether a folder lies in another one, by their paths. $false for one and the same folder.
function Test-Inside([string]$Dir, [string]$Parent) {
  return (Get-FullName $Dir).StartsWith("$(Get-FullName $Parent)\", [StringComparison]::OrdinalIgnoreCase)
}

# A whole drive (D:\) or network share, not a folder on it: most of what is there isn't Vibe's.
function Test-WholeDrive([string]$Dir) {
  $full = Get-FullName $Dir
  return $full -eq [IO.Path]::GetPathRoot("$full\").TrimEnd('\')
}

# True only for a folder that really lies in one of the two Program Files folders, where Windows itself lets only
# administrators change anything: not for "C:\Program Files Vibe", and not for a link in there to another place.
function Test-UnderProgramFiles([string]$Dir) {
  foreach ($kind in 'ProgramFiles', 'ProgramFilesX86') {
    $root = [Environment]::GetFolderPath($kind).TrimEnd('\')
    if (-not $root -or -not (Test-Inside $Dir $root)) { continue }
    for ($d = Get-FullName $Dir; $d.Length -gt $root.Length; $d = [IO.Path]::GetDirectoryName($d)) {
      if ([IO.File]::GetAttributes($d) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    }
    return $true
  }
  return $false
}

# Only a folder of Vibe's own may be locked, or deleted when Vibe is uninstalled. Never one of these: a whole drive; Program
# Files (both), the Windows folder, ProgramData, the folder with the users' profiles, or a folder that one of them lies in; a
# person's profile folder; for the lock also the data folder or a folder in it, because the account Vibe runs as has to change
# what is in there. Then nothing is changed. A lock counts as failed: the reason is in setup's log (install-service.ps1 says
# it in red), setup shows its error and registers no updater, and Vibe is set up all the same. -Whose: the program's name,
# for the sentence.
function Assert-OwnFolder([string]$Dir, [string]$DataDir, [string]$Whose = "Vibe's") {
  $full = Get-FullName $Dir
  if (Test-WholeDrive $full) { throw "$full is a whole drive, not a folder of $Whose own." }
  $profiles = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList').ProfilesDirectory
  $places = @('ProgramFiles', 'ProgramFilesX86', 'Windows', 'CommonApplicationData' | ForEach-Object { [Environment]::GetFolderPath($_) }) + @($profiles)
  foreach ($place in $places | Where-Object { $_ }) {
    if ($full -eq (Get-FullName $place) -or (Test-Inside $place $full)) { throw "$full is not a folder of $Whose own: it is or contains $place." }
  }
  if ([IO.Path]::GetDirectoryName($full) -eq (Get-FullName $profiles)) { throw "$full is a person's folder, not one of $Whose own." }
  if ($DataDir -and ($full -eq (Get-FullName $DataDir) -or (Test-Inside $full $DataDir))) {
    throw "$full is the data folder or lies in it ($DataDir), where the account Vibe runs as has to change files."
  }
}

# What is in a folder, except for $LeaveOut, from the top down and one at a time: in a pipeline a folder is looked into
# only after the next command has dealt with the folder itself. A link to another place ends it: what is there is not
# Vibe's to change.
function Get-FolderItems([string]$Dir, [string]$LeaveOut) {
  foreach ($item in @(Get-ChildItem -LiteralPath $Dir -Force)) {
    if ($item.FullName -eq $LeaveOut) { continue }
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $item.LinkType) { throw "$($item.FullName) is a link to another place." }
    $item
    if ($item.PSIsContainer) { Get-FolderItems $item.FullName $LeaveOut }
  }
}

# What an access list allows, in a fixed order, wherever an entry comes from.
function Get-Rights($Rules) {
  $rights = foreach ($r in $Rules) { '{0} {1} 0x{2:x}' -f $r.AccessControlType, $r.IdentityReference.Value, [int]$r.FileSystemRights }
  return @($rights | Sort-Object) -join '; '
}

# Only SYSTEM and Administrators may change the program folder and what is in it; others may read and start it. Answers
# 'program-files' where Windows sees to that itself and nothing is changed, else 'locked'. Fails when it isn't so in the end,
# for instance on a drive that has no access lists (exFAT). A data folder that lies in there is left out: it has a list of
# its own, which lets nobody else in.
function Protect-ProgramFolder([string]$Dir, [string]$DataDir) {
  Assert-OwnFolder $Dir $DataDir
  if (Test-UnderProgramFiles $Dir) {
    Write-Log "$Dir is under Program Files: Windows protects it."
    return 'program-files'
  }
  $Dir = Get-FullName $Dir
  $leaveOut = if ($DataDir) { Get-FullName $DataDir } else { '' }
  # Links are looked for while nothing is changed yet, because Windows hands down a folder's entries by itself. A folder in
  # there that administrators can't look into ends this first look early, and is dealt with below.
  try { Get-FolderItems $Dir $leaveOut | Out-Null } catch [UnauthorizedAccessException] { }
  $rules = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'), (New-Rule $UsersSid 'ReadAndExecute'))
  Set-ExactAccess $Dir $rules | Out-Null
  # Also when the folder itself was right already: a file in it may still have entries or an owner of its own.
  Get-FolderItems $Dir $leaveOut | ForEach-Object { Set-ItemAccess $_ }
  # Read back: a lock that didn't take must be noticed. Only the folder itself inherits nothing.
  $wanted = Get-Rights $rules
  $n = 0
  foreach ($item in @(Get-Item -LiteralPath $Dir -Force) + @(Get-FolderItems $Dir $leaveOut)) {
    $acl = Get-Access $item
    if ($acl.GetOwner($Admins.GetType()).Value -ne $AdminsSid -or $acl.AreAccessRulesProtected -ne ($n -eq 0) -or
        (Get-Rights $acl.GetAccessRules($true, $true, $Admins.GetType())) -ne $wanted) {
      throw "$($item.FullName) is not as it was set: $(Get-AccessSummary $acl)."
    }
    $n++
  }
  Write-Log "Access to all $($n - 1) files and folders inside is now the same."
  return 'locked'
}

function Get-AccountName([string]$Sid) {
  try { return (New-Object Security.Principal.SecurityIdentifier $Sid).Translate([Security.Principal.NTAccount]).Value } catch { return $Sid }
}

# From here to Get-PlaceWarning: whether others than administrators and Windows can change where a program folder is.

# Whether a folder is on a drive of this PC. Windows is asked for the drive: a network share isn't one, nor is a letter that
# stands for a folder, and of neither can it be said here what lies above it.
function Test-OnDrive([string]$Dir) {
  $drive = [IO.Path]::GetPathRoot("$(Get-FullName $Dir)\").TrimEnd('\')
  return $drive -match '^[a-z]:$' -and [bool](Get-CimInstance Win32_Volume -Filter "DriveLetter='$drive'")
}

# The folders above one, from the drive down, as far as they are there.
function Get-FoldersAbove([string]$Dir) {
  $above = @(for ($d = [IO.Path]::GetDirectoryName((Get-FullName $Dir)); $d; $d = [IO.Path]::GetDirectoryName($d)) { $d })
  for ($i = $above.Count - 1; $i -ge 0; $i--) {
    try { Get-Item -LiteralPath $above[$i] -Force } catch [Management.Automation.ItemNotFoundException] { return }
  }
}

# A list that can't be read is never taken for a good one.
function Read-Access($Item) {
  try { return Get-Access $Item } catch { throw "$($Item.FullName) can't be used: Windows doesn't say who may change it ($($_.Exception.GetBaseException().Message))." }
}

# Who besides administrators and Windows could change where a folder is or who may open it: its owner, and whoever may delete
# it or what is in it, set its list or take it over. Not whoever may add something: on a drive, as Windows makes it, every
# account may. Nor does what only comes down to things in there count, and a drive itself can't be deleted. -Program: for the
# program folder and what is in it, where nobody else may add or write anything either.
function Find-Stranger($Folder, [switch]$Program) {
  $trusted = $AdminsSid, $SystemSid, $InstallerSid
  $acl = Read-Access $Folder
  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier])
  if (-not $owner) { return 'somebody unknown' }
  if ($owner.Value -notin $trusted) { return $owner.Value }
  # Delete what is in it, set its list, take it over, everything; delete it.
  $rights = 0x40 -bor 0x40000 -bor 0x80000 -bor 0x10000000
  if ($Folder.Parent -or $Program) { $rights = $rights -bor 0x10000 }
  # Write or add a file, add to one or add a folder, write what belongs to it (two kinds), write in one word.
  if ($Program) { $rights = $rights -bor 0x2 -bor 0x4 -bor 0x10 -bor 0x100 -bor 0x40000000 }
  foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ([string]$rule.AccessControlType -ne 'Allow' -or ([int]$rule.PropagationFlags -band 2) -or $rule.IdentityReference.Value -in $trusted) { continue }
    if ([int]$rule.FileSystemRights -band $rights) { return $rule.IdentityReference.Value }
  }
}

# The first folder above one, from the drive down, that somebody else can change, and who; nothing when there is none.
function Find-OpenAbove([string]$Dir) {
  foreach ($folder in Get-FoldersAbove $Dir) {
    $who = Find-Stranger $folder
    if ($who) { return [pscustomobject]@{ Folder = $folder; Who = $who } }
  }
}

# The first folder above one that isn't there yet, if somebody else could change it as soon as setup has made it, and who. It gets
# what the last folder that is there hands down to new ones, and it is the administrators' own: what is handed down for whoever
# makes it (S-1-3-0) is theirs. The rights are those that Find-Stranger looks for.
function Find-OpenLater([string]$Dir) {
  $above = @(Get-FoldersAbove $Dir)
  $names = (Get-FullName $Dir) -split '\\'
  # (The last name is the program folder's, which gets a list of its own.)
  if (-not $above -or $above.Count -ge $names.Count - 1) { return }
  $last = $above[-1]
  $trusted = $AdminsSid, $SystemSid, $InstallerSid, 'S-1-3-0'
  $rights = 0x40 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x10000000
  foreach ($rule in (Read-Access $last).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    # (An entry without the 1 counts for files at most.)
    if ([string]$rule.AccessControlType -ne 'Allow' -or -not ([int]$rule.InheritanceFlags -band 1) -or $rule.IdentityReference.Value -in $trusted) { continue }
    if ([int]$rule.FileSystemRights -band $rights) {
      $new = [pscustomobject]@{ FullName = $names[0..$above.Count] -join '\'; Parent = $last; Root = $last.Root }
      return [pscustomobject]@{ Folder = $new; Who = $rule.IdentityReference.Value; Later = $true }
    }
  }
}

# Where a program can lie instead, when others may change this folder.
function Get-OtherPlaces([string]$Dir, $Folder, [string]$Name) {
  $programs = [Environment]::GetFolderPath('ProgramFiles')
  $places = @(
    # (The drive is looked at first, so with a folder on it the drive itself was good.)
    if ($Folder.Parent) { Join-Path $Folder.Root.FullName $Name }
    if ($programs -ne $Folder.FullName -and -not (Test-Inside $programs $Folder.FullName)) { "$(if (Test-Inside $Dir $programs) { 'another' } else { 'a' }) folder in $programs" }
  )
  if (-not $places) { return 'Choose a folder on another drive.' }
  return "Choose $($places -join ' or ')."
}

# For Vibe itself that is a warning and no refusal: the folder above that others can change, who can, and a sentence that names
# a place that works; nothing when all is well. A look that fails stops nothing. Each way the log has one line.
function Get-PlaceWarning([string]$Dir) {
  $about = "The folders above $Dir"
  try {
    if (-not (Test-OnDrive $Dir)) { throw 'that is no drive of this PC' }
    $open = Find-OpenAbove $Dir
    if (-not $open) {
      # Behind a link the folder is somewhere else, and what is above it there hasn't been looked at.
      foreach ($folder in Get-FoldersAbove $Dir) {
        if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$($folder.FullName) is a link to another place" }
      }
      $open = Find-OpenLater $Dir
    }
    if ($open) {
      $warning = [pscustomobject]@{ Folder = $open.Folder.FullName; Who = (Get-AccountName $open.Who); Places = (Get-OtherPlaces $Dir $open.Folder 'Vibe') }
      $new = if ($open.Later) { " isn't there yet, and a new folder there" }
      Write-Log "${about}: $($warning.Folder)$new can also be changed by $($warning.Who). $($warning.Places)"
      return $warning
    }
    Write-Log "${about}: only administrators and Windows can change them."
  } catch { Write-Log "${about}: who can change them isn't known: $($_.Exception.Message)" }
}

# Deletes a folder and what is in it, except for $Keep when that lies in there. A link on the way to $Keep stays too, for
# what is behind it isn't Vibe's.
function Remove-Folder([string]$Dir, [string]$Keep) {
  if (-not $Keep -or -not (Test-Inside $Keep $Dir)) { Remove-Item -LiteralPath $Dir -Recurse -Force; return }
  foreach ($item in @(Get-ChildItem -LiteralPath $Dir -Force)) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Test-Inside $Keep $item.FullName)) { continue }
    if ($item.FullName -ne $Keep) { Remove-Folder $item.FullName $Keep }
  }
}

if ($Uninstall) {
  Stop-Vibe
  foreach ($t in Get-LegacyTasks) { Unregister-ScheduledTask -TaskName $t.TaskName -Confirm:$false }
  foreach ($n in $LegacyNames) { Get-NetFirewallRule -DisplayName "$n*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'."
  }
  Remove-FirewallRules
  Write-Host 'Removed firewall rules.'
  Clear-PortVariables
  $here = Get-FullName $PSScriptRoot
  # Not a path at all: then there is no such folder.
  $data = try { Get-FullName $DataDir } catch { '' }
  # The data goes only when asked, and only with a folder of Vibe's own: on a drive or in a person's folder there is more
  # than Vibe's data. Nor with the program folder while that is still needed (setup's uninstaller runs this script from it).
  $whyNot = ''
  if ($RemoveData) {
    try {
      Assert-OwnFolder $DataDir
      if ($data -eq $here) { throw "$data is the program folder too, and this script is running from it." }
    } catch { $whyNot = $_.Exception.Message }
  }
  $deleteData = $RemoveData -and -not $whyNot
  $program = ''
  if (Test-Path $InstallDir) {
    $program = Get-FullName (Resolve-Path $InstallDir).ProviderPath
    $leave = if ($here -eq $program) { 'This script is running from it.' }
      elseif ($data -eq $program -and -not $deleteData) { 'Your data is in the same folder.' }
      else { try { Assert-OwnFolder $program } catch { $_.Exception.Message } }
    if ($leave) {
      Write-Host "Leaving $InstallDir in place: $leave Delete Vibe's program files by hand."
    } else {
      Remove-Folder $program $(if (-not $deleteData) { $data })
      Write-Host "Removed Vibe from $InstallDir."
    }
  }
  if ($deleteData) {
    # A program folder in there that is still needed is left to setup's uninstaller.
    if (Test-Path -LiteralPath $data) {
      Remove-Folder $data $(if ($here -eq $program) { $program })
      Write-Host "Removed data in $DataDir."
    }
  } elseif ($RemoveData) {
    Write-Host "Your data was not deleted, it is still in ${DataDir}: $whyNot" -ForegroundColor Yellow
    Write-Host 'Delete what Vibe made there by hand: vibe.db, and the folders with artwork, logs, backups and so on.' -ForegroundColor Yellow
  } else {
    Write-Host "Your data is kept in $DataDir (use -RemoveData to delete it)."
  }
  exit 0
}

$source = (Resolve-Path $PSScriptRoot).Path.TrimEnd('\')
if (-not (Test-Path (Join-Path $source 'vibe.exe'))) {
  Write-Host "vibe.exe was not found next to this script ($source)." -ForegroundColor Red
  exit 1
}

# A service from before the rename that runs as a Windows account: the new "Vibe" task needs that account's password.
if (-not $existingTask -and $legacyTask -and $isAccount -and -not $User -and -not $System) {
  Write-Host "The old '$($legacyTask.TaskName)' task runs as $existingUser. Run this script again with -User $existingUser" -ForegroundColor Red
  Write-Host '(and its password, or -PasswordFile), or with -System to run Vibe as SYSTEM. Nothing was changed.' -ForegroundColor Red
  exit 2
}

# 1. Program files.
Stop-Vibe
Remove-LegacyInstall
Move-LegacyData
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$target = (Resolve-Path $InstallDir).Path.TrimEnd('\')
if ($source -ine $target) {
  if (Test-Path (Join-Path $target 'web')) { Remove-Item -Recurse -Force (Join-Path $target 'web') }
  Copy-Item -Path (Join-Path $source '*') -Destination $target -Recurse -Force
  # Renamed in earlier releases: Kinora.cmd became Vibe.cmd, kinora.exe became vibe.exe.
  foreach ($old in 'Kinora.cmd', 'kinora.exe') { Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $target $old) }
  Write-Host "Installed Vibe to $target."
}
$exe = Join-Path $target 'vibe.exe'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# The data folder is locked down once the task is registered (step 3), when the account it runs as is known
# (Set-DataAccess below). Vibe is set up also when this fails.
try { Protect-ProgramFolder $target $DataDir | Out-Null } catch {
  Write-Host "Other accounts on this PC can change Vibe's program folder ${target}: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Vibe is set up there all the same. Put it in a folder of its own on an NTFS drive, best under Program Files (-InstallDir).' -ForegroundColor Red
}
$warning = Get-PlaceWarning $target
if ($warning) {
  Write-Host "$($warning.Folder), which Vibe's program folder is in, can also be changed by $($warning.Who), without an administrator's permission." -ForegroundColor Yellow
  Write-Host "Vibe is set up there all the same. It is safer in a place that only administrators can change (-InstallDir). $($warning.Places)" -ForegroundColor Yellow
}

# The service loads plugins and its database (password hashes, provider keys) from the data folder as SYSTEM: only
# SYSTEM, Administrators and the service account may open it. Its access list is replaced in one step (no access
# inherited from ProgramData, and no entry from before: BUILTIN\Users from older tray app setups, the Windows user
# a tray app ran as), then everything inside inherits it and is given to Administrators. The setup program does the
# same for tray app mode (tray-data-access.ps1). A data folder chosen with VIBE_DATA is left as it is, apart from
# Modify for a service account, unless it lies in the program folder: then it gets the same list.
function Set-DataAccess([string]$Account) {
  if ($CustomData -and -not (Test-Inside $DataDir $target)) {
    # On a whole drive (D:\) added to the drive alone: Windows hands it down to all that inherits, closed folders stay closed.
    $how = if (Test-WholeDrive $DataDir) { '/C', '/Q' } else { '/T', '/C', '/Q' }
    if ($Account) { & icacls $DataDir /grant "${Account}:(OI)(CI)M" @how | Out-Null }
    return
  }
  $rules = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'))
  if ($Account) {
    try {
      $sid = (New-Object Security.Principal.NTAccount $Account).Translate([Security.Principal.SecurityIdentifier])
      $rules += New-Rule $sid.Value 'Modify'
    } catch {
      Write-Host "Could not find the account $Account ($($_.Exception.Message)); it gets no access to $DataDir." -ForegroundColor Yellow
    }
  }
  Set-ExactAccess $DataDir $rules | Out-Null
  if (Get-ChildItem -LiteralPath $DataDir -Force -ErrorAction SilentlyContinue | Select-Object -First 1) {
    & icacls "$DataDir\*" /reset /T /C /Q | Out-Null
  }
  & icacls $DataDir /setowner "*$AdminsSid" /T /C /Q | Out-Null
}

# 2. Port (only stored when it differs from the default, so a plain install changes no environment).
Clear-PortVariables
if ($Port -ne 8484) {
  [Environment]::SetEnvironmentVariable('VIBE_PORT', "$Port", 'Machine')
}

# 3. Scheduled task: at boot, as SYSTEM (or -User), no time limit. Task Scheduler's "restart on failure" only covers a
#    launch that fails, so a second trigger re-checks every 5 minutes; with MultipleInstances IgnoreNew it
#    does nothing while Vibe runs and starts it again if it has exited.
$action = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $target
$watchdog = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
$trigger = @((New-ScheduledTaskTrigger -AtStartup), $watchdog)
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$description = 'Vibe media server (installed by install-service.ps1)'
if ($User) {
  # A Windows account: its password is stored by Task Scheduler (Windows grants it "log on as a batch job"), so the
  # server can sign in to network shares as that account even when nobody is signed in.
  $plain = $null
  if ($PasswordFile) {
    $plain = (Get-Content -Raw -LiteralPath $PasswordFile).TrimEnd("`r", "`n")
    Remove-Item -Force -LiteralPath $PasswordFile -ErrorAction SilentlyContinue
  } else {
    $secure = Read-Host -AsSecureString "Password for $User"
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringUni([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  }
  try {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -User $User `
      -Password $plain -RunLevel Highest -Description $description -Force -ErrorAction Stop | Out-Null
  } catch {
    Write-Host "Could not register the service as '$User': $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Check the user name and password (for a Microsoft account, the account password, not the PIN).' -ForegroundColor Red
    exit 2
  } finally { $plain = $null }
  # The server writes its database, artwork and logs here as that account.
  Set-DataAccess $User
  Write-Host "Registered scheduled task '$TaskName' (starts at boot as $User)."
} elseif (-not $System -and $existingTask -and $isAccount) {
  # Upgrade of a service that runs as a Windows account: keep it (re-registering would need its password). The
  # program path is unchanged, so the task still starts the new version.
  Set-DataAccess $existingUser
  Write-Host "Keeping scheduled task '$TaskName' (runs as $existingUser)."
} else {
  $runAs = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $runAs -Settings $settings `
    -Description $description -Force | Out-Null
  Set-DataAccess ''
  Write-Host "Registered scheduled task '$TaskName' (starts at boot as SYSTEM)."
}

# 4. Firewall.
Remove-FirewallRules
$profiles = if ($AllNetworkProfiles) { 'Any' } else { 'Domain,Private' }
New-NetFirewallRule -DisplayName "$RuleName (HTTP $Port)" -Direction Inbound -Action Allow -Protocol TCP `
  -LocalPort $Port -Program $exe -Profile $profiles | Out-Null
New-NetFirewallRule -DisplayName "$RuleName (DLNA discovery)" -Direction Inbound -Action Allow -Protocol UDP `
  -LocalPort 1900 -Program $exe -Profile $profiles | Out-Null
New-NetFirewallRule -DisplayName "$RuleName (worker discovery)" -Direction Inbound -Action Allow -Protocol UDP `
  -LocalPort 8484 -Program $exe -Profile $profiles | Out-Null
Write-Host "Opened TCP $Port, UDP 1900 and UDP 8484 in Windows Firewall ($profiles networks)."

# 5. Start now and wait for it to answer.
Start-ScheduledTask -TaskName $TaskName
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/health" | Out-Null
    $ok = $true
    break
  } catch { Start-Sleep -Seconds 1 }
}
if ($ok) {
  Write-Host "Vibe is running: http://localhost:$Port/" -ForegroundColor Green
} else {
  Write-Host "Vibe did not answer yet. Check the logs in $DataDir\logs and Task Scheduler > '$TaskName'." -ForegroundColor Yellow
}
Write-Host "Data folder: $DataDir"
