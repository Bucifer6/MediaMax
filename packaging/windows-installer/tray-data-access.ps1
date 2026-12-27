<#
  Who may open and change Vibe's folders. Both modes: only SYSTEM and Administrators may change the program folder. Tray
  app mode: only the Windows account that runs the tray app, SYSTEM and Administrators may open the Vibe data folder
  (database with password hashes and provider keys, plugins, settings). Run by the setup program (vibe.iss), elevated or
  as SYSTEM (the "Vibe updater" task). Not part of the zip; setup unpacks it into its temp folder.

    tray-data-access.ps1 -FindServerOwner -AppDir <program folder> -ResultFile <file>
        Before setup stops Vibe: writes the SID of the account the running vibe.exe (or VibeTray.exe) from that
        folder runs as, if it is a person's account.

    tray-data-access.ps1 -ProtectAppDir -AppDir <program folder> [-DataDir <folder>] -ResultFile <file>
        Under Program Files Windows does that itself: writes "program-files" and changes nothing. Any other folder: owner
        Administrators, nothing inherited, SYSTEM and Administrators full control, BUILTIN\Users read and start;
        everything inside inherits exactly that, except for a data folder that lies in there. Writes "locked". Fails for
        a folder that isn't Vibe's own, or is the data folder or lies in it (Assert-OwnFolder), and for one that can't be
        locked.

    tray-data-access.ps1 -DataDir <folder> [-CustomDataDir] [-AppDir <program folder>] [-FromUpdater]
                         [-StoredSid <sid>] [-ServerSid <sid>] -ResultFile <file>
        Chooses the tray account, sets the folder's access and writes that account's SID (empty when none was found).
        The account, first one found:
          setup run by a person:     the user signed in to the session setup runs in (the one who started setup, also
                                     when an administrator's name and password were typed for the permission prompt),
                                     then the account setup runs as;
          then (and from the "Vibe updater" task): the account stored by the previous setup (-StoredSid), then the
                                     account the server ran as when setup started (-ServerSid).
        %ProgramData%\Vibe (or a folder not yet renamed from Kinora / MediaMax): owner Administrators, no access
        inherited from ProgramData, SYSTEM and Administrators full control, the tray account Modify; everything
        inside inherits exactly that (older setups gave BUILTIN\Users Modify; service mode left explicit entries on
        each file). Without a tray account only SYSTEM and Administrators keep access.
        A folder chosen with VIBE_DATA (-CustomDataDir): the tray account gets Modify and the BUILTIN\Users entries
        older setups added are removed (not on a whole drive, where Windows itself lets users in, and where folders
        closed to the account stay closed); the rest of its permissions are left to whoever chose the folder. One that
        lies in the program folder (-AppDir) gets the same access as %ProgramData%\Vibe.

  Every step is written to <ResultFile>.log, which setup copies into its own log; the exit code is 1 when one failed.
  install-service.ps1 does the same for the zip and for the data folder in service mode (SYSTEM and Administrators, plus
  the service account).
#>
[CmdletBinding()]
param(
  [switch]$FindServerOwner,
  [switch]$ProtectAppDir,
  [string]$AppDir = '',
  [string]$DataDir = '',
  [switch]$CustomDataDir,
  [switch]$FromUpdater,
  [string]$StoredSid = '',
  [string]$ServerSid = '',
  [Parameter(Mandatory = $true)][string]$ResultFile
)

$ErrorActionPreference = 'Stop'
$LogFile = "$ResultFile.log"

function Write-Log([string]$Message) { Add-Content -LiteralPath $LogFile -Value $Message -Encoding UTF8 }

# A person's account: local, domain or Microsoft account (S-1-5-21-...) or Microsoft Entra ID (S-1-12-1-...); never
# SYSTEM, a service account or a built-in group.
function Test-PersonSid([string]$Sid) { return $Sid -match '^S-1-(5-21|12-1)(-\d+)+$' }

function Get-AccountName([string]$Sid) {
  try { return (New-Object Security.Principal.SecurityIdentifier $Sid).Translate([Security.Principal.NTAccount]).Value } catch { return $Sid }
}

function Get-OwnerSid($Process) {
  try {
    $o = Invoke-CimMethod -InputObject $Process -MethodName GetOwnerSid
    if ($o.ReturnValue -eq 0) { return $o.Sid }
  } catch { }
  return $null
}

# The person signed in to this session: the owner of its Explorer. Setup elevated through the permission prompt runs
# in the session of the user who started it, even when an administrator's credentials were typed in.
function Get-SessionUserSid {
  $session = (Get-Process -Id $PID).SessionId
  if ($session -eq 0) { return $null }
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$session")) {
    $sid = Get-OwnerSid $p
    if ($sid -and (Test-PersonSid $sid)) { return $sid }
  }
  return $null
}

function Set-Result([string]$Value) { Set-Content -LiteralPath $ResultFile -Value $Value -Encoding ASCII -NoNewline }

