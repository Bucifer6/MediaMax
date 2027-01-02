; Vibe for Windows: setup program (Inno Setup 6).
;
; Built by scripts/build-installer.mjs on the Windows release runner from the same files as the zip:
;   iscc /DAppVersion=0.5.0 /DNumericVersion=0.5.0.0 /DSourceDir=<unpacked zip> /DTrayExe=<VibeTray.exe>
;        /DOutputDir=release /DOutputBase=vibe-0.5.0-windows-x64-setup vibe.iss
;
; What it does (like other Windows media servers):
;   - installs to C:\Program Files\Vibe; an upgrade keeps the folder already in use (C:\Program Files\Kinora for
;     installs made before this default changed, including ones set up by hand with install-service.ps1);
;   - "Tray app" mode (default): VibeTray.exe runs the server for the signed-in user, shows an icon in the
;     notification area and starts at sign-in;
;   - "Background service" mode: the boot-time "Vibe" scheduled task running as SYSTEM (install-service.ps1),
;     for a headless home server;
;   - opens the port in Windows Firewall, adds Start menu (and optionally desktop) shortcuts, and an
;     uninstaller in Settings > Apps that keeps the library data unless asked to delete it.
; Data lives in %ProgramData%\Vibe in both modes. Only SYSTEM, Administrators and the account Vibe runs as may open it:
; in tray mode the Windows user who ran setup (tray-data-access.ps1, stored as HKLM\SOFTWARE\Vibe TrayUser), in service
; mode the service account (install-service.ps1). Other Windows users of the PC have no access to the data folder.
; The program folder can be changed by administrators only, in both modes and wherever it is (tray-data-access.ps1). Where
; others can change a folder above it, setup says so and names a better place, and installs there all the same: on the page
; for the folder, or at the end of an update, which doesn't show that page. In a silent run only its log has it.
;
; Upgrading an install from before the rename to Vibe (kinora.exe, the "Kinora" task, SOFTWARE\Kinora,
; %ProgramData%\Kinora or \MediaMax, KINORA_PORT): with Vibe stopped, setup moves the registry settings to
; SOFTWARE\Vibe, renames the data folder to %ProgramData%\Vibe (left in place, and still used, if Windows refuses),
; replaces the old task and firewall rules and removes kinora.exe. The server renames mediamax.db to vibe.db itself.
; The AppId below never changes: it is how setup and the "Vibe updater" task find the installed version.
;
; Silent install: vibe-<version>-windows-x64-setup.exe /VERYSILENT [/TASKS="service"] [/PORT=9000]
;   service as a Windows account: add /SERVICEUSER=nasuser /SERVICEPASSWORDFILE=C:\path\pw.txt (the file is deleted);
;   /SERVICEUSER=SYSTEM switches back to SYSTEM. Without them an upgrade keeps the account the service runs as.
;
; Updates: setup registers the on-demand "Vibe updater" scheduled task (update-vibe.ps1, running as SYSTEM, startable
; by any signed-in user), so Admin > Updates installs new releases without a Windows permission prompt or anyone at
; the server. That task runs setup with /FROMUPDATER=1: setup then leaves the task as it is and does not start the
; tray app (it would run as SYSTEM); the server's helper starts it again for the signed-in user.

#ifndef AppVersion
  #error Pass /DAppVersion=x.y.z
#endif
#ifndef NumericVersion
  #define NumericVersion "0.0.0.0"
#endif
#ifndef SourceDir
  #error Pass /DSourceDir=<folder with vibe.exe>
#endif
#ifndef TrayExe
  #define TrayExe SourceDir + "\VibeTray.exe"
#endif
#ifndef OutputDir
  #define OutputDir "release"
#endif
#ifndef OutputBase
  #define OutputBase "vibe-" + AppVersion + "-windows-x64-setup"
#endif

