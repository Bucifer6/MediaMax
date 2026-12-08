<#
  Tray app mode: only the Windows account that runs the tray app, SYSTEM and Administrators may open the Vibe data
  folder (database with password hashes and provider keys, plugins, settings). Run by the setup program (vibe.iss),
  elevated or as SYSTEM (the "Vibe updater" task). Not part of the zip; setup unpacks it into its temp folder.

    tray-data-access.ps1 -FindServerOwner -AppDir <program folder> -ResultFile <file>
        Before setup stops Vibe: writes the SID of the account the running vibe.exe (or VibeTray.exe) from that
        folder runs as, if it is a person's account.

    tray-data-access.ps1 -DataDir <folder> [-CustomDataDir] [-FromUpdater] [-StoredSid <sid>] [-ServerSid <sid>]
                         -ResultFile <file>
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
        older setups added are removed; the rest of its permissions are left to whoever chose the folder.

  Every step is written to <ResultFile>.log, which setup copies into its own log. install-service.ps1 does the same
  for service mode (SYSTEM and Administrators, plus the service account).
#>
[CmdletBinding()]
param(
  [switch]$FindServerOwner,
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
$SystemSid = 'S-1-5-18'; $AdminsSid = 'S-1-5-32-544'; $UsersSid = 'S-1-5-32-545'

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

function New-Rule([string]$Sid, [Security.AccessControl.FileSystemRights]$Rights) {
  New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier $Sid),
    $Rights, [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
    [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
}

# "protected; SID rights inheritance [inherited]; ..." in a fixed order, to compare an access list with the one wanted.
function Get-AccessSummary($Acl) {
  $rules = foreach ($r in $Acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    '{0} {1} {2} 0x{3:x} {4}{5}' -f $r.AccessControlType, $r.IdentityReference.Value, $r.InheritanceFlags, [int]$r.FileSystemRights,
      $r.PropagationFlags, $(if ($r.IsInherited) { ' inherited' } else { '' })
  }
  $head = if ($Acl.AreAccessRulesProtected) { 'protected' } else { 'inherits' }
  return (@($head) + @($rules | Sort-Object)) -join '; '
}

# Replaces the folder's access list in one step (no moment where ProgramData's "Users: read" applies), then makes
# everything inside inherit it and gives the lot to Administrators.
function Set-ExactAccess([string]$Dir, [string]$ModifySid) {
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule((New-Rule $SystemSid 'FullControl'))
  $acl.AddAccessRule((New-Rule $AdminsSid 'FullControl'))
  if ($ModifySid) { $acl.AddAccessRule((New-Rule $ModifySid 'Modify')) }
  $current = [IO.Directory]::GetAccessControl($Dir, 'Access')
  if ((Get-AccessSummary $current) -eq (Get-AccessSummary $acl)) {
    Write-Log "Access to $Dir is already right: $(Get-AccessSummary $current)."
    return
  }
  Write-Log "Access to $Dir was: $(Get-AccessSummary $current)."
  [IO.Directory]::SetAccessControl($Dir, $acl)
  # Files and folders inside: drop their own entries (BUILTIN\Users from older setups, a service account, the
  # protected copies service mode made) and inherit from the data folder.
  if (Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue | Select-Object -First 1) {
    & icacls.exe "$Dir\*" /reset /T /C /Q | Out-Null
    Write-Log "icacls /reset (contents): exit code $LASTEXITCODE."
  }
  & icacls.exe $Dir /setowner "*$AdminsSid" /T /C /Q | Out-Null
  Write-Log "icacls /setowner: exit code $LASTEXITCODE."
  Write-Log "Access to $Dir is now: $(Get-AccessSummary ([IO.Directory]::GetAccessControl($Dir, 'Access')))."
}

try {
  if (Test-Path -LiteralPath $LogFile) { Remove-Item -LiteralPath $LogFile -Force }
  Set-Result ''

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

  if ($CustomDataDir) {
    # A folder chosen with VIBE_DATA: add the tray account, take back the Users entries older setups added.
    if ($traySid) {
      & icacls.exe $DataDir /grant "*${traySid}:(OI)(CI)M" /T /C /Q | Out-Null
      Write-Log "icacls /grant (custom data folder): exit code $LASTEXITCODE."
    }
    & icacls.exe $DataDir /remove:g "*$UsersSid" /T /C /Q | Out-Null
    Write-Log "icacls /remove:g Users (custom data folder): exit code $LASTEXITCODE."
  } else {
    Set-ExactAccess $DataDir $traySid
  }

  if ($traySid) { Set-Result $traySid }
  exit 0
} catch {
  try { Write-Log "Failed: $($_.Exception.Message)" } catch { }
  exit 1
}