# From here to Protect-ProgramFolder word for word as in install-service.ps1 (only that one is in the zip):
# server/test/setup-scripts.test.ts compares them.
$SystemSid = 'S-1-5-18'; $AdminsSid = 'S-1-5-32-544'; $UsersSid = 'S-1-5-32-545'
$Admins = New-Object Security.Principal.SecurityIdentifier $AdminsSid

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
# it in red), setup shows its error and registers no updater, and Vibe is set up all the same.
function Assert-OwnFolder([string]$Dir, [string]$DataDir) {
  $full = Get-FullName $Dir
  if (Test-WholeDrive $full) { throw "$full is a whole drive, not a folder of Vibe's own." }
  $profiles = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList').ProfilesDirectory
  $places = @('ProgramFiles', 'ProgramFilesX86', 'Windows', 'CommonApplicationData' | ForEach-Object { [Environment]::GetFolderPath($_) }) + @($profiles)
  foreach ($place in $places | Where-Object { $_ }) {
    if ($full -eq (Get-FullName $place) -or (Test-Inside $place $full)) { throw "$full is not a folder of Vibe's own: it is or contains $place." }
  }
  if ([IO.Path]::GetDirectoryName($full) -eq (Get-FullName $profiles)) { throw "$full is a person's folder, not one of Vibe's own." }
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

try {
  if (Test-Path -LiteralPath $LogFile) { Remove-Item -LiteralPath $LogFile -Force }
  Set-Result ''
  # A variable in it (%SystemDrive%\Vibe\data), if setup left one, as Windows resolves it for the server.
  $DataDir = [Environment]::ExpandEnvironmentVariables($DataDir)

  if ($FindServerOwner) {
    $dir = $AppDir.TrimEnd('\')
    foreach ($name in 'vibe.exe', 'VibeTray.exe') {
      foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='$name'")) {
        if (-not $p.ExecutablePath -or ((Split-Path $p.ExecutablePath -Parent) -ine $dir)) { continue }
        $sid = Get-OwnerSid $p
        Write-Log "$name (process $($p.ProcessId)) runs as $sid."
        if ($sid -and (Test-PersonSid $sid)) {
          Set-Result $sid
          exit 0
        }
      }
    }
    Write-Log 'No Vibe server or tray app running as a person.'
    exit 0
  }

  if ($ProtectAppDir) {
    if (-not $AppDir) { throw '-AppDir is required.' }
    Set-Result (Protect-ProgramFolder $AppDir $DataDir)
    exit 0
  }

  if (-not $DataDir) { throw '-DataDir is required.' }
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

  $candidates = @()
  if (-not $FromUpdater) {
    $candidates += , @('signed-in user of this session', (Get-SessionUserSid))
    $candidates += , @('account setup runs as', [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
  }
  $candidates += , @('account from the previous setup', $StoredSid)
  $candidates += , @('account the server ran as', $ServerSid)
  $traySid = $null
  foreach ($c in $candidates) {
    if ($c[1] -and (Test-PersonSid $c[1])) {
      $traySid = $c[1]
      Write-Log "Tray app account: $(Get-AccountName $traySid) ($traySid), the $($c[0])."
      break
    }
    if ($c[1]) { Write-Log "Not a person's account ($($c[0])): $($c[1])." }
  }
  if (-not $traySid) { Write-Log 'No tray app account found: only SYSTEM and Administrators keep access.' }

  if ($CustomDataDir -and -not ($AppDir -and (Test-Inside $DataDir $AppDir))) {
    # A folder chosen with VIBE_DATA: add the tray account, take back the Users entries older setups added. On a whole drive
    # (D:\) the account is added to the drive alone: Windows hands that down to all that inherits, and folders closed to it
    # stay closed. Users keep their entries there, Windows itself lets them in.
    $drive = Test-WholeDrive $DataDir
    if ($traySid) {
      $how = if ($drive) { '/C', '/Q' } else { '/T', '/C', '/Q' }
      & icacls.exe $DataDir /grant "*${traySid}:(OI)(CI)M" @how | Out-Null
      Write-Log "icacls /grant (custom data folder): exit code $LASTEXITCODE."
    }
    if (-not $drive) {
      & icacls.exe $DataDir /remove:g "*$UsersSid" /T /C /Q | Out-Null
      Write-Log "icacls /remove:g Users (custom data folder): exit code $LASTEXITCODE."
    }
  } else {
    $rules = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'))
    if ($traySid) { $rules += New-Rule $traySid 'Modify' }
    if (Set-ExactAccess $DataDir $rules) {
      # Files and folders inside: drop their own entries (BUILTIN\Users from older setups, a service account, the
      # protected copies service mode made) and inherit from the data folder; Administrators get the lot.
      if (Get-ChildItem -LiteralPath $DataDir -Force -ErrorAction SilentlyContinue | Select-Object -First 1) {
        & icacls.exe "$DataDir\*" /reset /T /C /Q | Out-Null
        Write-Log "icacls /reset (contents): exit code $LASTEXITCODE."
      }
      & icacls.exe $DataDir /setowner "*$AdminsSid" /T /C /Q | Out-Null
      Write-Log "icacls /setowner: exit code $LASTEXITCODE."
    }
  }

  if ($traySid) { Set-Result $traySid }
  exit 0
} catch {
  try { Write-Log "Failed: $($_.Exception.Message)" } catch { }
  exit 1
}
