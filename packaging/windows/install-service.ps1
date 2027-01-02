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

# Windows PowerShell has this on the file or folder itself, PowerShell 7 as an extension method.
function Get-Access($Item) {
  if ($Item.PSObject.Methods['GetAccessControl']) { return $Item.GetAccessControl('Access, Owner') }
  return [IO.FileSystemAclExtensions]::GetAccessControl($Item, 'Access, Owner')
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
function New-Access($Item, $Rules) {
  $acl = if ($Item.PSIsContainer) { New-Object Security.AccessControl.DirectorySecurity } else { New-Object Security.AccessControl.FileSecurity }
  $acl.SetAccessRuleProtection([bool]$Rules, $false)
  foreach ($rule in $Rules) { $acl.AddAccessRule($rule) }
  $acl.SetOwner($Admins)
  return $acl
}

# Who may do what with files and folders is set by what this script has in its hand, never by a path: a path can lead
# somewhere else from one moment to the next as long as somebody else may change what it goes through. So a folder is opened
# once, what is in it is opened from there, nothing follows a link, and each thing is looked at after it was opened.
function Use-Held {
  if ('Vibe.Held' -as [type]) { return }
  $code = @'
  using System;
  using System.Collections.Generic;
  using System.ComponentModel;
  using System.IO;
  using System.Runtime.InteropServices;
  using System.Security.AccessControl;
  using System.Security.Principal;
  using System.Text;
  using System.Threading;
  using Microsoft.Win32.SafeHandles;

  namespace Vibe {
    public sealed class Held : IDisposable {
      // Of a file or folder: its list and its owner (read, write), what is in it, delete it.
      const uint ReadList = 0x20000, WriteList = 0x40000, WriteOwner = 0x80000, Look = 0x81, Wait = 0x100000, Erase = 0x10000;
      const int OwnerAndList = 5;
      readonly SafeFileHandle handle;
      readonly uint attributes, names;
      public string FullName { get; private set; }
      public string Parent { get { return Path.GetDirectoryName(FullName); } }
      public long Length { get; private set; }
      public bool PSIsContainer { get { return (attributes & 0x10) != 0; } }
      public string LinkType { get; private set; }

      static Held() {
        // Read what is closed, write its list, give it to administrators: an administrator may, but has to say so.
        IntPtr me;
        if (!OpenProcessToken(new IntPtr(-1), 0x28, out me)) return;
        foreach (string right in new[] { "SeBackupPrivilege", "SeRestorePrivilege", "SeTakeOwnershipPrivilege" }) {
          Right its = new Right { Count = 1, How = 2 };
          if (LookupPrivilegeValue(null, right, out its.Which)) AdjustTokenPrivileges(me, false, ref its, 0, IntPtr.Zero, IntPtr.Zero);
        }
        CloseHandle(me);
      }

      Held(SafeFileHandle its, string path) {
        handle = its;
        FullName = path;
        About about;
        if (!GetFileInformationByHandle(handle, out about)) throw Failed(path, Marshal.GetLastWin32Error());
        attributes = about.Attributes;
        names = about.Names;
        Length = ((long)about.SizeHigh << 32) | about.SizeLow;
        if ((attributes & 0x400) == 0) return;
        uint[] tag = new uint[2];
        if (!GetFileInformationByHandleEx(handle, 9, tag, 8)) throw Failed(path, Marshal.GetLastWin32Error());
        // (What stands for something at another place. A file that is only kept elsewhere, as by OneDrive, is none.)
        if ((tag[1] & 0x20000000) != 0) LinkType = "Link";
      }

      public void Dispose() { handle.Dispose(); }

      static Exception Failed(string path, int code) { return new IOException(path + ": " + new Win32Exception(code).Message); }

      // A folder, or the link in its place. As long as it is held nobody can give it another name or delete it. erase: for that, here.
      // $null: there is none.
      public static Held Open(string path, bool behindLinks, bool erase) {
        uint access = ReadList | WriteList | WriteOwner | Look | Wait | (erase ? Erase | 0x100 : 0);
        for (int i = 0; ; i++) {
          SafeFileHandle its = CreateFile(path, access, 3, IntPtr.Zero, 3, 0x2000000u | (behindLinks ? 0u : 0x200000u), IntPtr.Zero);
          int code = Marshal.GetLastWin32Error();
          if (!its.IsInvalid) return new Held(its, path);
          its.Dispose();
          if (code == 2 || code == 3) return null;
          if (code != 32 || i >= 25) throw Failed(path, code);
          Thread.Sleep(200);
        }
      }

      // What has this name in here, whatever the whole path means by now. what: 1 opens it, 2 makes it. $null: it isn't there.
      Held In(string name, uint access, uint what, uint more) {
        string path = FullName + "\\" + name;
        IntPtr chars = Marshal.StringToHGlobalUni(name), text = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Text)));
        try {
          Text its = new Text { Length = (ushort)(name.Length * 2), Room = (ushort)(name.Length * 2), Chars = chars };
          Marshal.StructureToPtr(its, text, false);
          for (int i = 0; ; i++) {
            Place place = new Place { Length = Marshal.SizeOf(typeof(Place)), Root = handle.DangerousGetHandle(), Name = text, Flags = 0x40 };
            Answer answer;
            SafeFileHandle found;
            // (The thing itself and not what it links to, by the rights of an administrator.)
            int status = NtCreateFile(out found, access | Wait, ref place, out answer, IntPtr.Zero, 0x80, 7, what, 0x204020u | more, IntPtr.Zero, 0);
            GC.KeepAlive(this);
            if (status >= 0) return new Held(found, path);
            found.Dispose();
            int code = RtlNtStatusToDosError(status);
            // (Not there, or about to go.)
            if (code == 2 || status == unchecked((int)0xC0000056)) return null;
            // (A file that somebody reads alone has a list all the same.)
            if (code == 32 && (access & 1) != 0) {
              Held file = In(name, access & ~1u, what, more);
              if (file == null || !file.PSIsContainer) return file;
              file.Dispose();
            }
            if (code != 32 || i >= 25) throw Failed(path, code);
            Thread.Sleep(200);
          }
        } finally {
          Marshal.FreeHGlobal(text);
          Marshal.FreeHGlobal(chars);
        }
      }
      public Held Item(string name, bool erase) { return In(name, ReadList | WriteList | WriteOwner | Look | (erase ? Erase | 0x100 : 0), 1, 0); }
      // (Until they have their list, the one that comes down from here counts: so these are for a folder that is closed.)
      public Held MakeFolder(string name, string list) {
        Held its = In(name, ReadList | WriteList | WriteOwner | Look, 2, 1);
        its.SetList(list);
        return its;
      }
      public void MakeFile(string name, string list, byte[] what) {
        using (Held its = In(name, ReadList | WriteList | WriteOwner | Look | 2, 2, 0x40)) {
          its.SetList(list);
          uint written;
          if (!WriteFile(its.handle, what, what.Length, out written, IntPtr.Zero) || written != what.Length) throw Failed(its.FullName, Marshal.GetLastWin32Error());
        }
      }

      public List<string> Names() {
        List<string> all = new List<string>();
        byte[] found = new byte[65536];
        for (int what = 15; ; what = 14) {
          if (!GetFileInformationByHandleEx(handle, what, found, found.Length)) {
            int code = Marshal.GetLastWin32Error();
            if (code == 18) return all;
            throw Failed(FullName, code);
          }
          for (int at = 0; ; ) {
            string name = Encoding.Unicode.GetString(found, at + 68, BitConverter.ToInt32(found, at + 60));
            if (name != "." && name != "..") all.Add(name);
            int next = BitConverter.ToInt32(found, at);
            if (next == 0) break;
            at += next;
          }
        }
      }

      // Its owner and its list, as PowerShell has them on a file or folder.
      public FileSystemSecurity GetAccessControl(string ignored) {
        FileSystemSecurity its = PSIsContainer ? (FileSystemSecurity)new DirectorySecurity() : new FileSecurity();
        its.SetSecurityDescriptorBinaryForm(Bytes(), AccessControlSections.Owner | AccessControlSections.Access);
        return its;
      }
      byte[] Bytes() {
        int length;
        GetKernelObjectSecurity(handle, OwnerAndList, null, 0, out length);
        byte[] its = new byte[length];
        if (!GetKernelObjectSecurity(handle, OwnerAndList, its, length, out length)) throw Failed(FullName, Marshal.GetLastWin32Error());
        return its;
      }
      // Of this one alone: nothing is handed down by that. And read back, for a drive can take every list and keep none.
      public void SetList(string list) { SetList(new RawSecurityDescriptor(list)); }
      void SetList(RawSecurityDescriptor wanted) {
        byte[] bytes = new byte[wanted.BinaryLength];
        wanted.GetBinaryForm(bytes, 0);
        if (!SetKernelObjectSecurity(handle, OwnerAndList, bytes)) throw Failed(FullName, Marshal.GetLastWin32Error());
        RawSecurityDescriptor got = new RawSecurityDescriptor(Bytes(), 0);
        if (Words(got) != Words(wanted)) throw new InvalidDataException(FullName + " is not as it was set: " + got.GetSddlForm(AccessControlSections.Owner | AccessControlSections.Access) + ".");
      }
      static string Words(RawSecurityDescriptor its) {
        byte[] list = new byte[its.DiscretionaryAcl == null ? 0 : its.DiscretionaryAcl.BinaryLength];
        if (list.Length > 0) its.DiscretionaryAcl.GetBinaryForm(list, 0);
        return its.Owner + " " + (its.ControlFlags & ControlFlags.DiscretionaryAclProtected) + " " + BitConverter.ToString(list);
      }

      static bool Same(string one, string other) { return string.Equals(one, other, StringComparison.OrdinalIgnoreCase); }
      static bool Within(string path, string folder) { return path.StartsWith(folder + "\\", StringComparison.OrdinalIgnoreCase); }

      // Each thing in here, from the top down, with the one it lies in: a folder is looked into after something was done with it. Never
      // one of `but`, and nothing behind a link. passed: the links and what fails go in there; without it one ends all of this. Answers
      // how many there were.
      int Each(string[] but, List<string> passed, Action<Held, Held> what) {
        int count = 0;
        foreach (string name in Names()) {
          if (Array.Exists(but, delegate(string one) { return Same(one, FullName + "\\" + name); })) continue;
          try {
            count += One(name, but, passed, what);
          } catch (Exception failed) {
            if (passed == null) throw;
            passed.Add(failed.Message);
          }
        }
        return count;
      }
      int One(string name, string[] but, List<string> passed, Action<Held, Held> what) {
        using (Held its = Item(name, false)) {
          if (its == null) return 0;
          // (A file with a second name has one list for both, and the other one can be anywhere.)
          string why = its.LinkType != null ? " is a link to another place." : !its.PSIsContainer && its.names > 1 ? " has a second name at another place." : null;
          if (why != null) throw new IOException(its.FullName + why);
          what(its, this);
          return 1 + (its.PSIsContainer ? its.Each(but, passed, what) : 0);
        }
      }
      // Whether there is something that ends it, while nothing is changed yet.
      public void LookInside(string[] but) { Each(but, null, delegate { }); }
      public int SetInside(string folder, string file, string[] but, List<string> passed) {
        RawSecurityDescriptor folders = new RawSecurityDescriptor(folder), files = new RawSecurityDescriptor(file);
        return Each(but, passed, delegate(Held its, Held around) { its.SetList(its.PSIsContainer ? folders : files); });
      }

      // Here and in all that is in here: this account may do that, and (when there is one) what was allowed to the other goes. Everything
      // else in the lists stays. What came down from above this folder stays, too.
      public void Allow(string sid, int rights, string other, List<string> passed) {
        SecurityIdentifier who = string.IsNullOrEmpty(sid) ? null : new SecurityIdentifier(sid), gone = string.IsNullOrEmpty(other) ? null : new SecurityIdentifier(other);
        Change(who, rights, gone, null);
        Each(new string[0], passed, delegate(Held its, Held around) { its.Change(who, rights, gone, around); });
      }
      bool HandsDown(SecurityIdentifier who) {
        foreach (GenericAce ace in new RawSecurityDescriptor(Bytes(), 0).DiscretionaryAcl ?? new RawAcl(2, 0)) {
          if (IsFor(ace, who) && (ace.AceFlags & (AceFlags.ObjectInherit | AceFlags.ContainerInherit)) != 0) return true;
        }
        return false;
      }
      static bool IsFor(GenericAce ace, SecurityIdentifier who) {
        CommonAce its = ace as CommonAce;
        return its != null && its.AceQualifier == AceQualifier.AccessAllowed && its.SecurityIdentifier == who;
      }
      // around: the folder that it lies in and that is done already. Without one this is the first.
      void Change(SecurityIdentifier who, int rights, SecurityIdentifier gone, Held around) {
        bool comesDown = gone != null && (around == null || around.HandsDown(gone));
        RawSecurityDescriptor its = new RawSecurityDescriptor(Bytes(), 0);
        RawAcl list = its.DiscretionaryAcl;
        // (No list at all: everybody may do everything.)
        if (list == null) return;
        bool changed = false, there = who == null;
        for (int i = list.Count - 1; i >= 0; i--) {
          bool inherited = (list[i].AceFlags & AceFlags.Inherited) != 0;
          if (gone != null && IsFor(list[i], gone) && !(inherited && comesDown)) {
            list.RemoveAce(i);
            changed = true;
          } else if (who != null && IsFor(list[i], who) && (((CommonAce)list[i]).AccessMask & rights) == rights) {
            there |= !PSIsContainer || (list[i].AceFlags & AceFlags.InheritanceFlags) == (AceFlags.ObjectInherit | AceFlags.ContainerInherit);
          }
        }
        if (!there) {
          int at = 0;
          while (at < list.Count && (list[at].AceFlags & AceFlags.Inherited) == 0) at++;
          AceFlags flags = PSIsContainer ? AceFlags.ObjectInherit | AceFlags.ContainerInherit : AceFlags.None;
          if (around != null && (its.ControlFlags & ControlFlags.DiscretionaryAclProtected) == 0) flags |= AceFlags.Inherited;
          list.InsertAce(at, new CommonAce(flags, AceQualifier.AccessAllowed, rights, who, false, null));
          changed = true;
        }
        if (!changed) return;
        its.DiscretionaryAcl = list;
        // (Without these two Windows forgets that the rest of it comes from above.)
        if ((its.ControlFlags & ControlFlags.DiscretionaryAclAutoInherited) != 0) its.SetFlags(its.ControlFlags | ControlFlags.DiscretionaryAclAutoInheritRequired);
        SetList(its);
      }

      // Another name in the folder that it lies in, which nothing has there.
      public void Rename(string name) {
        byte[] text = Encoding.Unicode.GetBytes(name);
        int at = IntPtr.Size * 2 + 4;
        byte[] its = new byte[at + text.Length + 8];
        BitConverter.GetBytes(text.Length).CopyTo(its, IntPtr.Size * 2);
        text.CopyTo(its, at);
        Answer answer;
        int status = NtSetInformationFile(handle, out answer, its, its.Length, 10);
        if (status < 0) throw Failed(FullName, RtlNtStatusToDosError(status));
        FullName = Path.Combine(Parent, name);
      }

      // All that is in here and then this one itself; of a link only the link. What `keep` is in stays, and so does a link on the way to it.
      // Each folder that goes is closed first, so that nobody puts anything in there meanwhile.
      public void Delete(string keep) {
        if (string.IsNullOrEmpty(keep)) keep = null;
        bool stays = keep != null && Within(keep, FullName);
        if (LinkType == null && PSIsContainer) {
          // (On a drive without lists it goes as well.)
          if (!stays) try { SetList("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"); } catch (Exception) { }
          foreach (string name in Names()) {
            string path = FullName + "\\" + name;
            if (keep != null && Same(path, keep)) continue;
            using (Held its = Item(name, true)) {
              if (its == null || (its.LinkType != null && keep != null && Within(keep, path))) continue;
              its.Delete(keep);
            }
          }
        }
        if (stays) return;
        // (Also one that may only be read, and gone at once, whoever else still has it open. An older Windows knows neither.)
        if (SetFileInformationByHandle(handle, 21, BitConverter.GetBytes(0x13), 4)) return;
        byte[] plain = new byte[40];
        plain[32] = 0x80;
        SetFileInformationByHandle(handle, 0, plain, 40);
        if (!SetFileInformationByHandle(handle, 4, new byte[] { 1, 0, 0, 0 }, 1)) throw Failed(FullName, Marshal.GetLastWin32Error());
      }

      [StructLayout(LayoutKind.Sequential)] struct Text { public ushort Length, Room; public IntPtr Chars; }
      [StructLayout(LayoutKind.Sequential)] struct Place { public int Length; public IntPtr Root, Name; public uint Flags; public IntPtr List, Quality; }
      [StructLayout(LayoutKind.Sequential)] struct Answer { public IntPtr Status, More; }
      [StructLayout(LayoutKind.Sequential)] struct About { public uint Attributes, T1, T2, T3, T4, T5, T6, Drive, SizeHigh, SizeLow, Names, IdHigh, IdLow; }
      [StructLayout(LayoutKind.Sequential, Pack = 4)] struct Right { public uint Count; public long Which; public uint How; }
      [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
      [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool LookupPrivilegeValue(string computer, string name, out long its);
      [DllImport("advapi32.dll", SetLastError = true)] static extern bool AdjustTokenPrivileges(IntPtr token, bool none, ref Right right, int length, IntPtr before, IntPtr needed);
      [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
      [DllImport("ntdll.dll")] static extern int RtlNtStatusToDosError(int status);
      [DllImport("ntdll.dll")] static extern int NtCreateFile(out SafeFileHandle handle, uint access, ref Place place, out Answer answer, IntPtr size, uint attributes, uint share, uint what, uint how, IntPtr more, uint length);
      [DllImport("ntdll.dll")] static extern int NtSetInformationFile(SafeFileHandle handle, out Answer answer, byte[] its, int length, int what);
      [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr list, uint what, uint how, IntPtr like);
      [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetFileInformationByHandle(SafeFileHandle handle, out About about);
      [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetFileInformationByHandleEx(SafeFileHandle handle, int what, [Out] byte[] its, int length);
      [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetFileInformationByHandleEx(SafeFileHandle handle, int what, [Out] uint[] its, int length);
      [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetFileInformationByHandle(SafeFileHandle handle, int what, byte[] its, int length);
      [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteFile(SafeFileHandle handle, byte[] what, int length, out uint written, IntPtr more);
      [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetKernelObjectSecurity(SafeFileHandle handle, int what, [Out] byte[] its, int length, out int needed);
      [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetKernelObjectSecurity(SafeFileHandle handle, int what, byte[] its);
    }
  }
'@
  # Windows PowerShell writes files while it makes a program of that: in a folder that only administrators can look into.
  $place = Join-Path ([Environment]::GetFolderPath('Windows')) "Temp\vibe-$([guid]::NewGuid().ToString('N'))"
  $closed = New-Access ([pscustomobject]@{ PSIsContainer = $true }) @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'))
  # (PowerShell 7 has that as an extension method, as in Get-Access.)
  if ([IO.Directory].GetMethod('CreateDirectory', [type[]]([string], [Security.AccessControl.DirectorySecurity]))) { [IO.Directory]::CreateDirectory($place, $closed) | Out-Null }
  else { [IO.FileSystemAclExtensions]::CreateDirectory($closed, $place) | Out-Null }
  $before = $env:TEMP, $env:TMP
  try {
    $env:TEMP = $env:TMP = $place
    Add-Type -TypeDefinition $code -IgnoreWarnings
  } finally {
    $env:TEMP, $env:TMP = $before
    Remove-Item -LiteralPath $place -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# A folder, or the link in its place; nothing when there is none. While it is held, until Dispose, its path leads to it.
# -Erase: to delete it or to give it another name.
function Open-Folder([string]$Dir, [switch]$Erase) {
  Use-Held
  try { return [Vibe.Held]::Open((Get-FullName $Dir), $false, [bool]$Erase) } catch { throw $_.Exception.GetBaseException() }
}

# The same, and behind a link the folder that it leads to, but only when administrators have made that link.
function Open-Target([string]$Dir) {
  $folder = Open-Folder $Dir
  if (-not $folder) { throw "$Dir isn't there." }
  if (-not $folder.LinkType) { return $folder }
  try {
    if ((Get-Access $folder).GetOwner($Admins.GetType()).Value -notin $AdminsSid, $SystemSid) { throw "$Dir is a link to another place, and not one that administrators have made." }
    return [Vibe.Held]::Open($folder.FullName, $true, $false)
  } finally { $folder.Dispose() }
}

# A list as Windows writes it (SDDL), with Administrators as the owner: for a folder that inherits nothing ('top'), or as it
# comes down from there to a 'folder' or a 'file' in it.
function Get-ListText($Rules, [string]$For) {
  $how = @{ top = 'OICI'; folder = 'OICIID'; file = 'ID' }[$For]
  $entries = foreach ($r in $Rules) { '(A;{0};0x{1:x};;;{2})' -f $how, [int]$r.FileSystemRights, $r.IdentityReference.Value }
  return "O:BAD:$(if ($For -eq 'top') { 'P' } else { 'ARAI' })$(-join $entries)"
}

# Gives a folder that is held exactly these entries, and everything in it what comes down from there, except for what is in
# $But. Each is read back, so a list that wasn't taken is noticed. A link in there, or what has a second name elsewhere, ends
# it while nothing is changed yet; with $Passed it is left, goes in there, and so does what fails. -CloseFirst: nobody but
# administrators gets in until all is done, and the folder itself gets its list last. Without it the folder has its list from the
# first moment: where others may only read, and where it was right before.
function Set-AllAccess($Folder, $Rules, [string[]]$But = @(), $Passed, [switch]$CloseFirst) {
  try {
    if ($null -eq $Passed) { $Folder.LookInside($But) }
    Write-Log "Access to $($Folder.FullName) was: $(Get-AccessSummary (Get-Access $Folder))."
    if ($CloseFirst) {
      $closed = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'))
      $Folder.SetList((Get-ListText $closed 'top'))
      $Folder.SetInside((Get-ListText $closed 'folder'), (Get-ListText $closed 'file'), $But, $Passed) | Out-Null
    } else { $Folder.SetList((Get-ListText $Rules 'top')) }
    $count = $Folder.SetInside((Get-ListText $Rules 'folder'), (Get-ListText $Rules 'file'), $But, $Passed)
    if ($CloseFirst) { $Folder.SetList((Get-ListText $Rules 'top')) }
    Write-Log "Access to $($Folder.FullName) is now: $(Get-AccessSummary (Get-Access $Folder)). The same for the $count files and folders in it."
  } catch { throw $_.Exception.GetBaseException() }
}

# Vibe's own data folder: nobody but these may open it or what is in it. When the folder is right already nothing is done,
# for it gets its list last; -Always looks at everything in it all the same. The folder keeps its list meanwhile, so that the
# account that it is for still gets in when the PC goes off in the middle.
function Set-DataFolderAccess([string]$Dir, $Rules, [switch]$Always) {
  $folder = Open-Target $Dir
  try {
    $is = Get-AccessSummary (Get-Access $folder)
    $isRight = $is -eq (Get-AccessSummary (New-Access $folder $Rules))
    if ($isRight -and -not $Always) {
      Write-Log "Access to $Dir is already right: $is."
      return
    }
    $passed = New-Object 'Collections.Generic.List[string]'
    try { Set-AllAccess $folder $Rules -Passed $passed -CloseFirst:(-not $isRight) }
    catch [IO.InvalidDataException] { Write-Log "This drive keeps no list: $($_.Exception.Message)" }
    $passed | Select-Object -Unique | ForEach-Object { Write-Log "Left as it is: $_" }
  } finally { $folder.Dispose() }
}

# A data folder that somebody has chosen keeps its permissions, but for these: this account may change what is in it, and what
# was allowed to another one goes. On a whole drive (D:\) the account is added to the drive alone: Windows hands that down to all
# that inherits, and folders closed to it stay closed. Nothing else is stopped when that can't be done.
function Add-DataAccess([string]$Dir, [string]$Sid, [string]$NoLonger) {
  try {
    if (Test-WholeDrive $Dir) {
      if (-not $Sid) { return }
      & icacls.exe $Dir /grant "*${Sid}:(OI)(CI)M" /C /Q | Out-Null
      Write-Log "icacls /grant ($Dir, a whole drive): exit code $LASTEXITCODE."
      return
    }
    $folder = Open-Target $Dir
    try {
      $passed = New-Object 'Collections.Generic.List[string]'
      $folder.Allow($Sid, [int](New-Rule $SystemSid 'Modify').FileSystemRights, $NoLonger, $passed)
      Write-Log "Access to $Dir is now: $(Get-AccessSummary (Get-Access $folder))."
      $passed | ForEach-Object { Write-Log "Left as it is: $_" }
    } finally { $folder.Dispose() }
  } catch { Write-Log "Who may open $Dir stays as it was: $($_.Exception.GetBaseException().Message)" }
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
  $folder = Open-Target (Get-FullName $Dir)
  # Also when the folder itself is right already: a file in it may still have entries or an owner of its own.
  try { Set-AllAccess $folder @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'), (New-Rule $UsersSid 'ReadAndExecute')) -But @(if ($DataDir) { Get-FullName $DataDir }) }
  finally { $folder.Dispose() }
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
# what is behind it isn't Vibe's. Of a link only the link goes.
function Remove-Folder([string]$Dir, [string]$Keep) {
  $folder = Open-Folder $Dir -Erase:(-not $Keep -or -not (Test-Inside $Keep $Dir))
  if (-not $folder) { return }
  try { $folder.Delete($Keep) } finally { $folder.Dispose() }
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
# a tray app ran as), and everything inside inherits it and is given to Administrators. The setup program does the
# same for tray app mode (tray-data-access.ps1). A data folder chosen with VIBE_DATA is left as it is, apart from
# Modify for a service account, unless it lies in the program folder: then it gets the same list.
function Set-DataAccess([string]$Account) {
  $sid = ''
  if ($Account) {
    try { $sid = (New-Object Security.Principal.NTAccount $Account).Translate([Security.Principal.SecurityIdentifier]).Value } catch {
      Write-Host "Could not find the account $Account ($($_.Exception.Message)); it gets no access to $DataDir." -ForegroundColor Yellow
    }
  }
  if ($CustomData -and -not (Test-Inside $DataDir $target)) {
    if ($sid) { Add-DataAccess $DataDir $sid }
    return
  }
  $rules = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl')) + @(if ($sid) { New-Rule $sid 'Modify' })
  try { Set-DataFolderAccess $DataDir $rules -Always } catch {
    Write-Host "Who may open ${DataDir} stays as it was: $($_.Exception.Message)" -ForegroundColor Yellow
  }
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
