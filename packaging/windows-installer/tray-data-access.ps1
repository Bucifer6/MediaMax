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

    tray-data-access.ps1 -LookAbove -AppDir <program folder> -ResultFile <file>
        Whether others than administrators and Windows can change a folder above the program folder, which may not be there
        yet, or could change one that setup has to make above it. Then writes two lines: that folder, and a sentence that
        names a place that works. Nothing when all is well, and nothing when it can't be told, as on a network share: the
        reason is in the log. Changes nothing.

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
  [switch]$LookAbove,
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

# From here to Get-PlaceWarning word for word as in install-service.ps1 (only that one is in the zip):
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

  if ($LookAbove) {
    if (-not $AppDir) { throw '-AppDir is required.' }
    $warning = Get-PlaceWarning $AppDir
    # (A folder can have any letters in its name.)
    if ($warning) { Set-Content -LiteralPath $ResultFile -Value $warning.Folder, $warning.Places -Encoding UTF8 }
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
    # A folder chosen with VIBE_DATA: add the tray account, take back the Users entries older setups added. (On a whole drive
    # users keep theirs, Windows itself lets them in.)
    Add-DataAccess $DataDir $traySid $UsersSid
  } else {
    $rules = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'))
    if ($traySid) { $rules += New-Rule $traySid 'Modify' }
    # Files and folders inside lose their own entries (BUILTIN\Users from older setups, a service account, the protected
    # copies service mode made) and inherit from the data folder; Administrators get the lot.
    Set-DataFolderAccess $DataDir $rules
  }

  if ($traySid) { Set-Result $traySid }
  exit 0
} catch {
  try { Write-Log "Failed: $($_.Exception.Message)" } catch { }
  exit 1
}