[Setup]
AppId={{6F1C3B52-8E4A-4C1D-9B7E-2A5D0C9E4F17}
AppName=Vibe
AppVersion={#AppVersion}
AppVerName=Vibe {#AppVersion}
AppPublisher=Vibe
AppPublisherURL=https://github.com/Bucifer6/MediaMax
AppSupportURL=https://github.com/Bucifer6/MediaMax/issues
AppUpdatesURL=https://github.com/Bucifer6/MediaMax/releases/latest
VersionInfoVersion={#NumericVersion}
VersionInfoProductName=Vibe
VersionInfoDescription=Vibe media server setup
DefaultDirName={code:DefaultInstallDir}
DisableProgramGroupPage=yes
DisableDirPage=auto
DisableReadyPage=no
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
; Setup and the uninstaller follow no link that was made without an administrator's rights (Windows 11, and Windows 10 from 22H2 on).
; Inno Setup does that by itself since 6.7.0. Written here, an older one refuses to build.
RedirectionGuard=yes
WizardStyle=modern
SetupIconFile=vibe.ico
UninstallDisplayIcon={app}\VibeTray.exe
UninstallDisplayName=Vibe
LicenseFile={#SourceDir}\LICENSE.txt
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBase}
Compression=lzma2/max
SolidCompression=yes
ChangesEnvironment=yes
; The installer stops Vibe itself (PrepareToInstall) before replacing files.
CloseApplications=no
SetupLogging=yes

[Messages]
WelcomeLabel2=This will install Vibe {#AppVersion}, your self-hosted media server, on this computer.%n%nIf Vibe (or Kinora, or MediaMax) is already installed it is upgraded in place; your library, users and settings are kept.

[Tasks]
Name: "tray"; Description: "As a tray app (recommended for a PC you use): runs while you are signed in, with an icon next to the clock"; GroupDescription: "How should Vibe run?"; Flags: exclusive
Name: "tray\autostart"; Description: "Start Vibe when I sign in"
Name: "service"; Description: "As a background service (for a home server): starts with Windows, before anyone signs in"; GroupDescription: "How should Vibe run?"; Flags: exclusive unchecked
Name: "publicfw"; Description: "Also allow connections on networks Windows calls Public"; GroupDescription: "Network:"; Flags: unchecked
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked

[InstallDelete]
; Old web app and help builds: their file names change with every release.
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\help"
; Renamed in earlier releases: the portable launcher Kinora.cmd is Vibe.cmd, the server kinora.exe is vibe.exe.
Type: files; Name: "{app}\Kinora.cmd"
Type: files; Name: "{app}\kinora.exe"

[UninstallDelete]
; Downloads and the result of the last update made by the "Vibe updater" task.
Type: filesandordirs; Name: "{app}\updates"

[Files]
; Run from setup's temp folder only (ExtractTemporaryFile): sets who may change the program folder and, in tray app mode,
; who may open the data folder; and looks at the folders above. The first one here: all that comes before it would have to be
; unpacked, too, when the page for the folder needs it.
Source: "tray-data-access.ps1"; Flags: dontcopy
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; The last of the files: right after it the program folder is protected (CurStepChanged would be too late, it comes after
; [Run]).
Source: "{#TrayExe}"; DestDir: "{app}"; Flags: ignoreversion; AfterInstall: ProtectProgramFolder

[Icons]
Name: "{autoprograms}\Vibe"; Filename: "{app}\VibeTray.exe"; Parameters: "--open"; WorkingDir: "{app}"; Comment: "Start Vibe and open it in your browser"
Name: "{autodesktop}\Vibe"; Filename: "{app}\VibeTray.exe"; Parameters: "--open"; WorkingDir: "{app}"; Comment: "Start Vibe and open it in your browser"; Tasks: desktopicon

[Run]
; Sign-in start is a per-user setting (HKCU Run), so set it as the user who started setup, not the elevated admin.
; Not when the "Vibe updater" task (SYSTEM) runs setup: the user's choice is already set, and SYSTEM has no sign-in.
Filename: "{app}\VibeTray.exe"; Parameters: "--autostart on"; Flags: runasoriginaluser waituntilterminated; Tasks: tray\autostart; Check: not FromUpdater
Filename: "{app}\VibeTray.exe"; Parameters: "--autostart off"; Flags: runasoriginaluser waituntilterminated; Tasks: not tray\autostart; Check: not FromUpdater
Filename: "{app}\VibeTray.exe"; Parameters: "--open"; Description: "Start Vibe and open it in my browser"; Flags: postinstall nowait runasoriginaluser skipifsilent; Tasks: tray
; Silent installs (unattended, and updates started from Admin → Updates): start the tray app without opening another browser tab.
; From the "Vibe updater" task the server's helper starts it for the signed-in user instead.
Filename: "{app}\VibeTray.exe"; Flags: nowait runasoriginaluser; Tasks: tray; Check: WizardSilent and not FromUpdater
Filename: "http://localhost:{code:GetPort}/"; Description: "Open Vibe in my browser"; Flags: postinstall shellexec nowait skipifsilent runasoriginaluser; Tasks: service

[Code]
const
  EnvKey = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment';
  VibeKey = 'SOFTWARE\Vibe';
  TaskName = 'Vibe';
  // Names used before the rename to Vibe (moved or replaced on upgrade).
  LegacyKey = 'SOFTWARE\Kinora';
  LegacyTaskName = 'Kinora';

var
  PortPage: TInputQueryWizardPage;
  AccountPage: TInputQueryWizardPage;
  ServiceWasInstalled: Boolean;
  TasksPagePrepared: Boolean;
  // The account the running tray app's server ran as when setup started (SID), if any.
  ServerOwnerSid: String;
  // Only administrators may change the program folder (ProtectProgramFolder).
  FolderLocked: Boolean;
  // Others can change a folder above the one that was chosen, and the answer was to install there all the same.
  OpenPlaceTaken: Boolean;

function PowerShell: String;
begin
  Result := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
end;

function RunHidden(const Exe, Params: String): Integer;
var
  Code: Integer;
begin
  Log('Running: ' + Exe + ' ' + Params);
  if not Exec(Exe, Params, '', SW_HIDE, ewWaitUntilTerminated, Code) then
    Code := -1;
  Log('Exit code: ' + IntToStr(Code));
  Result := Code;
end;

// Started by the "Vibe updater" scheduled task (update-vibe.ps1) rather than by a person.
function FromUpdater: Boolean;
begin
  Result := ExpandConstant('{param:FROMUPDATER|0}') = '1';
end;

function RunPS(const Command: String): Integer;
begin
  Result := RunHidden(PowerShell, '-NoProfile -ExecutionPolicy Bypass -Command "' + Command + '"');
end;

function NamedTaskExists(const Name: String): Boolean;
begin
  Result := RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/Query /TN ' + Name) = 0;
end;

// The boot-time service task, under its current name or the one used before the rename.
function TaskExists: Boolean;
begin
  Result := NamedTaskExists(TaskName) or NamedTaskExists(LegacyTaskName);
end;

function CurrentPort: String;
var
  S: String;
begin
  Result := ExpandConstant('{param:PORT|}');
  if Result = '' then
    if RegQueryStringValue(HKLM, EnvKey, 'VIBE_PORT', S) and (S <> '') then Result := S
    else if RegQueryStringValue(HKLM, EnvKey, 'KINORA_PORT', S) and (S <> '') then Result := S
    else if RegQueryStringValue(HKLM, EnvKey, 'MEDIAMAX_PORT', S) and (S <> '') then Result := S
    else Result := '8484';
end;

// New installs go to Program Files\Vibe. A copy already in Program Files\Kinora (the default before the rename,
// also used by install-service.ps1 set-ups that have no setup record) is upgraded where it is. Upgrades of a setup
// install never get here: Inno Setup reuses the previous folder (UsePreviousAppDir).
function DefaultInstallDir(Param: String): String;
begin
  if FileExists(ExpandConstant('{autopf}\Kinora\kinora.exe')) or FileExists(ExpandConstant('{autopf}\Kinora\vibe.exe')) then
    Result := ExpandConstant('{autopf}\Kinora')
  else
    Result := ExpandConstant('{autopf}\Vibe');
end;

function GetPort(Param: String): String;
begin
  if PortPage <> nil then Result := Trim(PortPage.Values[0]) else Result := CurrentPort;
end;

function InitializeSetup: Boolean;
begin
  ServiceWasInstalled := TaskExists;
  Result := True;
end;

function StoredServiceUser: String;
begin
  if not RegQueryStringValue(HKLM, VibeKey, 'ServiceUser', Result) then
    if not RegQueryStringValue(HKLM, LegacyKey, 'ServiceUser', Result) then Result := '';
end;

procedure InitializeWizard;
begin
  PortPage := CreateInputQueryPage(wpSelectTasks, 'Network port',
    'Which port should Vibe use?',
    'Other devices on your network (phones, TVs, browsers) connect to this port. Keep 8484 unless something else already uses it.');
  PortPage.Add('&Port:', False);
  PortPage.Values[0] := CurrentPort;

  AccountPage := CreateInputQueryPage(PortPage.ID, 'Service account',
    'Which Windows account should the background service run as?',
    'Leave the user name empty to run as SYSTEM. Choose a Windows account (one that is an administrator, so ' +
    'Admin > Updates can install updates) when your media is on a network share that needs a username and ' +
    'password, such as \\nas\media: SYSTEM is usually refused by those, and has no mapped drive letters.' + #13#10#13#10 +
    'Upgrading: leave the password empty to keep the current account.');
  AccountPage.Add('&User name (for example nasuser or PC-NAME\nasuser):', False);
  AccountPage.Add('&Password:', True);
  AccountPage.Values[0] := ExpandConstant('{param:SERVICEUSER|}');
  if AccountPage.Values[0] = '' then AccountPage.Values[0] := StoredServiceUser;
  if CompareText(AccountPage.Values[0], 'SYSTEM') = 0 then AccountPage.Values[0] := '';
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (AccountPage <> nil) and (PageID = AccountPage.ID) and not WizardIsTaskSelected('service');
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  // A machine set up by hand with install-service.ps1 (no previous setup): keep it a service.
  if (CurPageID = wpSelectTasks) and not TasksPagePrepared then
  begin
    TasksPagePrepared := True;
    if ServiceWasInstalled and (WizardForm.PrevAppDir = '') then
      WizardSelectTasks('service');
  end;
end;

// A folder in quotes for a command line: a backslash before the closing quote (D:\) is doubled, or it would undo the quote.
function QuotedFolder(const Dir: String): String;
var
  I: Integer;
begin
  Result := '"' + Dir;
  I := Length(Dir);
  while (I > 0) and (Copy(Dir, I, 1) = '\') do
  begin
    Result := Result + '\';
    I := I - 1;
  end;
  Result := Result + '"';
end;

function TrayAccessScript(const Args: String; const ResultFile: String): String;
var
  Code, I: Integer;
  Lines: TArrayOfString;
  S: AnsiString;
begin
  Result := '';
  DeleteFile(ResultFile);
  // Also what an earlier look left there: else setup's log would have it once more when PowerShell can't be started.
  DeleteFile(ResultFile + '.log');
  Code := RunHidden(PowerShell, '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\tray-data-access.ps1') +
    '" ' + Args + ' -ResultFile "' + ResultFile + '"');
  if LoadStringsFromFile(ResultFile + '.log', Lines) then
    for I := 0 to GetArrayLength(Lines) - 1 do Log('tray-data-access: ' + Lines[I]);
  if Code <> 0 then Result := '!'
  else if LoadStringFromFile(ResultFile, S) then Result := Trim(String(S));
end;

// Whether others than administrators and Windows can change a folder above the program folder: which one, and a sentence that
// names a place that works. A folder that isn't there yet counts, too, when they could change it once setup has made it. Setup's
// log has it as well. When that can't be told, the log says why, and nothing is stopped by it.
function OpenPlaceAbove(const AppDir: String; var Folder, Places: String): Boolean;
var
  ResultFile: String;
  Lines: TArrayOfString;
begin
  Result := False;
  try
    ExtractTemporaryFile('tray-data-access.ps1');
    ResultFile := ExpandConstant('{tmp}\open-place.txt');
    if TrayAccessScript('-LookAbove -AppDir ' + QuotedFolder(AppDir), ResultFile) = '!' then exit;
    if not LoadStringsFromFile(ResultFile, Lines) or (GetArrayLength(Lines) < 2) then exit;
    Folder := Lines[0];
    Places := Lines[1];
    Result := True;
  except
    Log('The folders above ' + AppDir + ' were not looked at: ' + GetExceptionMessage);
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  P: Integer;
  OpenFolder, Places, Said: String;
begin
  Result := True;
  // While another folder can still be chosen. (A silent run comes by here as well.)
  if (CurPageID = wpSelectDir) and not WizardSilent and not OpenPlaceTaken then
    if OpenPlaceAbove(WizardDirValue, OpenFolder, Places) then
    begin
      if DirExists(OpenFolder) then
        Said := ' can be changed without an administrator''s permission. '
      else
        Said := ' isn''t there yet, and a new folder there can be changed without an administrator''s permission. ';
      Result := MsgBox('The folder ' + OpenFolder + Said +
        'Vibe is safer in a place that only administrators can change.' + #13#10#13#10 + Places + #13#10#13#10 +
        'Install Vibe in ' + WizardDirValue + ' all the same?', mbError, MB_YESNO or MB_DEFBUTTON2) = IDYES;
      OpenPlaceTaken := Result;
    end;
  if (PortPage <> nil) and (CurPageID = PortPage.ID) then
  begin
    P := StrToIntDef(Trim(PortPage.Values[0]), 0);
    if (P < 1) or (P > 65535) then
    begin
      MsgBox('Enter a port number between 1 and 65535.', mbError, MB_OK);
      Result := False;
    end;
  end;
  if (AccountPage <> nil) and (CurPageID = AccountPage.ID) then
  begin
    AccountPage.Values[0] := Trim(AccountPage.Values[0]);
    // A new account needs its password; the current one can be kept without it.
    if (AccountPage.Values[0] <> '') and (AccountPage.Values[1] = '') and
       (CompareText(AccountPage.Values[0], StoredServiceUser) <> 0) then
    begin
      MsgBox('Enter the password of ' + AccountPage.Values[0] + '.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

procedure StopVibe(const AppDir: String);
begin
  if FileExists(AppDir + '\VibeTray.exe') then
    RunHidden(AppDir + '\VibeTray.exe', '--quit');
  Sleep(1500);
  RunHidden(ExpandConstant('{sys}\taskkill.exe'), '/F /IM VibeTray.exe');
  if NamedTaskExists(TaskName) then
    RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/End /TN ' + TaskName);
  if NamedTaskExists(LegacyTaskName) then
    RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/End /TN ' + LegacyTaskName);
  RunPS('Get-Process vibe,kinora,mediamax -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue');
  Sleep(1500);
end;

function ExpandEnvironmentStrings(Source, Target: String; Size: Cardinal): Cardinal;
  external 'ExpandEnvironmentStringsW@kernel32.dll stdcall';

// A value with variables in it (%SystemDrive%\Vibe\data) as the server gets it from Windows. Setup is a 32-bit program, for
// which %ProgramFiles% is the folder for 32-bit programs: the server's is %ProgramW6432%.
function ExpandVariables(Value: String): String;
var
  Buffer: String;
  P: Integer;
  Size: Cardinal;
begin
  P := Pos('%PROGRAMFILES%', Uppercase(Value));
  if P > 0 then Value := Copy(Value, 1, P) + 'ProgramW6432' + Copy(Value, P + 13, Length(Value));
  Result := Value;
  // First how much room it takes, with the zero at the end.
  Size := ExpandEnvironmentStrings(Value, '', 0);
  if Size = 0 then exit;
  SetLength(Buffer, Size);
  Size := ExpandEnvironmentStrings(Value, Buffer, Size);
  if Size > 0 then Result := Copy(Buffer, 1, Size - 1);
end;

// A data folder chosen with VIBE_DATA (or the former KINORA_DATA / MEDIAMAX_DATA), else ''.
function CustomDataDir: String;
var
  S: String;
begin
  Result := '';
  if RegQueryStringValue(HKLM, EnvKey, 'VIBE_DATA', S) and (S <> '') then Result := S
  else if RegQueryStringValue(HKLM, EnvKey, 'KINORA_DATA', S) and (S <> '') then Result := S
  else if RegQueryStringValue(HKLM, EnvKey, 'MEDIAMAX_DATA', S) and (S <> '') then Result := S;
  if Result <> '' then Result := ExpandVariables(Result);
end;

// Same rule as the server (server/src/config.ts): %ProgramData%\Vibe, else a folder not yet moved from an older name.
function DataDir: String;
begin
  Result := CustomDataDir;
  if Result <> '' then exit;
  Result := ExpandConstant('{commonappdata}\Vibe');
  if DirExists(Result) then exit;
  if DirExists(ExpandConstant('{commonappdata}\Kinora')) then Result := ExpandConstant('{commonappdata}\Kinora')
  else if DirExists(ExpandConstant('{commonappdata}\MediaMax')) then Result := ExpandConstant('{commonappdata}\MediaMax')
  else Result := ExpandConstant('{commonappdata}\Vibe');
end;

procedure MoveRegValue(const Name: String);
var
  S: String;
  D: Cardinal;
begin
  if RegQueryDWordValue(HKLM, LegacyKey, Name, D) then
  begin
    if not RegValueExists(HKLM, VibeKey, Name) then RegWriteDWordValue(HKLM, VibeKey, Name, D);
  end
  else if RegQueryStringValue(HKLM, LegacyKey, Name, S) then
    if not RegValueExists(HKLM, VibeKey, Name) then RegWriteStringValue(HKLM, VibeKey, Name, S);
end;

// Upgrade from before the rename to Vibe; runs with Vibe stopped. Each step is skipped when already done.
procedure MigrateLegacyNames;
var
  NewDir, OldDir: String;
begin
  // Registry settings (service mode, service account, update repository).
  if RegKeyExists(HKLM, LegacyKey) then
  begin
    MoveRegValue('ServiceMode');
    MoveRegValue('ServiceUser');
    MoveRegValue('UpdateRepo');
    RegDeleteKeyIncludingSubkeys(HKLM, LegacyKey);
    Log('Moved the registry settings from ' + LegacyKey + ' to ' + VibeKey + '.');
  end;
  // Data folder: a rename on the same drive, so nothing is copied. If Windows refuses (a file still open), the old
  // folder stays where it is and the server keeps using it.
  if CustomDataDir = '' then
  begin
    NewDir := ExpandConstant('{commonappdata}\Vibe');
    if not DirExists(NewDir) then
    begin
      OldDir := ExpandConstant('{commonappdata}\Kinora');
      if not DirExists(OldDir) then OldDir := ExpandConstant('{commonappdata}\MediaMax');
      if DirExists(OldDir) then
        if RenameFile(OldDir, NewDir) then Log('Moved the data folder ' + OldDir + ' to ' + NewDir + '.')
        else Log('Could not rename ' + OldDir + ' to ' + NewDir + '; Vibe keeps using ' + OldDir + '.');
    end;
  end;
  // The server's old program file (also removed by [InstallDelete]; this covers a folder setup did not create).
  DeleteFile(ExpandConstant('{app}\kinora.exe'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  // Tray app mode: note which account runs Vibe now, before stopping it. The "Vibe updater" task runs setup as SYSTEM,
  // so this is how an update finds the tray account when no earlier setup stored it.
  ExtractTemporaryFile('tray-data-access.ps1');
  if not WizardIsTaskSelected('service') then
  begin
    ServerOwnerSid := TrayAccessScript('-FindServerOwner -AppDir ' + QuotedFolder(ExpandConstant('{app}')), ExpandConstant('{tmp}\server-owner.txt'));
    if ServerOwnerSid = '!' then ServerOwnerSid := '';
  end;
  StopVibe(ExpandConstant('{app}'));
  MigrateLegacyNames;
  Result := '';
end;

function ServiceScript(const Args: String): Integer;
begin
  Result := RunHidden(PowerShell, '-NoProfile -ExecutionPolicy Bypass -File "' +
    ExpandConstant('{app}\install-service.ps1') + '" -InstallDir ' + QuotedFolder(ExpandConstant('{app}')) + ' ' + Args);
end;

procedure SetPortVariable(const Port: String);
begin
  RegDeleteValue(HKLM, EnvKey, 'MEDIAMAX_PORT');
  RegDeleteValue(HKLM, EnvKey, 'KINORA_PORT');
  if Port = '8484' then RegDeleteValue(HKLM, EnvKey, 'VIBE_PORT')
  else RegWriteExpandStringValue(HKLM, EnvKey, 'VIBE_PORT', Port);
end;

// Both modes, as soon as the files are in place (see [Files]): only administrators may change the program folder. A data
// folder that lies in there gets its own access afterwards.
procedure ProtectProgramFolder;
var
  Answer: String;
begin
  Answer := TrayAccessScript('-ProtectAppDir -AppDir ' + QuotedFolder(ExpandConstant('{app}')) + ' -DataDir ' + QuotedFolder(DataDir),
    ExpandConstant('{tmp}\program-folder.txt'));
  FolderLocked := (Answer = 'locked') or (Answer = 'program-files');
end;

// Both modes: that failed, for instance on a drive without access lists (exFAT) or in a folder that isn't Vibe's own.
procedure TellFolderNotLocked;
begin
  SuppressibleMsgBox('Vibe was installed, but other accounts on this PC can change its program folder (' +
    ExpandConstant('{app}') + '). Put it in a folder of its own on an NTFS drive, best under Program Files. ' +
    'The setup log says what went wrong.', mbError, MB_OK, IDOK);
end;

// Both modes: others can change a folder above, and nobody was asked about it on the page for the folder.
procedure TellOpenPlace(const Folder, Places: String);
begin
  MsgBox('Vibe was installed, but the folder ' + Folder + ', which it is in, can be changed without an administrator''s permission. ' +
    'Vibe is safer in a place that only administrators can change.' + #13#10#13#10 +
    'To move it, uninstall Vibe, keep your data, and run setup again. ' + Places, mbError, MB_OK);
end;

procedure SetupTrayMode(const Port: String);
var
  Dir, Profiles, Exe, Args, Stored, Sid: String;
begin
  // Coming from service mode: remove the boot-time task (the script leaves {app} alone when run from it).
  if TaskExists then
    ServiceScript('-Uninstall');
  RegWriteDWordValue(HKLM, VibeKey, 'ServiceMode', 0);
  RegDeleteValue(HKLM, VibeKey, 'ServiceUser');
  SetPortVariable(Port);

  // The server now runs as the signed-in user: that account (the one who started setup; from the "Vibe updater" task,
  // the one stored here before, else the one the server ran as) gets Modify on the data folder, SYSTEM and
  // Administrators full control, nobody else anything. Older setups let every user of the PC (BUILTIN\Users) modify
  // it, so any of them could read the password hashes and keys in vibe.db or plant a plugin: that entry is removed.
  Dir := RemoveBackslashUnlessRoot(DataDir);
  ForceDirectories(Dir);
  Args := '-DataDir ' + QuotedFolder(Dir) + ' -AppDir ' + QuotedFolder(ExpandConstant('{app}'));
  if CustomDataDir <> '' then Args := Args + ' -CustomDataDir';
  if FromUpdater then Args := Args + ' -FromUpdater';
  if RegQueryStringValue(HKLM, VibeKey, 'TrayUser', Stored) and (Stored <> '') then Args := Args + ' -StoredSid "' + Stored + '"';
  if ServerOwnerSid <> '' then Args := Args + ' -ServerSid "' + ServerOwnerSid + '"';
  Sid := TrayAccessScript(Args, ExpandConstant('{tmp}\tray-user.txt'));
  if (Sid <> '') and (Sid <> '!') then
    RegWriteStringValue(HKLM, VibeKey, 'TrayUser', Sid)
  else if Sid = '!' then
    SuppressibleMsgBox('Vibe was installed, but setting who may open its data folder (' + Dir + ') failed. ' +
      'See the setup log, or run setup again.', mbError, MB_OK, IDOK)
  else
  begin
    RegDeleteValue(HKLM, VibeKey, 'TrayUser');
    SuppressibleMsgBox('Vibe was installed, but setup could not tell which Windows account will run the tray app, so ' +
      'only administrators can open its data folder (' + Dir + ') and Vibe will not start. Run setup again while ' +
      'signed in to the Windows account that should run Vibe, or install it as a background service.', mbError, MB_OK, IDOK);
  end;

  // Firewall: same rule names as install-service.ps1, so either one can remove them.
  Exe := ExpandConstant('{app}\vibe.exe');
  if WizardIsTaskSelected('publicfw') then Profiles := 'Any' else Profiles := 'Domain,Private';
  RunPS('Get-NetFirewallRule -DisplayName ''Vibe (*'',''Kinora*'',''MediaMax*'' -ErrorAction SilentlyContinue | Remove-NetFirewallRule; ' +
    'New-NetFirewallRule -DisplayName ''Vibe (HTTP ' + Port + ')'' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ' + Port +
    ' -Program ''' + Exe + ''' -Profile ' + Profiles + ' | Out-Null; ' +
    'New-NetFirewallRule -DisplayName ''Vibe (DLNA discovery)'' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 1900' +
    ' -Program ''' + Exe + ''' -Profile ' + Profiles + ' | Out-Null; ' +
    'New-NetFirewallRule -DisplayName ''Vibe (worker discovery)'' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 8484' +
    ' -Program ''' + Exe + ''' -Profile ' + Profiles + ' | Out-Null');
end;

procedure SetupServiceMode(const Port: String);
var
  Args, User, PwFile: String;
  Code: Integer;
  Lines: TArrayOfString;
begin
  Args := '-Port ' + Port;
  if WizardIsTaskSelected('publicfw') then Args := Args + ' -AllNetworkProfiles';

  // Which account: SYSTEM (user name cleared), a new one (its password goes in a file the script deletes, so it never
  // appears on a command line or in the setup log), or no change (install-service.ps1 keeps the current account).
  User := Trim(AccountPage.Values[0]);
  PwFile := ExpandConstant('{param:SERVICEPASSWORDFILE|}');
  if User = '' then
  begin
    if StoredServiceUser <> '' then Args := Args + ' -System';
  end
  else if AccountPage.Values[1] <> '' then
  begin
    PwFile := ExpandConstant('{tmp}\service-account.txt');
    SetArrayLength(Lines, 1);
    Lines[0] := AccountPage.Values[1];
    SaveStringsToUTF8File(PwFile, Lines, False);
    Lines[0] := '';
    Args := Args + ' -User "' + User + '" -PasswordFile "' + PwFile + '"';
  end
  else if (PwFile <> '') and FileExists(PwFile) then
    Args := Args + ' -User "' + User + '" -PasswordFile "' + PwFile + '"';
  AccountPage.Values[1] := '';

  Code := ServiceScript(Args);
  if Code = 2 then
    SuppressibleMsgBox('Vibe was installed, but Windows did not accept the user name or password for ' + User + '. ' +
      'Run setup again and check them (for a Microsoft account, use its password, not the PIN).', mbError, MB_OK, IDOK)
  else if Code <> 0 then
    SuppressibleMsgBox('Vibe was installed, but registering the background service failed. ' +
      'See the setup log, or run install-service.ps1 from ' + ExpandConstant('{app}') + ' as administrator.',
      mbError, MB_OK, IDOK)
  else
  begin
    RegWriteDWordValue(HKLM, VibeKey, 'ServiceMode', 1);
    // install-service.ps1 took the data folder back from the tray app's account.
    RegDeleteValue(HKLM, VibeKey, 'TrayUser');
    if Pos(' -System', Args) > 0 then RegDeleteValue(HKLM, VibeKey, 'ServiceUser')
    else if Pos(' -User ', Args) > 0 then RegWriteStringValue(HKLM, VibeKey, 'ServiceUser', User);
  end;
end;

function UpdaterScript(const Args: String): Integer;
begin
  Result := RunHidden(PowerShell, '-NoProfile -ExecutionPolicy Bypass -File "' +
    ExpandConstant('{app}\update-vibe.ps1') + '" ' + Args);
end;

// The updater of an earlier setup, also when it is the one running this setup (deleting a task doesn't stop its program).
procedure RemoveUpdater;
begin
  RunHidden(ExpandConstant('{sys}\schtasks.exe'), '/Delete /TN "Vibe updater" /F');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Port, OpenFolder, Places: String;
  Service, Open: Boolean;
begin
  if CurStep = ssPostInstall then
  begin
    Port := GetPort('');
    Service := WizardIsTaskSelected('service');
    if Service then
    begin
      // Before the server starts: it looks for the updater once, when it starts.
      if not FolderLocked then RemoveUpdater;
      SetupServiceMode(Port);
    end
    else
      SetupTrayMode(Port);
    // Unless the answer was given already. In a silent run, too: setup's log has it then.
    Open := not OpenPlaceTaken and OpenPlaceAbove(ExpandConstant('{app}'), OpenFolder, Places);
    // Updates without a permission prompt (Admin > Updates): registered only when the program folder is protected. Left
    // alone while that task is the one running setup.
    if FolderLocked then
    begin
      if not FromUpdater then
        if UpdaterScript('-Register') <> 0 then
          Log('Registering the Vibe updater task failed: Update now will ask for permission in tray app mode.');
      if Open and not WizardSilent then TellOpenPlace(OpenFolder, Places);
    end
    else
    begin
      TellFolderNotLocked;
      // Tray app: last of all, because the server's helper starts the tray app as soon as that task has ended.
      if not Service then RemoveUpdater;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Args, Chosen: String;
begin
  if CurUninstallStep = usUninstall then
  begin
    StopVibe(ExpandConstant('{app}'));
    Args := '-Uninstall';
    // A folder that somebody chose may hold more than Vibe's data: what install-service.ps1 does then (Assert-OwnFolder).
    Chosen := '';
    if CustomDataDir <> '' then
      Chosen := 'Everything else in that folder is deleted as well. But if it is a whole drive, somebody''s whole user folder (such as C:\Users\Anna), one of ' +
        'Windows'' own or Vibe''s program folder, your data stays there: delete it by hand.' + #13#10#13#10;
    if not UninstallSilent then
      if MsgBox('Also delete your Vibe data (library database, users, settings, artwork and recordings in ' + DataDir + ')?' + #13#10#13#10 +
          Chosen + 'Choose No to keep it for a later reinstall.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        Args := Args + ' -RemoveData';
    // Removes the boot-time task (if any), the firewall rules and the port variable; keeps {app} for the uninstaller.
    ServiceScript(Args);
    UpdaterScript('-Unregister');
    RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'Vibe');
    RegDeleteKeyIncludingSubkeys(HKLM, VibeKey);
    RegDeleteKeyIncludingSubkeys(HKLM, LegacyKey);
  end;
end;
