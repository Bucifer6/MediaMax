; Vibe Worker for Windows: setup program (Inno Setup 6), for another PC that converts films for the Vibe server at home.
;
; Built by scripts/build-worker-installer.mjs on GitHub's Windows machine from the folder that scripts/package-worker.mjs makes:
;   iscc /DAppVersion=1.0.70 /DNumericVersion=1.0.70.0 /DSourceDir=<that folder> /DTrayExe=<VibeWorkerTray.exe>
;        /DOutputDir=release [/DFast] vibe-worker.iss
;
; What it does, in this order. Folders, account and task are vibe-worker-setup.ps1's:
;   1. looks whether the program may go into the chosen folder (-Check): on the page for the folder, where another one can still
;      be chosen, and before anything is changed. Refused: nothing is stopped, and what was installed before goes on;
;   2. ends what runs from there (-Stop), which also makes the folder and closes it for everybody but administrators;
;   3. copies the files, vibe-worker.exe first, then its page, and the icon's program last;
;   4. sets who may open the folders, makes the task and starts it, or takes it away as a tray app (-Mode).
; When it breaks off between 2 and 4, the task goes on with the program that is there then (-Resume). So does the icon, which was
; asked to quit and starts the worker of a tray app; also when 2 fails because something can't be ended. Not when the updater runs
; setup: then the icon comes back when somebody signs in or opens it.
; How it runs: as /TASKS says, else as before (ServiceMode in the registry, for the icon can have changed that since), else in the
; background. Never as Inno Setup remembers it. It opens nothing in the firewall and sets no variable for the PC.
;
; Silent install: vibe-worker-<version>-windows-x64-setup.exe /VERYSILENT [/TASKS="background" | "tray,tray\autostart"]
;   [/FROMUPDATER=1]: run by the task that updates, as SYSTEM. The task keeps its account, and nothing is started for a person.
; Exit code 7: nothing is installed, for the folder was refused or something that runs from it couldn't be ended. What was there
; before is unchanged and goes on. 9: the files are there, but setting it up failed (-Mode), so Vibe Worker may not run until
; setup has been run again. Any other but 0 is Inno Setup's: most often the copying broke off, for a file was in use or the drive is
; full. What is there then is the version from before or partly the new one, and a task that was on is switched on again, unless
; vibe-worker.exe is still the empty file that setup itself begins with. Ended from outside or with the PC, setup can't do that:
; then the task stays off until Windows starts the next time, which also ends an update that was begun, or setup has been run again
; (update-vibe-worker.ps1). Setup's log has all that the script says.

#ifndef AppVersion
  #error Pass /DAppVersion=x.y.z
#endif
#ifndef NumericVersion
  #define NumericVersion "0.0.0.0"
#endif
#ifndef SourceDir
  #error Pass /DSourceDir=<folder with vibe-worker.exe>
#endif
#ifndef TrayExe
  #error Pass /DTrayExe=<VibeWorkerTray.exe>
#endif
#ifndef OutputDir
  #define OutputDir "release"
#endif
#ifndef OutputBase
  #define OutputBase "vibe-worker-" + AppVersion + "-windows-x64-setup"
#endif
; The id of the server's setup, out of its own script. (There it begins with two braces, as Inno Setup wants it.)
#define ServerAppId Copy(ReadIni(SourcePath + "..\windows-installer\vibe.iss", "Setup", "AppId"), 2)
#if Len(ServerAppId) != 38
  #error windows-installer\vibe.iss has no AppId
#endif

[Setup]
AppId={{97A58AA9-E590-41D4-A59E-E4702BF29EA4}
AppName=Vibe Worker
AppVersion={#AppVersion}
AppVerName=Vibe Worker {#AppVersion}
AppPublisher=Vibe
AppPublisherURL=https://github.com/Bucifer6/MediaMax
AppSupportURL=https://github.com/Bucifer6/MediaMax/issues
AppUpdatesURL=https://github.com/Bucifer6/MediaMax/releases/latest
VersionInfoVersion={#NumericVersion}
VersionInfoProductName=Vibe Worker
VersionInfoDescription=Vibe Worker setup
DefaultDirName={autopf}\Vibe Worker
DisableProgramGroupPage=yes
DisableDirPage=auto
; Whether a folder can be used is vibe-worker-setup.ps1's to say, in every case.
AllowRootDirectory=yes
DirExistsWarning=no
UsePreviousTasks=no
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
; Setup and the uninstaller follow no link that was made without an administrator's rights (Windows 11, and Windows 10 from 22H2 on).
; Inno Setup does that by itself since 6.7.0. Written here, an older one refuses to build.
RedirectionGuard=yes
WizardStyle=modern
SetupIconFile=vibe-worker.ico
UninstallDisplayIcon={app}\VibeWorkerTray.exe
UninstallDisplayName=Vibe Worker
LicenseFile={#SourceDir}\LICENSE.txt
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBase}
#ifdef Fast
Compression=lzma2/fast
#else
Compression=lzma2/max
#endif
SolidCompression=yes
; Setup ends what runs from the folder itself (PrepareToInstall). From then on it isn't left half done.
CloseApplications=no
AllowCancelDuringInstall=no
SetupLogging=yes
UninstallLogging=yes

[Messages]
; The page that asks how it runs, and what the page after it says of that. Inno Setup speaks of "additional tasks" there.
WizardSelectTasks=How Vibe Worker runs
SelectTasksDesc=When should this computer help your Vibe server?
SelectTasksLabel2=Pick what suits this computer, then click Next.
ReadyMemoTasks=Your choice:

[Tasks]
Name: "background"; Description: "As a background service: helps from the moment Windows starts"; GroupDescription: "How should Vibe Worker run?"; Flags: exclusive
Name: "tray"; Description: "As a tray app: helps only while you are signed in"; GroupDescription: "How should Vibe Worker run?"; Flags: exclusive unchecked
; (Ticked by Inno Setup when the one above it is picked. Ticked from the start it would pick that one.)
Name: "tray\autostart"; Description: "Start Vibe Worker when I sign in"; Flags: unchecked

[Dirs]
; Made before the files come (vibe-worker-setup.ps1 -Stop), so Inno Setup wouldn't take it away again by itself.
Name: "{app}"; Flags: uninsalwaysuninstall

[InstallDelete]
; What an installation that broke off was just unpacking.
Type: files; Name: "{app}\is-*.tmp"

[UninstallDelete]
; Such a one also leaves an uninstaller that can't be used, and the next one gets another number. With anything left in it the
; folder would stay, and in Program Files it would be refused the next time.
Type: files; Name: "{app}\unins*.*"
; What came of the last update, and what was fetched for the next one (update-vibe-worker.ps1).
Type: filesandordirs; Name: "{app}\updates"
; That somebody has chosen how it runs (vibe-worker-setup.ps1 Write-Chosen).
Type: files; Name: "{app}\chosen.txt"

[Files]
; Run from setup's temp folder only (ExtractTemporaryFile). The first ones here: all that comes before them would have to be
; unpacked, too, when the page for the folder needs them.
Source: "{#SourceDir}\shared.ps1"; Flags: dontcopy
Source: "{#SourceDir}\vibe-worker-setup.ps1"; Flags: dontcopy
; (This one only so that it lies here in front, as the end of this list needs it.)
Source: "{#TrayExe}"; Flags: dontcopy
; The first file in the folder: in Program Files one that isn't empty is only taken when this program is in it.
Source: "{#SourceDir}\vibe-worker.exe"; DestDir: "{app}"; Flags: ignoreversion
; Then its page: when the copying breaks off later, the new program can still say so. That of an earlier version goes just before,
; for its file names change; when already the program can't be copied, the one from before keeps it. Setup takes back each new file when
; it breaks off, but for those that it wouldn't uninstall: CurUninstallStepChanged removes these.
Source: "{#SourceDir}\pages\*"; DestDir: "{app}\pages"; Flags: ignoreversion recursesubdirs createallsubdirs uninsneveruninstall; BeforeInstall: RemoveOldPage
Source: "{#SourceDir}\*"; Excludes: "\vibe-worker.exe,\pages\*,\shared.ps1,\vibe-worker-setup.ps1"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; Then those that lie in front, all together: all files are packed as one piece, and to get at something further back setup unpacks
; everything again from the front. With one of the others between them it would do that with the large programs once more.
Source: "{#SourceDir}\shared.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\vibe-worker-setup.ps1"; DestDir: "{app}"; Flags: ignoreversion
; The last one: right after it the worker is set up and started (CurStepChanged would be too late, it comes after [Run]).
Source: "{#TrayExe}"; DestDir: "{app}"; Flags: ignoreversion; AfterInstall: StartWorker

[Icons]
; Windows 11 hides new icons next to the clock, and one that was closed has to come back.
Name: "{autoprograms}\Vibe Worker"; Filename: "{app}\VibeWorkerTray.exe"; Parameters: "--open"; WorkingDir: "{app}"; Comment: "Open Vibe Worker"

[Run]
; As the person who started setup, not as the administrator who allowed it. Not where setup can't: see WhoStarts.
Filename: "{app}\VibeWorkerTray.exe"; Parameters: "--open"; Description: "Open Vibe Worker"; Flags: postinstall nowait runasoriginaluser skipifsilent; Check: ForPerson
; A silent installation: the icon, without opening a browser.
Filename: "{app}\VibeWorkerTray.exe"; Flags: nowait runasoriginaluser; Check: ForPerson and WizardSilent

[Code]
const
  WorkerKey = 'SOFTWARE\Vibe Worker';
  ServerSetupKey = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{#ServerAppId}_is1';

var
  TasksPagePrepared: Boolean;
  // The program folder, from when what ran there was ended until -Mode sees to it. '' before and after.
  StoppedIn: String;
  // Why the worker couldn't be set up and started once all files were there. '' when it was.
  WhyNotRunning: String;
  // What vibe-worker-setup.ps1 ended with the last time.
  LastCode: Integer;
  OldPageRemoved: Boolean;
  // As whom setup starts a program that is for the person, and for which person that was asked (WhoStarts): it takes a moment.
  WhoItIs: Integer;
  AskedFor: String;
  // Uninstalling: the server hasn't heard that this computer leaves.
  ServerNotTold: Boolean;

function InitializeSetup: Boolean;
begin
  Result := True;
  if not RegKeyExists(HKLM, ServerSetupKey) then exit;
  if WizardSilent then
    Log('Vibe itself is installed on this computer, where Vibe Worker wouldn''t take any load off. It is installed all the same.')
  else
    Result := MsgBox('Vibe Worker is for other computers: here it wouldn''t take any load off. Install it all the same?',
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
end;

procedure InitializeWizard;
var
  Hint: TNewStaticText;
begin
  // Below the two ways to run: what is true for both.
  WizardForm.TasksList.Height := ScaleY(100);
  Hint := TNewStaticText.Create(WizardForm);
  Hint.Parent := WizardForm.SelectTasksPage;
  Hint.Caption := 'Both show an icon next to the clock.';
  Hint.Left := WizardForm.TasksList.Left;
  Hint.Top := WizardForm.TasksList.Top + WizardForm.TasksList.Height + ScaleY(8);
end;

// Not when the task that updates runs setup: then nobody is there.
function FromUpdater: Boolean;
begin
  Result := ExpandConstant('{param:FROMUPDATER|0}') = '1';
end;

// Started with "Run as administrator", setup has no other account than that administrator's, and that can be somebody else's than that
// of the person at the screen. So whoever would start a program says it: 0, the person for whom Vibe Worker is set up; 1, somebody else
// with the rights of an administrator; 2, somebody else without them, who is the one who has started setup.
function WhoStarts: Integer;
var
  Who: String;
begin
  if not RegQueryStringValue(HKLM, WorkerKey, 'TrayUser', Who) then Who := '';
  if AskedFor <> 'for ' + Who then
  begin
    AskedFor := 'for ' + Who;
    if not ExecAsOriginalUser(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
        '-NoProfile -NonInteractive -Command "$me = [Security.Principal.WindowsIdentity]::GetCurrent(); if ($me.User.Value -eq ''' + Who + ''') { exit 0 }; ' +
        'if (([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 1 }; exit 2"',
        '', SW_HIDE, ewWaitUntilTerminated, WhoItIs) then WhoItIs := 1;
    Log('What setup starts for the person would run as: ' + IntToStr(WhoItIs) + ' (0: that person, 1: another administrator, 2: another one).');
  end;
  Result := WhoItIs;
end;

// Once the files are there and the worker is set up.
function ForPerson: Boolean;
begin
  Result := not FromUpdater and (WhyNotRunning = '') and (WhoStarts = 0);
end;

// Whether a tray app that is there already starts when its person signs in: they can have switched that off since. Yes when nobody
// can tell, for their part of the registry is only there while they are signed in.
function StartsAtSignIn: Boolean;
var
  Who: String;
begin
  Result := True;
  if not RegQueryStringValue(HKLM, WorkerKey, 'TrayUser', Who) or (Who = '') then exit;
  if not RegKeyExists(HKU, Who) then exit;
  Result := RegValueExists(HKU, Who + '\Software\Microsoft\Windows\CurrentVersion\Run', 'Vibe Worker');
end;

function Mode: String;
begin
  if WizardIsTaskSelected('tray') then Result := 'tray' else Result := 'background';
end;

// For the last page, when setup can't start it as the person.
function StartsLater: String;
begin
  if Mode = 'background' then
    Result := 'Vibe Worker runs already. Its icon comes when you sign in the next time, or now when you open it from the Start menu.'
  else if WizardIsTaskSelected('tray\autostart') then
    Result := 'Vibe Worker starts when you sign in the next time, or now when you open it from the Start menu.'
  else
    Result := 'Vibe Worker starts when you open it from the Start menu.';
end;

procedure CurPageChanged(CurPageID: Integer);
var
  InBackground: Cardinal;
begin
  // (A silent run comes by here as well.)
  if (CurPageID = wpFinished) and not FromUpdater and (WhyNotRunning = '') and not ForPerson then
  begin
    Log('Nothing is started for the person. ' + StartsLater);
    WizardForm.FinishedLabel.Caption := WizardForm.FinishedLabel.Caption + #13#10#13#10 + StartsLater;
    WizardForm.FinishedLabel.AdjustHeight;
  end;
  if (CurPageID <> wpSelectTasks) or TasksPagePrepared then exit;
  TasksPagePrepared := True;
  if ExpandConstant('{param:TASKS|not given}') <> 'not given' then exit;
  if not RegQueryDWordValue(HKLM, WorkerKey, 'ServiceMode', InBackground) or (InBackground <> 0) then exit;
  if StartsAtSignIn then WizardSelectTasks('tray,tray\autostart') else WizardSelectTasks('tray');
end;

// A text as PowerShell reads it, whatever is in it. It takes the curved ones for quotes, too.
function InQuotes(S: String): String;
begin
  StringChangeEx(S, '''', '''''', True);
  StringChangeEx(S, #$2018, #$2018#$2018, True);
  StringChangeEx(S, #$2019, #$2019#$2019, True);
  StringChangeEx(S, #$201A, #$201A#$201A, True);
  StringChangeEx(S, #$201B, #$201B#$201B, True);
  Result := '''' + S + '''';
end;

// Runs vibe-worker-setup.ps1 out of a folder. '' when it has done what it was asked, else its sentence why not. The log has all
// that it says.
function SetupScript(const Folder, Args: String): String;
var
  Code, I: Integer;
  Said: TExecOutput;
begin
  Log('vibe-worker-setup.ps1 ' + Args);
  Result := '';
  Code := -1;
  try
    // (1: when Windows doesn't let the script run at all, it hasn't given a code.)
    if not ExecAndCaptureOutput(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
        '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
        '$LASTEXITCODE = 1; & ' + InQuotes(Folder + '\vibe-worker-setup.ps1') + ' ' + Args + ' -Verbose; exit $LASTEXITCODE"',
        '', SW_SHOWNORMAL, ewWaitUntilTerminated, Code, Said) then
    begin
      Result := SysErrorMessage(Code);
      Code := -1;
    end;
  except
    Result := GetExceptionMessage;
  end;
  for I := 0 to GetArrayLength(Said.StdOut) - 1 do
  begin
    Log('  ' + Said.StdOut[I]);
    // Its last line is the sentence.
    if Trim(Said.StdOut[I]) <> '' then Result := Trim(Said.StdOut[I]);
  end;
  for I := 0 to GetArrayLength(Said.StdErr) - 1 do Log('  ' + Said.StdErr[I]);
  Log('It ended with ' + IntToStr(Code) + '.');
  LastCode := Code;
  if Code = 0 then Result := ''
  else if Result = '' then Result := 'Windows PowerShell didn''t run vibe-worker-setup.ps1.';
end;

// Whether the program may go into a folder: '', or a sentence why not.
function CheckFolder(const Dir, More: String): String;
begin
  ExtractTemporaryFile('shared.ps1');
  ExtractTemporaryFile('vibe-worker-setup.ps1');
  Result := SetupScript(ExpandConstant('{tmp}'), '-Check -AppDir ' + InQuotes(Dir) + More);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Why: String;
begin
  Result := True;
  // While another folder can still be chosen. (A silent run comes by here as well, and hears of it in PrepareToInstall.)
  if (CurPageID <> wpSelectDir) or WizardSilent then exit;
  Why := CheckFolder(WizardDirValue, '');
  if Why = '' then exit;
  MsgBox(Why, mbError, MB_OK);
  Result := False;
end;

// The icon was asked to quit, and nothing of this version runs instead. Only in a folder that -Stop has found closed.
procedure StartIconAgain(const App: String);
var
  Code: Integer;
begin
  if FromUpdater or not FileExists(App + '\VibeWorkerTray.exe') then exit;
  // (Nobody is known yet where setup breaks off the first time.)
  if WhoStarts = 1 then
  begin
    Log('The icon comes back when somebody signs in or opens it.');
    exit;
  end;
  Log('The icon is started again, as the person.');
  if not ExecAsOriginalUser(App + '\VibeWorkerTray.exe', '', App, SW_SHOWNORMAL, ewNoWait, Code) then Log('It isn''t: ' + SysErrorMessage(Code));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  App: String;
begin
  App := ExpandConstant('{app}');
  Result := CheckFolder(App, ' -Mode ' + Mode);
  if Result = '' then
  begin
    Result := SetupScript(ExpandConstant('{tmp}'), '-Stop -AppDir ' + InQuotes(App));
    // (2: something can't be ended. Refused, it has ended nothing.)
    if LastCode = 2 then StartIconAgain(App);
  end;
  if Result = '' then StoppedIn := App;
  // Inno Setup puts files of its own there before the first one of ours. In Program Files a folder with something in it is only
  // taken when this program is in it, so an installation that breaks off that early could never be begun again.
  if (Result = '') and not FileExists(App + '\vibe-worker.exe') then SaveStringToFile(App + '\vibe-worker.exe', '', False);
end;

// Comes before each file of the page.
procedure RemoveOldPage;
begin
  if OldPageRemoved then exit;
  OldPageRemoved := True;
  DelTree(ExpandConstant('{app}\pages'), True, True, True);
end;

procedure StartWorker;
var
  Args: String;
begin
  Args := '-Mode ' + Mode;
  if FromUpdater then Args := Args + ' -Update'
  // It is written for the person by setup itself, for that can be somebody else than whoever setup runs as.
  else if Mode = 'tray' then
  begin
    if WizardIsTaskSelected('tray\autostart') then Args := Args + ' -SignIn on' else Args := Args + ' -SignIn off';
  end;
  // All files are there, so what came of an update before counts no more, nor one that wasn't done to its end.
  if not FromUpdater then
  begin
    DeleteFile(ExpandConstant('{app}\updates\result.json'));
    DeleteFile(ExpandConstant('{app}\updates\installing.json'));
  end;
  // From here on the script switches the task on again by itself, or leaves it off where it refuses the folder.
  StoppedIn := '';
  WhyNotRunning := SetupScript(ExpandConstant('{app}'), Args);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  // PrepareToInstall has switched the task off. When the folder is refused now, off it stays: nothing is started from there.
  if (CurStep = ssPostInstall) and (WhyNotRunning <> '') and not WizardSilent then
    MsgBox('The files of Vibe Worker are installed, but setting it up failed: ' + WhyNotRunning + #13#10#13#10 +
      'Run the setup program again. Until then this computer may not help your Vibe server.', mbError, MB_OK);
end;

function GetCustomSetupExitCode: Integer;
begin
  if WhyNotRunning <> '' then Result := 9 else Result := 0;
end;

// Comes at every end, also when Inno Setup breaks off while it copies: then nothing else would switch the task on again.
procedure DeinitializeSetup;
var
  Size: Integer;
begin
  if StoppedIn = '' then exit;
  if not FileSize(StoppedIn + '\vibe-worker.exe', Size) or (Size = 0) then
  begin
    Log('Setup broke off before vibe-worker.exe was there, so nothing is started.');
    exit;
  end;
  Log('Setup broke off. What it has stopped goes on.');
  SetupScript(ExpandConstant('{tmp}'), '-Resume');
  StartIconAgain(StoppedIn);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  App, Args, Why: String;
  Code: Integer;
begin
  App := ExpandConstant('{app}');
  if CurUninstallStep = usUninstall then
  begin
    Args := '-Uninstall';
    if not UninstallSilent then
      if MsgBox('Also delete the settings of Vibe Worker, and the key by which your Vibe server knows this computer?' + #13#10#13#10 +
          'Choose No to keep them for a later installation.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      begin
        Args := Args + ' -RemoveData';
        // While the worker still runs and has its key.
        ServerNotTold := not Exec(App + '\VibeWorkerTray.exe', '--leave', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0);
      end;
    Why := SetupScript(App, Args);
    DelTree(App + '\pages', True, True, True);
    if (Why <> '') and not UninstallSilent then MsgBox('Not all of Vibe Worker could be removed: ' + Why, mbError, MB_OK);
  end;
  if (CurUninstallStep = usDone) and ServerNotTold then
    MsgBox('Remove this computer in Vibe under Admin ' + #$2192 + ' Transcoding ' + #$2192 + ' Other computers too.', mbInformation, MB_OK);
end;
