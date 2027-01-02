import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { functionsOf, sharedPs1 } from '../../scripts/lib/shared-ps1.mjs';
import { checkVersion, findIscc, noteVersion, writeSha256 } from '../../scripts/lib/windows-setup.mjs';
import { filesOf } from '../../scripts/release-files.mjs';
import { removeAll } from './film-fake.ts';

/* Vibe Worker's setup on Windows takes the functions for folders and versions out of the server's scripts, so that a repair there reaches both. It is a program of
   its own all the same, and must never touch a server on the same PC. What setup and its script do is tried on Windows: scripts/worker-setup-test.ps1. */

const packaging = new URL('../../packaging/', import.meta.url);
const read = (file: string) => fs.readFileSync(new URL(file, packaging), 'utf8').replace(/\r\n/g, '\n');
const own = fs.readdirSync(new URL('windows-worker/', packaging)).map((name) => `windows-worker/${name}`);
const setup = read('windows-worker/vibe-worker-setup.ps1');
const wizard = read('windows-worker/vibe-worker.iss');
/** Without comments, which may speak of what isn't done. */
const code = (text: string) => text.replace(/<#[^]*?#>/g, '').replace(/^\s*(#|;|\/\/).*$/gm, '');
/** The lines of a section of the wizard, without comments. */
const section = (name: string) => (wizard.split(/^(?=\[\w+\]$)/m).find((s) => s.startsWith(`[${name}]\n`)) ?? '').split('\n').slice(1).filter((l) => l && !l.startsWith(';'));
/** The body of a function or procedure of the wizard. */
const body = (name: string) => new RegExp(`^(?:function|procedure) ${name}\\b[^]*?^end;`, 'm').exec(wizard)?.[0] ?? '';

/** The functions of the server's scripts that the worker's need, by the script they come from. */
const WANTED = {
  'windows-installer/tray-data-access.ps1': [
    'Test-PersonSid', 'Get-AccountName', 'Get-OwnerSid', 'Get-SessionUserSid', 'New-Rule', 'Get-Access', 'Get-AccessSummary', 'New-Access',
    'Use-Held', 'Open-Folder', 'Open-Target', 'Get-ListText', 'Set-AllAccess', 'Get-FullName', 'Test-Inside', 'Test-WholeDrive', 'Test-UnderProgramFiles', 'Assert-OwnFolder', 'Protect-ProgramFolder',
    'Test-OnDrive', 'Get-FoldersAbove', 'Read-Access', 'Find-Stranger', 'Find-OpenAbove', 'Get-OtherPlaces',
  ],
  'windows/update-vibe.ps1': ['Read-Values', 'Test-Version', 'Save-File', 'Split-Semver', 'Compare-Semver'],
};

test("the worker's scripts get the functions for folders and versions as the server's have them", () => {
  const shared = sharedPs1(read);
  const its = functionsOf(shared);
  assert.deepEqual([...its.keys()], Object.values(WANTED).flat());
  for (const [file, names] of Object.entries(WANTED)) for (const name of names) assert.equal(its.get(name), functionsOf(read(file)).get(name), name);
  // The accounts that those functions name come before them.
  for (const account of ['SystemSid', 'AdminsSid', 'UsersSid', 'InstallerSid', 'Admins']) {
    const at = shared.search(new RegExp(`\\$${account} = `));
    assert.ok(at >= 0 && at < shared.indexOf('\nfunction '), account);
  }
});

test("a function that the server's scripts no longer have under its name is named, and nothing is packed", () => {
  for (const [file, names] of Object.entries(WANTED)) {
    for (const name of names) {
      const renamed = (f: string) => (f === file ? read(f).replace(`function ${name}`, `function ${name}Now`) : read(f));
      assert.throws(() => sharedPs1(renamed), new RegExp(`${path.basename(file)} has no ${name}$`));
    }
  }
  const noAccounts = (f: string) => read(f).replace(/^\$Admins = /m, '$Administrators = ');
  assert.throws(() => sharedPs1(noAccounts), /tray-data-access\.ps1 has no \$Admins$/);
});

test('a function is cut out whole, and one that is there twice or has no end is noticed', () => {
  const one = 'function One { 1 }';
  const two = "function Two-Lines($A) {\n  if ($A) {\n    'x'\n  }\n}";
  assert.deepEqual([...functionsOf(`# text\n${one}\n\n${two}\nTwo-Lines`)], [['One', one], ['Two-Lines', two]]);
  assert.deepEqual([...functionsOf(two.replace(/\n/g, '\r\n'))], [['Two-Lines', two]], 'also with the ends of lines that Windows has');
  assert.throws(() => functionsOf(`${one}\n${one}`), /One is there twice/);
  assert.throws(() => functionsOf('function Open {\n  1\n'), /Open has no end/);
});

test("none of the server's names stands in a file of the worker", () => {
  // By name what must not be there, and the server's file that has it: a look that finds nothing there would find nothing here either.
  const names: [string, RegExp, string][] = [
    ['task', /(['"])Vibe( updater| update)?\1/, 'windows/update-vibe.ps1'],
    ['folder', /\\Vibe(?! ?Worker)/, 'windows-installer/vibe.iss'],
    ['registry key', /SOFTWARE\\Vibe(?! Worker)/i, 'windows-installer/vibe.iss'],
    ['AppId', /6F1C3B52-8E4A-4C1D-9B7E-2A5D0C9E4F17/i, 'windows-installer/vibe.iss'],
    ['folder of an older name', /(['"\\])(Kinora|MediaMax)\b/, 'windows/install-service.ps1'],
  ];
  const its = [...own.map((file) => [file, read(file)]), ['shared.ps1', sharedPs1(read)]];
  for (const [what, name, server] of names) {
    assert.match(code(read(server)), name, `the server's ${what} is found in ${server}`);
    for (const [file, text] of its) assert.doesNotMatch(code(text), name, `the server's ${what} in ${file}`);
  }
});

test('names of tasks stand in quotes', () => {
  assert.match(setup, /\$TaskName = 'Vibe Worker'\n/);
  assert.match(setup, /\$CardsTaskName = 'Vibe Worker graphics cards'\n/);
  assert.match(setup, /\$UpdaterTaskName = 'Vibe Worker updater'\n/);
  const given = [...setup.matchAll(/-TaskName\s+([^\s)]+)/g)].map((m) => m[1]);
  assert.ok(given.length > 3, 'tasks are named');
  assert.deepEqual(given.filter((name) => !['$TaskName', '$CardsTaskName', '$UpdaterTaskName'].includes(name)), []);
  for (const file of own) assert.doesNotMatch(read(file), /\/TN\s+(?!["'$])/i, file);
});

test('the setup program has an id of its own that never changes, and the name by which a release is looked through', () => {
  // By it Windows and every later setup find the one that is installed.
  assert.ok(section('Setup').includes('AppId={{97A58AA9-E590-41D4-A59E-E4702BF29EA4}'));
  const name = /^\s*#define OutputBase "([^"]+)" \+ AppVersion \+ "([^"]+)"$/m.exec(wizard);
  assert.ok(name);
  assert.ok(filesOf('1.2.3', { app: true }).includes(`${name[1]}1.2.3${name[2]}.exe`));
});

test('it runs in the background unless somebody chooses otherwise, and an update asks the registry, not Inno Setup, how it ran', () => {
  const tasks = section('Tasks');
  assert.deepEqual(tasks.map((l) => /^Name: "([^"]+)"; Description: "([^"]+)"/.exec(l)?.slice(1)), [
    ['background', 'As a background service: helps from the moment Windows starts'],
    ['tray', 'As a tray app: helps only while you are signed in'],
    ['tray\\autostart', 'Start Vibe Worker when I sign in'],
  ]);
  assert.match(tasks[0]!, /Flags: exclusive$/);
  assert.match(tasks[1]!, /Flags: exclusive unchecked$/);
  // A ticked item would tick the one above it, and setup would start with the tray app.
  assert.match(tasks[2]!, /Flags: unchecked$/);
  assert.match(wizard, /'Both show an icon next to the clock\.'/);
  assert.ok(section('Setup').includes('UsePreviousTasks=no'));
  assert.match(body('CurPageChanged'), /param:TASKS[^]*'ServiceMode'[^]*WizardSelectTasks\('tray/);
});

test('the page that asks how it runs says so in its heading, and nothing on it or on the page after it speaks of "additional tasks"', () => {
  // What Inno Setup says there by itself, in each of the four places.
  const said = new Map(section('Messages').map((l) => /^(\w+)=(.+)$/.exec(l)?.slice(1) as [string, string]));
  assert.deepEqual([...said.keys()], ['WizardSelectTasks', 'SelectTasksDesc', 'SelectTasksLabel2', 'ReadyMemoTasks']);
  for (const [name, text] of said) assert.doesNotMatch(text, /task|additional|Setup|service/i, name);
});

test('in the code of both setup programs each name stands for one thing, as their compiler wants it', () => {
  for (const file of ['windows-worker/vibe-worker.iss', 'windows-installer/vibe.iss']) {
    const its = (read(file).split(/^\[Code\]$/m)[1] ?? '').replace(/^\s*\/\/.*$/gm, '');
    const names = (what: string) => [...what.matchAll(/([\w, ]+?)\s*:\s*\w+/g)].flatMap(([, list]) => list!.split(',').map((name) => name.trim().replace(/^(const|var) /, '').toLowerCase()));
    const routines = [...its.matchAll(/^(?:function|procedure) (\w+)(?:\(([^)]*)\))?[^;]*;\n(?:var\n([^]*?))?begin$/gm)];
    const global = [...routines.map(([, name]) => name!.toLowerCase()), ...names(/^var\n((?: {2}.*\n|\n)+)/m.exec(its)?.[1] ?? '')];
    assert.ok(routines.length > 5 && new Set(global).size === global.length, file);
    for (const [, name, given = '', own = ''] of routines) {
      const local = [...names(given), ...names(own)];
      assert.deepEqual(local.filter((one, i) => global.includes(one) || local.indexOf(one) !== i), [], `${file} ${name}`);
    }
  }
});

test('an update of a tray app by hand keeps whether it starts when its person signs in', () => {
  assert.match(body('CurPageChanged'), /if StartsAtSignIn then WizardSelectTasks\('tray,tray\\autostart'\) else WizardSelectTasks\('tray'\);/);
  // The entry of the person whom the registry names, by the name that the script knows it by. Without their part of the registry nobody can tell, and it is ticked.
  const look = body('StartsAtSignIn');
  assert.match(look, /'TrayUser'[^]*not RegKeyExists\(HKU, \w+\)[^]*RegValueExists\(HKU, \w+ \+ '\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'Vibe Worker'\)/);
  assert.match(setup, /\$SignInName = 'Vibe Worker'\n/);
});

test('it looks at the folder before it stops anything, and its program is the first file there', () => {
  assert.match(body('CheckFolder'), /SetupScript\([^\n]*'-Check /);
  assert.match(body('PrepareToInstall'), /^  Result := CheckFolder\([^]*?;\n  if Result = '' then\n  begin\n    Result := SetupScript\([^\n]*'-Stop /m);
  // In Program Files a folder is only taken again with that file in it: one that was begun and broke off, too.
  const installed = section('Files').filter((l) => !/Flags: dontcopy$/.test(l)).map((l) => /^Source: "([^"]+)"/.exec(l)?.[1]);
  assert.deepEqual(installed, ['{#SourceDir}\\vibe-worker.exe', '{#SourceDir}\\pages\\*', '{#SourceDir}\\*', '{#SourceDir}\\shared.ps1', '{#SourceDir}\\vibe-worker-setup.ps1', '{#TrayExe}']);
  // Folders, account and task come once all files are there.
  assert.match(section('Files').at(-1)!, /AfterInstall: StartWorker$/);
  assert.match(body('StartWorker'), /'-Mode '/);
});

test('when the copying breaks off, the program that runs then has its page: without it nobody would hear that the update has failed', () => {
  // The files of an earlier page go once the new program is there, and those of this one come right after that.
  assert.ok(!section('InstallDelete').some((l) => l.includes('pages')));
  const files = section('Files');
  assert.match(files.find((l) => l.includes('\\pages\\*'))!, /DestDir: "\{app\}\\pages"; .*BeforeInstall: RemoveOldPage$/);
  // Setup takes back each new file when it breaks off, but for those that it wouldn't uninstall. So uninstalling removes the page by itself,
  // once the programs have been ended.
  assert.match(files.find((l) => l.includes('\\pages\\*'))!, /Flags: [^;]*\buninsneveruninstall\b/);
  assert.match(body('CurUninstallStepChanged'), /Why := SetupScript\(App, Args\);\n    DelTree\(App \+ '\\pages', True, True, True\);/);
  assert.match(files.find((l) => l.startsWith('Source: "{#SourceDir}\\*"'))!, /Excludes: "\\vibe-worker\.exe,\\pages\\\*,/);
  // (It is called for each of the files.)
  assert.match(body('RemoveOldPage'), /if OldPageRemoved then exit;\n  OldPageRemoved := True;\n  DelTree\(ExpandConstant\('\{app\}\\pages'\), True, True, True\);/);
});

test('the large files are unpacked once: what lies before them in the setup program is installed after all of them', () => {
  // All of it is packed as one piece, each file once and in the order of these lines. To get at one that lies further back setup begins again at the front.
  assert.ok(section('Setup').includes('SolidCompression=yes'));
  const its: Record<string, number> = { 'ffmpeg.exe': 100, 'LICENSE.txt': 1, 'pages\\index.html': 1, 'shared.ps1': 1, 'update-vibe-worker.ps1': 1, 'vibe-worker-setup.ps1': 1, 'vibe-worker.exe': 90 };
  const lines = section('Files').map((l) => {
    const source = /^Source: "([^"]+)"/.exec(l)![1]!;
    const not = (/Excludes: "([^"]+)"/.exec(l)?.[1] ?? '').split(',').filter(Boolean);
    const fits = (pattern: string, name: string) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);
    const from = source.replace('{#SourceDir}\\', '');
    return {
      installed: !/Flags: dontcopy$/.test(l),
      files: source === '{#TrayExe}' ? [source] : Object.keys(its).filter((name) => fits(from, name) && !not.some((pattern) => fits(pattern.slice(1), name))),
    };
  });
  const packed = [...new Set(lines.flatMap((l) => l.files))];
  const installed = lines.filter((l) => l.installed).flatMap((l) => l.files);
  assert.deepEqual([...installed].sort(), [...Object.keys(its), '{#TrayExe}'].sort(), 'each file is installed, and once');
  const size = (name: string) => its[name] ?? 1;
  let [unpacked, at] = [0, 0];
  for (const name of installed) {
    const place = packed.indexOf(name);
    if (place < at) at = 0;
    unpacked += packed.slice(at, place + 1).reduce((sum, one) => sum + size(one), 0);
    at = place + 1;
  }
  const once = packed.reduce((sum, name) => sum + size(name), 0);
  assert.ok(unpacked < once + 10, `${unpacked} unpacked, and all files together are ${once}`);
});

test('what an installation that broke off has left goes, so that the folder does not stay behind and is refused the next time', () => {
  assert.ok(section('InstallDelete').includes('Type: files; Name: "{app}\\is-*.tmp"'));
  assert.deepEqual(section('UninstallDelete'), ['Type: files; Name: "{app}\\unins*.*"', 'Type: filesandordirs; Name: "{app}\\updates"', 'Type: files; Name: "{app}\\chosen.txt"']);
});

test('when the copying breaks off, the task that was switched off before it is switched on again, unless the program is the empty file', () => {
  assert.match(body('PrepareToInstall'), /'-Stop [^]*\n  if Result = '' then StoppedIn := App;/);
  // From -Mode on it is the script that does it, or leaves it off where the folder is refused.
  assert.match(body('StartWorker'), /StoppedIn := '';[^]*SetupScript\(/);
  assert.match(body('DeinitializeSetup'), /if StoppedIn = '' then exit;[^]*FileSize\(StoppedIn \+ '\\vibe-worker\.exe', Size\)[^]*Size = 0[^]*exit;[^]*SetupScript\([^\n]*'-Resume'\)/);
});

test('what was asked to quit is started again when nothing was installed: the icon, as the person, and never by the task that updates', () => {
  // By its exit code: refused, the script has ended nothing, and a folder that others may change can hold an icon of theirs.
  assert.match(body('PrepareToInstall'), /'-Stop [^]*if LastCode = 2 then StartIconAgain\(App\);/);
  assert.match(body('SetupScript'), /LastCode := Code;/);
  assert.match(body('DeinitializeSetup'), /Size = 0[^]*exit;[^]*'-Resume'\);\n  StartIconAgain\(StoppedIn\);/);
  assert.match(body('StartIconAgain'), /if FromUpdater or not FileExists\((\w+) \+ '\\VibeWorkerTray\.exe'\) then exit;[^]*ExecAsOriginalUser\(\1 \+ '\\VibeWorkerTray\.exe', '',/);
});

test('what came of an update before counts no more once somebody has installed one by hand', () => {
  // All files are there by then, and the worker that reads it is started right after that.
  assert.match(body('StartWorker'), /if not FromUpdater then\n  begin\n    DeleteFile\(ExpandConstant\('\{app\}\\updates\\result\.json'\)\);\n    DeleteFile\(ExpandConstant\('\{app\}\\updates\\installing\.json'\)\);\n  end;[^]*SetupScript\(/);
});

test('it opens nothing to the network, sets no variable for the PC, and starts the icon as the person', () => {
  const what = /firewall|netsh|Session Manager|^ChangesEnvironment/im;
  assert.match(code(read('windows-installer/vibe.iss')), what, "it is found in the server's setup, which does that");
  assert.doesNotMatch(code(wizard), what);
  const runs = section('Run');
  assert.ok(runs.length > 0);
  for (const line of runs) assert.match(line, /^Filename: "\{app\}\\VibeWorkerTray\.exe";.*\brunasoriginaluser\b.*Check: ForPerson\b/);
});

test('setup starts nothing for the person as somebody else, says on its last page when it starts then, and writes itself whether the tray app starts at sign-in', () => {
  // Whoever would start it says whether it is the person whom the script has written down.
  assert.match(body('WhoStarts'), /RegQueryStringValue\(HKLM, WorkerKey, 'TrayUser', Who\)[^]*ExecAsOriginalUser\([^]*WindowsIdentity\]::GetCurrent\(\)[^]*-eq ''' \+ Who \+ '''\) \{ exit 0 \}/);
  assert.match(body('ForPerson'), /and \(WhoStarts = 0\);/);
  assert.match(body('StartIconAgain'), /if WhoStarts = 1 then[^]*exit;[^]*ExecAsOriginalUser\(/);
  assert.match(body('CurPageChanged'), /CurPageID = wpFinished\)[^]*not ForPerson then[^]*FinishedLabel\.Caption \+ [^\n]*StartsLater;/);
  assert.match(body('StartWorker'), /if FromUpdater then Args := Args \+ ' -Update'[^]*else if Mode = 'tray' then[^]*WizardIsTaskSelected\('tray\\autostart'\) then Args := Args \+ ' -SignIn on' else Args := Args \+ ' -SignIn off';/);
  assert.match(code(setup), /\[ValidateSet\('on', 'off'\)\]\[string\]\$SignIn,/);
  // Both write the same program there.
  assert.match(read('windows-worker/VibeWorkerTray.cs'), /run\.SetValue\("Vibe Worker", "\\"" \+ Application\.ExecutablePath \+ "\\""\);/);
});

test('the uninstaller names the way in Admin to the list of other computers as Admin has it', () => {
  const words = fs.readFileSync(new URL('../../shared/src/locales/en.ts', import.meta.url), 'utf8');
  const way = /Remove this computer in Vibe under (.*) too\./.exec(body('CurUninstallStepChanged'))?.[1];
  assert.equal(way, "Admin ' + #$2192 + ' Transcoding ' + #$2192 + ' Other computers");
  for (const word of ['Transcoding', 'Other computers']) assert.ok(words.includes(`: '${word}',`), word);
});

test('a folder that was packed as another version, or not to its end, does not go into a setup program', () => {
  const app = path.join(folder, '.worker-app');
  assert.throws(() => checkVersion(app, '1.0.70'), /package-worker\.mjs/, 'nobody knows its version');
  fs.mkdirSync(app);
  noteVersion(app, '1.0.70');
  assert.deepEqual(fs.readdirSync(app), [], 'nothing of that is put on the PC');
  checkVersion(app, '1.0.70');
  assert.throws(() => checkVersion(app, '1.0.71'), /1\.0\.70, not 1\.0\.71/);
  noteVersion(app, null);
  assert.throws(() => checkVersion(app, '1.0.70'), /package-worker\.mjs/, 'it is just being packed anew');
});

test('Inno Setup is where it is said to be, else in Program Files; without it the sentence says how to get it', () => {
  const at = path.join(folder, 'x86', 'Inno Setup 6', 'ISCC.exe');
  const own = path.join(folder, 'own.exe');
  fs.mkdirSync(path.dirname(at), { recursive: true });
  for (const file of [at, own]) fs.writeFileSync(file, '');
  const programs = { 'ProgramFiles(x86)': path.join(folder, 'x86'), ProgramFiles: path.join(folder, 'none') };
  assert.equal(findIscc({ ...programs, ISCC: own }), own);
  assert.equal(findIscc(programs), at);
  assert.throws(() => findIscc({}), /choco install innosetup/);
});

test('beside a setup program lies its checksum, with its name as sha256sum writes it', () => {
  const file = path.join(folder, 'a setup.exe');
  fs.writeFileSync(file, 'abc');
  assert.equal(writeSha256(file), 3);
  assert.equal(fs.readFileSync(`${file}.sha256`, 'utf8'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a setup.exe\n');
});

/* ------------------------------ in PowerShell, where there is one ------------------------------ */

const powershell = ['powershell.exe', 'pwsh'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-setup-'));
after(() => removeAll(folder));
test('both setup programs ask by name for the protection from links that Windows has, so an older Inno Setup, which does not know it, builds neither', () => {
  for (const file of ['windows-worker/vibe-worker.iss', 'windows-installer/vibe.iss']) assert.match(/^\[Setup\]\n[^]*?(?=^\[)/m.exec(code(read(file)))![0], /^RedirectionGuard=yes$/m, file);
});

const skip = !powershell && 'no PowerShell here';

/** Runs code beside the functions of the setup script and those it shares with the server's, and gives what it said. What Windows would answer the code says itself. */
function inSetup(name: string, code: string) {
  const file = path.join(folder, `${name}.ps1`);
  const values = setup.slice(setup.indexOf("$ErrorActionPreference = "), setup.indexOf('$ProgramData = '));
  fs.writeFileSync(file, [sharedPs1(read), values, 'function Write-Log([string]$Message) { }', ...functionsOf(setup).values(), code].join('\n\n'));
  return execFileSync(powershell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', stdio: 'pipe' }).replace(/\r\n/g, '\n').trim();
}

/** Folders in the hand of the script (Open-Folder), made up: what is in them is really there, and $script:noted says by the last name what each got as its list at last.
    How they really are held is tried on Windows: held-folders.test.ts. */
const HELD = `
  $script:noted = [ordered]@{}
  function New-Held($Path) {
    $item = Microsoft.PowerShell.Management\\Get-Item -LiteralPath $Path -Force
    $held = [pscustomobject]@{ FullName = $Path; Name = $item.Name; PSIsContainer = $item.PSIsContainer; LinkType = $item.LinkType; Length = $item.Length }
    $held | Add-Member ScriptMethod Item { $it = "$($this.FullName)/$($args[0])"; if ([IO.File]::Exists($it) -or [IO.Directory]::Exists($it)) { New-Held $it } }
    $held | Add-Member ScriptMethod MakeFolder { New-Held ([IO.Directory]::CreateDirectory("$($this.FullName)/$($args[0])").FullName) }
    $held | Add-Member ScriptMethod MakeFile { [IO.File]::WriteAllBytes("$($this.FullName)/$($args[0])", $args[2]) }
    $held | Add-Member ScriptMethod LookInside { }
    $held | Add-Member ScriptMethod SetList { $script:noted[$this.Name] = $args[0] }
    $held | Add-Member ScriptMethod SetInside { }
    $held | Add-Member ScriptMethod Delete { if ($this.PSIsContainer) { [IO.Directory]::Delete($this.FullName, $true) } else { [IO.File]::Delete($this.FullName) } }
    $held | Add-Member ScriptMethod Dispose { }
    return $held
  }
  function Open-Folder($Dir) { if ([IO.Directory]::Exists($Dir)) { New-Held $Dir } }
  function Get-ListText($Rules) { "$Rules" }
  function Get-Access { }
  function Get-AccessSummary { }
`;

/** The lists of folders: whose it is, and by account the rights, with "below" for what only counts for things made in there later. */
const LISTS: [string, boolean, string, [string, number, string?][]][] = [
  // As Windows makes them.
  ['C:, Windows 10 and 11', true, 'installer', [['S-1-5-11', 0x4], ['S-1-5-11', 0x1301bf, 'below'], ['system', 0x1f01ff], ['admins', 0x1f01ff], ['users', 0x1200a9]]],
  ['C:, Windows Server', true, 'installer', [['system', 0x1f01ff], ['admins', 0x1f01ff], ['users', 0x1200a9], ['users', 0x4], ['users', 0x2, 'below'], ['S-1-3-0', 0x10000000, 'below']]],
  ['D:, another drive', true, 'system', [['admins', 0x1f01ff], ['system', 0x1f01ff], ['S-1-5-11', 0x1301bf], ['S-1-5-11', -0x1fff0000, 'below'], ['users', 0x1200a9]]],
  ['Program Files', false, 'installer', [['installer', 0x1f01ff], ['system', 0x1301bf], ['admins', 0x1301bf], ['users', 0x1200a9], ['S-1-3-0', 0x10000000, 'below']]],
  ['a folder of the administrators, where others may add something', false, 'admins', [['admins', 0x1f01ff], ['users', 0x1200af]]],
  // Not the administrators' own.
  ['a folder of a person', false, 'S-1-5-21-1-1001', [['admins', 0x1f01ff]]],
  ['a drive of a person', true, 'S-1-5-21-1-1001', [['admins', 0x1f01ff]]],
  ['a folder on a drive of Windows 10, by what comes down there', false, 'admins', [['admins', 0x1f01ff], ['S-1-5-11', 0x1301bf]]],
  ['delete', false, 'admins', [['users', 0x10000]]],
  ['delete what is in there', false, 'admins', [['users', 0x40]]],
  ['delete what is on a drive', true, 'admins', [['users', 0x40]]],
  ['set the list', true, 'admins', [['users', 0x40000]]],
  ['take over', true, 'admins', [['users', 0x80000]]],
  ['everything, in one word', true, 'admins', [['S-1-1-0', 0x10000000]]],
  ['nobody owns it', false, '', [['admins', 0x1f01ff]]],
];

test("the folders above the program have to be the administrators' own, and a drive as Windows makes it is, also where others may add something", { skip }, () => {
  fs.writeFileSync(path.join(folder, 'lists.json'), JSON.stringify(LISTS));
  const said = inSetup('above', `
    $ids = @{ system = $SystemSid; admins = $AdminsSid; users = $UsersSid; installer = $InstallerSid }
    function Get-Id($Name) { if ($ids.ContainsKey($Name)) { $ids[$Name] } else { $Name } }
    function Get-Access($Item) {
      if (-not $Item.List) { throw 'Attempted to perform an unauthorized operation.' }
      $list = $Item.List
      $rules = foreach ($r in $list[3]) {
        [pscustomobject]@{ AccessControlType = 'Allow'; IdentityReference = [pscustomobject]@{ Value = (Get-Id $r[0]) }; FileSystemRights = $r[1]; PropagationFlags = $(if ($r[2]) { 2 } else { 0 }) }
      }
      $acl = [pscustomobject]@{ Rules = @($rules); Owner = $(if ($list[2]) { [pscustomobject]@{ Value = (Get-Id $list[2]) } }) }
      $acl | Add-Member ScriptMethod GetOwner { $this.Owner } -PassThru | Add-Member ScriptMethod GetAccessRules { $this.Rules }
      return $acl
    }
    $lists = ConvertFrom-Json (Get-Content -Raw -LiteralPath "$PSScriptRoot/lists.json")
    foreach ($list in $lists) {
      $folder = [pscustomobject]@{ FullName = $list[0]; Parent = $(if (-not $list[1]) { 'C:' }); List = $list }
      "$($list[0]): $(if (Find-Stranger $folder) { 'no' } else { 'yes' })"
    }
    # From the drive down, and the sentence names a place that works.
    function Join-Path($A, $B) { "$($A.TrimEnd('\\'))\\$B" }
    function Get-AccountName($Sid) { $Sid }
    function Get-FoldersAbove { foreach ($i in $way) { [pscustomobject]@{ FullName = $lists[$i][0]; Parent = $(if (-not $lists[$i][1]) { 'C:' }); Root = [pscustomobject]@{ FullName = 'C:\\' }; List = $lists[$i] } } }
    foreach ($way in @(0, 4), @(0, 5), @(6, 5)) { try { Assert-AdminsAbove 'X'; 'taken' } catch { ($_.Exception.Message -split 'administrators may change ')[1] } }
    function Get-FoldersAbove { [pscustomobject]@{ FullName = 'C:\\shut' } }
    try { Assert-AdminsAbove 'X'; 'taken' } catch { $_.Exception.Message }
  `);
  const programs = process.env.ProgramFiles ?? '';
  assert.deepEqual(said.split('\n'), [
    ...LISTS.map(([name], i) => `${name}: ${i < 5 ? 'yes' : 'no'}`),
    'taken',
    `where Vibe Worker lies, and a folder of a person can also be changed by S-1-5-21-1-1001. Choose C:\\Vibe Worker or a folder in ${programs}.`,
    `where Vibe Worker lies, and a drive of a person can also be changed by S-1-5-21-1-1001. Choose a folder in ${programs}.`,
    "C:\\shut can't be used: Windows doesn't say who may change it (Attempted to perform an unauthorized operation.).",
  ]);
});

/** What Windows answers about the task and the registry, in a table, and what is asked of it, a line each. */
const TASK = `
  $script:state = 'Ready'; $script:stored = @{ TrayUser = 'S-1-5-21-1-1001' }
  function Get-WorkerTask { [pscustomobject]@{ State = $script:state } }
  function Get-TaskFolder { 'its folder' }
  function Get-FullName($Dir) { $Dir }
  function Get-RunningFrom { }
  function Get-Stored($Name) { [string]$script:stored[$Name] }
  function Set-Stored($Name, $Type, $Value) { $script:stored[$Name] = $Value }
  function Remove-Stored($Name) { $script:stored.Remove($Name) }
  $script:atWork = $false
  function Set-AtWork { $script:atWork = $true }
  function Clear-Stopped { Remove-Stored 'Stopped'; $script:atWork = $false }
  function Disable-ScheduledTask { $script:state = 'Disabled' }
  function Enable-ScheduledTask { $script:state = 'Ready'; Write-Host 'enabled' }
  function Start-ScheduledTask { if ($script:state -eq 'Disabled') { throw 'is disabled' }; Write-Host 'started' }
  function Stop-ScheduledTask { }
  # (Without one Windows would load its own of all of these, and they would take the place of those here.)
  function Get-ScheduledTask { }
  function Set-SignIn { }
  function Register-Updater { }
  function Get-AccountName($Sid) { $Sid }
  # (The registry of the PC that this runs on stays out of it.)
  function Get-LoadedAccounts { 'S-1-5-21-1-1001' }
  function Get-RegistryFile { throw 'not here' }
  function Invoke-Reg { throw 'not here' }
  function Find-Account { $LocalServiceSid }
  function Write-Chosen { }
`;

/** What a test of the cards has said: each by its key, and whether it works. */
const cards = (which: Record<string, boolean> | null) => (which ? `@(${Object.entries(which).map(([key, works]) => `[pscustomobject]@{ key = '${key}'; works = $${works} }`).join(', ')})` : '$null');

test('the task runs with few rights, but for a PC on which a card only works with all of them', { skip }, () => {
  const [service, system] = ['S-1-5-19', 'S-1-5-18'];
  const TABLE: [string, Parameters<typeof cards>[0], Parameters<typeof cards>[0], string][] = [
    ['no card', {}, {}, service],
    ['all work', { a: true, b: true }, { a: true, b: true }, service],
    ['none works', { a: false }, { a: false }, service],
    ['one works as SYSTEM alone', { a: false }, { a: true }, system],
    ['one of two works as SYSTEM alone', { a: true, b: false }, { a: true, b: true }, system],
    ['another one fails there', { a: true, b: false }, { a: false, b: true }, system],
    ['the one that fails here fails there, too', { a: true, b: false }, { a: true, b: false }, service],
    ['it works here alone', { a: true }, { a: false }, service],
    ['nothing was said here', null, { a: true }, service],
    ['nothing was said there', { a: false }, null, service],
  ];
  const said = inSetup('account', TABLE.map(([, asService, asSystem]) => `Select-Account ${cards(asService)} ${cards(asSystem)}`).join('\n'));
  assert.deepEqual(said.split('\n'), TABLE.map(([, , , account]) => account), TABLE.map(([what]) => what).join(', '));
});

test('the cards are tried as SYSTEM only when one of them fails without its rights', { skip }, () => {
  const said = inSetup('asked', `
    function Test-CardsAs($Dir, $Account) { Write-Host "as $Account"; if ($Account -eq $SystemSid) { ,${cards({ a: true })} } else { ,$script:here } }
    foreach ($its in 'works', 'none', 'nothing said', 'fails') {
      $script:here = switch ($its) { 'works' { ,${cards({ a: true })} } 'none' { ,@() } 'nothing said' { $null } 'fails' { ,${cards({ a: false })} } }
      "$its, $(Find-Account 'its folder')"
    }
  `);
  assert.deepEqual(said.split('\n'), ['as S-1-5-19', 'works, S-1-5-19', 'as S-1-5-19', 'none, S-1-5-19', 'as S-1-5-19', 'nothing said, S-1-5-19', 'as S-1-5-19', 'as S-1-5-18', 'fails, S-1-5-18']);
});

test('what a test of the cards has written is read only when it is that', { skip }, () => {
  const TEXTS: [string, string][] = [
    ['{"cards":[]}', '0: '],
    ['{"cards":[{"key":"a","name":"A","works":true,"error":null}]}', '1: a=True'],
    ['{"cards":[{"key":"a","name":"A","works":false,"error":"no"},{"key":"b","name":"B","works":true,"error":null}]}', '2: a=False, b=True'],
    ...['', 'x', '{}', '[]', '{"cards":[{"key":"a","works":"true"}]}', '{"cards":[{"works":true}]}', JSON.stringify({ cards: [], more: 'x'.repeat(70_000) })].map((text): [string, string] => [text, 'nothing']),
  ];
  TEXTS.forEach(([text], i) => fs.writeFileSync(path.join(folder, `cards-${i}.json`), text));
  const said = inSetup('read', `
    foreach ($i in 0..${TEXTS.length - 1}) {
      $is = Read-Cards (Join-Path $PSScriptRoot "cards-$i.json")
      if ($null -eq $is) { 'nothing' } else { "$(@($is).Count): $(@($is | ForEach-Object { "$($_.key)=$($_.works)" }) -join ', ')" }
    }
  `);
  assert.deepEqual(said.split('\n').map((line) => line.trim()), TEXTS.map(([, is]) => is.trim()));
});

test('what a broken-off test of the cards has left is taken away before the next one, after it and by the uninstaller', { skip }, () => {
  const said = inSetup('cards-left', `
    ${TASK}
    ${HELD}
    $ProgramData = Join-Path $PSScriptRoot 'cards-left'
    $PageDir = Join-Path $ProgramData 'its page'
    $script:tasks = @($CardsTaskName, 'Another')
    function Get-ScheduledTask($TaskName) { if ($script:tasks -contains $TaskName) { [pscustomobject]@{ TaskName = $TaskName } } }
    function Unregister-ScheduledTask($TaskName) { $script:tasks = @($script:tasks | Where-Object { $_ -ne $TaskName }) }
    function Remove-SignIn { }
    function Remove-Kept { }
    # One whose program hasn't let go of its files yet, and then has.
    $script:runs = 0
    function Get-RunningFrom { if ($script:runs) { $script:runs--; [pscustomobject]@{ ProcessName = 'ffmpeg' } } }
    function Stop-Process { process { $script:ended++ } }
    function Test-MadeByAdmins($Item) { $Item.Name -notlike '*of a person' }
    function Test-Path($LiteralPath) { if ($LiteralPath -notlike 'HKLM:*') { Microsoft.PowerShell.Management\\Test-Path -LiteralPath $LiteralPath } }
    function Leave-One([string]$Name) {
      $script:tasks = @($CardsTaskName) + @($script:tasks)
      New-Item -ItemType Directory -Force (Join-Path $ProgramData "$CardsTaskName $Name/its-own") | Out-Null
      Set-Content -LiteralPath (Join-Path $ProgramData "$CardsTaskName $Name/its-own/worker.db") 'x'
    }
    function Show-It($What) { "\${What}: $($script:tasks -join ', '); $((Get-ChildItem -LiteralPath $ProgramData | ForEach-Object { $_.Name } | Sort-Object) -join ', ')" }
    New-Item -ItemType Directory -Force (Join-Path $ProgramData 'Vibe Worker') | Out-Null
    Leave-One 'of a person'; Leave-One '1'
    # Here a new one can't be begun.
    function New-List { }
    function New-Access { Show-It 'a new test begins' | Write-Host; throw 'not here' }
    Test-CardsAs 'its folder' $LocalServiceSid | Out-Null
    Leave-One '2'; Leave-One '3'
    $script:runs = 2
    Remove-Worker 'its folder'; Show-It 'uninstalled'
  `);
  const stays = 'Vibe Worker, Vibe Worker graphics cards of a person';
  assert.deepEqual(said.split('\n'), [`a new test begins: Another; ${stays}`, `uninstalled: Another; ${stays}`]);
});

test('switching to the background tries the cards, an update keeps the account, and a tray app needs none', { skip }, () => {
  const said = inSetup('which-account', `
    ${TASK}
    function Assert-Usable { }
    function Find-Person { 'S-1-5-21-1-1001' }
    function Protect-ProgramFolder { $script:closed = $true }
    function Set-AllFolders($Worker) { "folders for $Worker" }
    function Register-Worker($Dir, $Account) { $script:state = 'Ready'; "task for $Account" }
    function Unregister-ScheduledTask { }
    function Write-Host { }
    function Remove-SignIn { }
    function Find-Account { $script:tried = "tried, folder closed: $closed"; $SystemSid }
    function Try-It($What, $To, $Update) {
      $script:Mode = $To; $script:Update = $Update; $script:closed = $false; $script:tried = 'not tried'
      "- $What"; Set-Mode 'its folder'; $script:tried; "kept: $(Get-Stored 'Account')"
    }
    Try-It 'new' 'background' $false
    Try-It 'an update' 'background' $true
    Try-It 'tray' 'tray' $false
    Try-It 'an update of the tray app' 'tray' $true
    $script:stored.Account = $LocalServiceSid
    Try-It 'an update that has few rights' 'background' $true
  `);
  const [service, system, person] = ['S-1-5-19', 'S-1-5-18', 'S-1-5-21-1-1001'];
  assert.deepEqual(said.split('\n'), [
    '- new', `folders for ${system}`, `task for ${system}`, 'tried, folder closed: True', `kept: ${system}`,
    '- an update', `folders for ${system}`, `task for ${system}`, 'not tried', `kept: ${system}`,
    '- tray', `folders for ${person}`, 'not tried', `kept: ${service}`,
    '- an update of the tray app', `folders for ${person}`, 'not tried', `kept: ${service}`,
    '- an update that has few rights', `folders for ${service}`, `task for ${service}`, 'not tried', `kept: ${service}`,
  ]);
});

test('setup leaves a new word for the worker each time that somebody has chosen there how it runs: not with an update, nor when nothing has come of it', { skip }, () => {
  const said = inSetup('chosen', `
    ${TASK}
    ${functionsOf(setup).get('Write-Chosen') ?? ''}
    $Program = Join-Path $PSScriptRoot 'program of chosen'
    New-Item -ItemType Directory $Program | Out-Null
    function Assert-Usable { }
    function Find-Person { 'S-1-5-21-1-1001' }
    function Protect-ProgramFolder { if ($broken) { throw 'still open' } }
    function Set-AllFolders { }
    function Register-Worker { $script:state = 'Ready' }
    function Unregister-ScheduledTask { }
    function Remove-SignIn { }
    function Get-Word { $file = Join-Path $Program 'chosen.txt'; if (Test-Path -LiteralPath $file) { [IO.File]::ReadAllText($file) } }
    # (Before the worker starts.)
    function Start-ScheduledTask { $script:atStart = Get-Word }
    function Write-Host { }
    function Try-It($What, $To, [bool]$IsUpdate) {
      $script:Mode = $To; $script:Update = $IsUpdate; $script:atStart = ''; $before = Get-Word
      try { Set-Mode $Program } catch { }
      $now = Get-Word
      "\${What}: $(if ($now -ceq $before) { 'the same' } elseif ($now -match '^[0-9a-f]{32}\\z') { 'another' } else { $now })$(if ($atStart -and $atStart -cne $now) { ', too late' })"
    }
    Try-It 'an update of one from before' 'background' $true
    Try-It 'installed' 'background' $false
    Try-It 'an update' 'background' $true
    Try-It 'the same again' 'background' $false
    Try-It 'tray' 'tray' $false
    Try-It 'an update of the tray app' 'tray' $true
    $broken = $true; Try-It 'it fails' 'background' $false
  `);
  assert.deepEqual(said.split('\n'), ['an update of one from before: the same', 'installed: another', 'an update: the same', 'the same again: another', 'tray: another', 'an update of the tray app: the same', 'it fails: the same']);
});

test('a change that fails after the worker was stopped starts it again, if its task was on', { skip }, () => {
  const said = inSetup('fails', `
    ${TASK}
    $Mode = 'background'
    function Assert-Usable { if ($refused) { throw 'refused' } }
    function Find-Person { 'S-1-5-21-1-1001' }
    function Protect-ProgramFolder { if ($broken) { throw "still open ($script:state)" } }
    function Set-AllFolders { }
    function Register-Worker { $script:state = 'Ready'; Write-Host 'made anew' }
    function Try-It($What) { Write-Host "- $What"; try { Set-Mode 'its folder' } catch { Write-Host $_.Exception.Message }; Write-Host "$script:state, left [$(Get-Stored 'Stopped')]" }
    $refused = $false; $broken = $true
    Try-It 'it was on'
    $script:state = 'Disabled'; Try-It 'it was off'
    $script:state = 'Ready'; Stop-Worker 'its folder'; Try-It 'setup had stopped it'
    $refused = $true; Try-It 'nothing was stopped'
    $refused = $broken = $false
    Stop-Worker 'its folder'; Try-It 'it works'
  `);
  assert.deepEqual(said.split('\n'), [
    '- it was on', 'enabled', 'started', 'still open (Disabled)', 'Ready, left []',
    '- it was off', 'still open (Disabled)', 'Disabled, left []',
    '- setup had stopped it', 'enabled', 'started', 'still open (Disabled)', 'Ready, left []',
    '- nothing was stopped', 'refused', 'Ready, left []',
    '- it works', 'made anew', 'started', 'Vibe Worker runs in the background, as S-1-5-19.', 'Ready, left []',
  ]);
});

test('asked to, the script switches on again what it has switched off, and nothing that somebody else has', { skip }, () => {
  // The end of the script, which looks at how it was called, without its look at who calls. It says its exit code instead of ending all of this.
  const end = setup.slice(setup.lastIndexOf('\ntry {\n')).replace(/^  \$me = .*\n.*\n/m, '').replace(/^  exit (\S+)$/gm, '  Write-Host "code $1"; return');
  assert.doesNotMatch(end, /WindowsPrincipal|exit/);
  fs.writeFileSync(path.join(folder, 'end.ps1'), end);
  const said = inSetup('resume', `
    ${TASK}
    function Assert-Usable { }
    function New-ProgramFolder { }
    function Try-It($What) { Write-Host "- $What"; . "$PSScriptRoot/end.ps1"; Write-Host "$script:state, left [$(Get-Stored 'Stopped')]$(if ($script:atWork) { ', at work' })" }
    $AppDir = 'its folder'
    $Stop = $true; Try-It 'stopped'
    $Stop = $false; $Resume = $true; Try-It 'copying broke off'; Try-It 'once more'
    $script:state = 'Disabled'; Try-It 'somebody has switched it off'
    $Stop = $true; Try-It 'both at once'
  `);
  assert.deepEqual(said.split('\n'), [
    '- stopped', 'code 0', 'Disabled, left [1], at work',
    '- copying broke off', 'enabled', 'started', 'code 0', 'Ready, left []',
    '- once more', 'code 0', 'Ready, left []',
    '- somebody has switched it off', 'code 0', 'Disabled, left []',
    '- both at once', 'It needs one of -Check, -Stop, -Resume, -Mode and -Uninstall.', 'code 1', 'Disabled, left []',
  ]);
});

test('what goes on after the PC went off in the middle of a change is for the account that the task runs as', { skip }, () => {
  const said = inSetup('cut-off', `
    ${TASK}
    function Get-ScheduledTask { $true }
    function Set-AllFolders($Worker, $Who) { Write-Host "folders for $Worker and $Who"; if ($broken) { throw 'no' } }
    function Set-UpdaterAccess($Account) { Write-Host "the task that updates for $Account" }
    function Try-It($What, $Stored) { $script:stored = @{ TrayUser = 'S-1-5-21-1-1001'; Account = $LocalServiceSid } + $Stored; $script:state = 'Disabled'; Write-Host "- $What"; Resume-AsBefore }
    Try-It 'in the background' @{ ServiceMode = '1'; Stopped = '1' }
    $broken = $true; Try-It 'with folders that can not be set' @{ ServiceMode = '1'; Stopped = '1' }; $broken = $false
    Try-It 'nothing was stopped' @{ ServiceMode = '1' }
    Try-It 'nobody knows how it ran' @{ Stopped = '1' }
  `);
  const [folders, updater] = ['folders for S-1-5-19 and S-1-5-21-1-1001', 'the task that updates for S-1-5-19'];
  assert.deepEqual(said.split('\n'), [
    '- in the background', folders, updater, 'enabled', 'started',
    '- with folders that can not be set', folders, 'enabled', 'started',
    '- nothing was stopped',
    '- nobody knows how it ran', 'enabled', 'started',
  ]);
});

test('its exit code says whether it was refused or something could not be ended, after which the task is on again', { skip }, () => {
  const said = inSetup('code', `
    ${TASK}
    function Assert-Usable { if ($refused) { throw 'refused' } }
    function New-ProgramFolder { }
    ${functionsOf(setup).get('Get-RunningFrom')}
    function Test-Inside { $true }
    function Get-Process { [pscustomobject]@{ Path = 'its folder/vibe-worker.exe'; ProcessName = 'vibe-worker' } }
    function Stop-Process { }
    function Start-Sleep { }
    function Try-It($What) { Write-Host "- $What"; . "$PSScriptRoot/end.ps1"; Write-Host "$script:state, left [$(Get-Stored 'Stopped')]" }
    $AppDir = 'its folder'; $Stop = $true
    $refused = $true; Try-It 'refused'
    $refused = $false; Try-It 'it goes on running'
  `);
  assert.deepEqual(said.split('\n'), [
    '- refused', 'refused', 'code 1', 'Ready, left []',
    '- it goes on running', 'enabled', 'started', "its folder/vibe-worker.exe can't be ended.", 'code 2', 'Ready, left []',
  ]);
});

test('what it says of a folder that it refuses is about Vibe Worker and for a person; the list of rights is only in the log', { skip }, () => {
  const said = inSetup('sentences', `
    $here = [IO.Path]::GetFullPath($PSScriptRoot)
    $SettingsDir = Join-Path $here 'Vibe Worker'; $PageDir = Join-Path $here 'Vibe Worker Page'
    # (As Windows writes the names of its folders, which the test may know by shorter ones.)
    function Show($Text) { $Text.Replace($here, 'X').Replace('\\', '/') }
    function Write-Log($Message) { Write-Host "(log) $(Show $Message)" }
    function Get-ItemProperty { [pscustomobject]@{ ProfilesDirectory = (Join-Path $here 'people') } }
    function Assert-NoServerAround { }
    function Assert-NoServerInside { }
    function Assert-RealPath { }
    function New-List { }
    function Test-Inside($Dir, $Parent) { [IO.Path]::GetFullPath($Dir).StartsWith((Join-Path $Parent 'x').TrimEnd('x')) }
    function Test-InProgramFiles { $false }
    function Get-FoldersAbove { Get-Item -LiteralPath $here }
    # A drive that takes every list and keeps none.
    function New-ClosedFolder($Dir) { New-Item -ItemType Directory -Path $Dir }
    function New-Access { 'wanted' }
    function Get-Access { if ($scanned) { throw 'The file is in use by another program.' }; 'everybody' }
    function Get-AccessSummary($Access) { "for $Access" }
    function Get-OtherPlaces($Dir, $Folder, $Name) { "Choose another for $Name than one on $(if ($Folder.Parent) { 'a folder' } else { 'the drive' })." }
    foreach ($dir in 'Vibe Worker', 'Vibe Worker Page/in it', 'people', 'people/somebody', 'new') { try { Assert-Usable "$here/$dir" ''; 'taken' } catch { Show $_.Exception.Message } }
    # Something else than the drive is in the way.
    $scanned = $true
    try { Assert-Usable "$here/new" ''; 'taken' } catch { Show $_.Exception.Message }
  `);
  assert.deepEqual(said.split('\n'), [
    "X/Vibe Worker can't be used: Vibe Worker keeps its own files in X/Vibe Worker. Choose another folder.",
    "X/Vibe Worker Page/in it can't be used: Vibe Worker keeps its own files in X/Vibe Worker Page. Choose another folder.",
    "X/people is not a folder of Vibe Worker's own: it is or contains X/people.",
    "X/people/somebody is a person's folder, not one of Vibe Worker's own.",
    "(log) X/new can't be locked: a folder that was made in X to try it is for everybody instead of for wanted.",
    "X/new can't be used: only administrators may change Vibe Worker's program, and on that drive Windows can't keep others from it. Choose another for Vibe Worker than one on the drive.",
    "X/new can't be used: Windows can't make a folder in X that only administrators may change (The file is in use by another program.).",
  ]);
});

test('in Program Files, too, only administrators may change the program, and a folder with something in it has to be its own', { skip }, () => {
  const said = inSetup('programs', `
    $root = "$PSScriptRoot/programs"; $SettingsDir = "$PSScriptRoot/no settings"; $PageDir = "$PSScriptRoot/no page"
    function Assert-OwnFolder { }
    function Assert-NoServerAround { }
    function Assert-NoServerInside { }
    function Test-InProgramFiles { $true }
    function Get-FoldersAbove($Dir) { Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($Dir)) }
    function Get-AccountName($Sid) { $Sid }
    function Get-OtherPlaces { 'Choose another.' }
    # What Windows answers: closed, but for the names that stand in the table, where the group of users has a right more.
    $more = @{}
    function Get-Access($Item) {
      $name = if ($Item.Name -notlike 'vibe-worker-check-*' -and $Item.Name -ne 'file') { $Item.Name } elseif ($Item.PSIsContainer) { 'a new one' } else { 'a new file' }
      $rules = @(@($UsersSid, 0x1200a9, 0), @($AdminsSid, 0x1f01ff, 0), @('S-1-3-0', 0x10000000, 2)) + @(if ($more[$name]) { , (@($UsersSid) + $more[$name]) })
      $rules = foreach ($r in $rules) { [pscustomobject]@{ AccessControlType = 'Allow'; IdentityReference = [pscustomobject]@{ Value = $r[0] }; FileSystemRights = $r[1]; PropagationFlags = $r[2] } }
      return [pscustomobject]@{ Rules = @($rules) } | Add-Member ScriptMethod GetOwner { [pscustomobject]@{ Value = $AdminsSid } } -PassThru | Add-Member ScriptMethod GetAccessRules { $this.Rules } -PassThru
    }
    function Try-It($What, $Dir, [hashtable]$With = @{}) {
      $script:more = $With
      $r = try { Assert-Usable "$root/$Dir" ''; 'taken' } catch { $_.Exception.Message.Replace("$root/$Dir can't be used: ", '').Replace('\\', '/') -replace '\\S*/programs', 'PF' -replace '^(there is something in it already).*', '$1' }
      "\${What}: $r"
    }
    foreach ($dir in 'empty', 'other', 'its', 'its/pages') { New-Item -ItemType Directory -Force "$root/$dir" | Out-Null }
    Set-Content "$root/other/other.exe" 'x'
    Set-Content "$root/its/vibe-worker.exe" 'x'
    Set-Content "$root/its/pages/index.html" 'x'
    Try-It 'an empty one' 'empty'
    Try-It 'its own' 'its'
    Try-It "another program's" 'other'
    Try-It 'one that is not there yet' 'new'
    Try-It 'where others may add something' 'its' @{ its = 0x2, 0 }
    Try-It 'what is made in there later' 'its' @{ its = 0x1301bf, 2; 'a new one' = 0x1301bf, 0 }
    Try-It 'files that are made in there later' 'its' @{ its = 0x1301bf, 2; 'a new file' = 0x1301bf, 0 }
    Try-It 'also in an empty one' 'empty' @{ 'a new file' = 0x1301bf, 0 }
    Try-It 'with a file in it that others may write' 'its' @{ 'index.html' = 0x2, 0 }
    Try-It 'below one that others may change' 'other/new' @{ other = 0x10000, 0 }
    Try-It 'below one where others may add something' 'other/new' @{ other = 0x4, 0 }
    Try-It 'where a new one would be open' 'new' @{ 'a new one' = 0x1301bf, 0 }
    Try-It 'where the files in a new one would be open' 'new' @{ 'a new file' = 0x1301bf, 0 }
    "left there: $((Get-ChildItem $root).Name | Sort-Object); $((Get-ChildItem "$root/its").Name | Sort-Object); $((Get-ChildItem "$root/empty").Name)"
    foreach ($name in 'nothing', 'its', 'vibe-worker.exe') { $script:more = @{ $name = 0x4, 0 }; "$name is open, closed: $(Test-Closed "$root/its" "$root/its/vibe-worker.exe")" }
  `);
  const open = (who: string) => `only administrators may change Vibe Worker's program, and ${who} can also be changed by S-1-5-32-545. Choose another.`;
  assert.deepEqual(said.split('\n'), [
    'an empty one: taken',
    'its own: taken',
    "another program's: there is something in it already",
    'one that is not there yet: taken',
    `where others may add something: ${open('PF/its')}`,
    `what is made in there later: ${open('a new folder in PF/its')}`,
    `files that are made in there later: ${open('a new file in PF/its')}`,
    `also in an empty one: ${open('a new file in PF/empty')}`,
    `with a file in it that others may write: ${open('PF/its/pages/index.html')}`,
    `below one that others may change: ${open('PF/other').replace("change Vibe Worker's program", 'change where Vibe Worker lies')}`,
    'below one where others may add something: taken',
    `where a new one would be open: ${open('a new folder in PF')}`,
    `where the files in a new one would be open: ${open('a new file in a folder in PF')}`,
    'left there: empty its other; pages vibe-worker.exe; ',
    'nothing is open, closed: True', 'its is open, closed: False', 'vibe-worker.exe is open, closed: False',
  ]);
});

test('the places that a refusal names are not on the way that others may change', { skip }, () => {
  const said = inSetup('places', `
    function Join-Path($A, $B) { "$($A.TrimEnd('\\'))\\$B" }
    function Test-Inside($Dir, $Parent) { $Dir.StartsWith("$($Parent.TrimEnd('\\'))\\", [StringComparison]::OrdinalIgnoreCase) }
    function Try-It($Dir, $Open) {
      $drive = $Open.Substring(0, 3)
      Get-OtherPlaces $Dir ([pscustomobject]@{ FullName = $Open; Parent = $(if ($Open -ne $drive) { $drive }); Root = [pscustomobject]@{ FullName = $drive } }) 'Vibe Worker'
    }
    # (Windows has its own answer for where Program Files is; elsewhere there is none.)
    $programs = [Environment]::GetFolderPath('ProgramFiles')
    if ($programs) {
      $c = $programs.Substring(0, 3)
      Try-It "\${c}Games\\Vibe Worker" "\${c}Games"; Try-It "$programs\\X\\Y" "$programs\\X"; Try-It "$programs\\X" $programs; Try-It "$programs\\X" $c; Try-It 'Q:\\X' 'Q:\\'
    } else { 'no Program Files' }
  `);
  const programs = process.env.ProgramFiles;
  const c = programs?.slice(0, 3);
  assert.deepEqual(said.split('\n'), !programs ? ['no Program Files'] : [
    `Choose ${c}Vibe Worker or a folder in ${programs}.`,
    `Choose ${c}Vibe Worker or another folder in ${programs}.`,
    `Choose ${c}Vibe Worker.`,
    'Choose a folder on another drive.',
    `Choose a folder in ${programs}.`,
  ]);
});

test('a change that fails gives the folders back to the account from before, and all are looked at before one is changed', { skip }, () => {
  const said = inSetup('back', `
    ${TASK}
    ${HELD}
    $SettingsDir = "$PSScriptRoot/settings"; $PageDir = "$PSScriptRoot/page"; $KeyDir = "$PageDir/key"; $LogsDir = "$PageDir/logs"
    New-Item -ItemType Directory -Force $SettingsDir, $KeyDir, $LogsDir | Out-Null
    $person = 'S-1-5-21-1-1001'
    function Assert-Usable { }
    function Protect-ProgramFolder { }
    function Get-TaskFolder { 'its folder' }
    function New-List { ($args | ForEach-Object { $_[0] }) -join '+' }
    function Test-FolderAccess { $false }
    function Open-OwnFolder($Dir) {
      $held = New-Held $Dir
      if ($held.Name -eq $script:held) { throw "$($held.Name) is held" }
      return $held | Add-Member -Force ScriptMethod SetList { $script:noted[$this.Name] = $args[0]; if ($args[0] -and $this.Name -eq $script:broken) { $script:broken = ''; throw "$($this.Name) is broken" } } -PassThru
    }
    function Unregister-ScheduledTask { if ($script:keeps) { throw 'the task stays' }; $script:state = 'gone' }
    function Register-Worker { throw 'no new task' }
    function Find-Person { $person }
    function Try-It($What, $To) {
      $script:noted.Clear()
      $script:Mode = $To
      "- $What"
      try { Set-Mode 'its folder' } catch { $_.Exception.Message }
      "$($script:state) $(foreach ($dir in 'settings', 'page', 'key', 'logs') { if ($script:noted.Contains($dir)) { "$dir=$($script:noted[$dir])" } })"
    }
    $script:stored = @{ ServiceMode = 1; TrayUser = $person; Account = $LocalServiceSid }
    $script:held = 'logs'; Try-It 'one of the folders is held' 'tray'
    $script:held = ''; $script:broken = 'key'; Try-It 'a list is not taken' 'tray'
    $script:keeps = $true; Try-It 'the task stays' 'tray'
    $script:stored = @{ ServiceMode = 0; TrayUser = $person; Account = $LocalServiceSid }
    function Get-WorkerTask { }
    Try-It 'no task can be made' 'background'
    "registry: $($script:stored.ServiceMode)"
    $script:stored = @{}; Try-It 'nothing was there before' 'background'
  `);
  const service = 'S-1-5-19', person = 'S-1-5-21-1-1001', users = 'S-1-5-32-545';
  const all = (worker: string) => `settings=${worker} page=${worker}+${users} key=${worker}+${person} logs=${worker}+${person}`;
  assert.deepEqual(said.split('\n'), [
    // (Nothing was changed yet.)
    '- one of the folders is held', 'enabled', 'started', 'logs is held', 'Ready ',
    '- a list is not taken', 'enabled', 'started', 'key is broken', `Ready ${all(service)}`,
    '- the task stays', 'enabled', 'started', 'the task stays', `Ready ${all(service)}`,
    '- no task can be made', 'no new task', `Ready ${all(person)}`, 'registry: 0',
    '- nothing was there before', 'no new task', `Ready ${all(service)}`,
  ]);
});

test('when something cannot be ended, a task that was on goes on, and nothing is made', { skip }, () => {
  const said = inSetup('stays', `
    ${TASK}
    function Assert-Usable { }
    function New-ProgramFolder { Write-Host 'made' }
    function Start-Sleep { }
    function Stop-Process { }
    ${functionsOf(setup).get('Get-RunningFrom')}
    function Test-Inside { $true }
    # Whoever asks a second time gets no path: by then this one has ended, and there is another.
    function Get-Process { if ($stays) { [pscustomobject]@{ ProcessName = 'ffmpeg'; Asked = 0 } | Add-Member ScriptProperty Path { if (($this.Asked++)) { $null } else { 'its folder/ffmpeg.exe' } } -PassThru } }
    function Try-It($What) { Write-Host "- $What"; try { Stop-ForFiles 'its folder' } catch { Write-Host $_.Exception.Message }; Write-Host "$script:state, left [$(Get-Stored 'Stopped')]" }
    $stays = $true; Try-It 'it was on'
    $script:state = 'Disabled'; Try-It 'it was off'
    $script:state = 'Ready'; $stays = $false; Try-It 'all ended'
  `);
  assert.deepEqual(said.split('\n'), [
    '- it was on', 'enabled', 'started', "its folder/ffmpeg.exe can't be ended.", 'Ready, left []',
    '- it was off', "its folder/ffmpeg.exe can't be ended.", 'Disabled, left []',
    '- all ended', 'made', 'Disabled, left [1]',
  ]);
});

test('the icon is asked to quit only when it lies in a folder that is closed', { skip }, () => {
  const said = inSetup('icon', `
    ${TASK}
    function Start-Process { Write-Host 'asked'; [pscustomobject]@{} | Add-Member ScriptMethod WaitForExit { $true } -PassThru }
    function Test-Closed { if ('nobody says' -eq $closed) { throw 'no list' }; $closed }
    $icon = Join-Path $PSScriptRoot 'VibeWorkerTray.exe'
    Set-Content -LiteralPath $icon 'x'
    foreach ($closed in $true, $false, 'nobody says') { Write-Host $closed; Stop-Worker $PSScriptRoot }
  `);
  assert.equal(said, 'True\nasked\nFalse\nnobody says');
});

test('in the background the icon starts whoever signs in, as a tray app only the person has an entry, and uninstalling leaves neither, nor what the icon has kept for anybody', { skip }, () => {
  const said = inSetup('sign-in', `
    ${TASK}
    ${HELD}
    ${functionsOf(setup).get('Set-SignIn') ?? ''}
    $person = 'S-1-5-21-1-1001'
    $run = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    # The registry by key: the entries of other programs in there stay.
    $PageDir = 'its page'
    $keys = @{ "Registry::HKEY_LOCAL_MACHINE\\$run" = @{ Other = 'x' } }
    function Test-Path($LiteralPath) { $keys.ContainsKey($LiteralPath) }
    function Get-Item($LiteralPath, [switch]$Force, $ErrorAction) { if ($keys.ContainsKey($LiteralPath)) { [pscustomobject]@{ Its = $keys[$LiteralPath] } | Add-Member ScriptMethod GetValue { $this.Its[$args[0]] } -PassThru } }
    function New-Item($Path, [switch]$Force) { $keys[$Path] = @{} }
    function New-ItemProperty($LiteralPath, $Name, $PropertyType, $Value, [switch]$Force) { $keys[$LiteralPath][$Name] = "$PropertyType $Value" }
    function Remove-ItemProperty($LiteralPath, $Name) { $keys[$LiteralPath].Remove($Name) }
    function Remove-Item($LiteralPath, [switch]$Force) { $keys.Remove($LiteralPath) }
    $script:signedIn = @($person, 'S-1-5-21-1-1002'); $script:loaded = @()
    function Get-LoadedAccounts { @('S-1-5-19') + @($signedIn) + @($signedIn | ForEach-Object { "\${_}_Classes" }) + @($loaded) }
    # The part of somebody who isn't signed in is in a file, here as HKEY_USERS\<the file>, and its keys are there by another name while it is loaded.
    function Get-RegistryFile($Sid) { if ($Sid -notlike '*-1003') { "file of $Sid" } }
    function Move-Part($From, $To) { foreach ($key in @($keys.Keys | Where-Object { $_.StartsWith("Registry::HKEY_USERS\\$From\\") })) { $its = $keys[$key]; $keys.Remove($key); $keys[$key.Replace("\\$From\\", "\\$To\\")] = $its } }
    function Invoke-Reg($How, $Name, $File) {
      $part = $Name.Substring(4); $sid = $part.Split(' ')[-1]
      if ($How -eq 'load') { $script:loaded += $part; Move-Part $File $part } else { $script:loaded = @($loaded | Where-Object { $_ -ne $part }); Move-Part $part "file of $sid" }
      [pscustomobject]@{ Ok = $true; Said = '' }
    }
    function Assert-Usable { }
    function Find-Person { $person }
    function Protect-ProgramFolder { }
    function Set-AllFolders { }
    function Register-Worker { if ($broken) { throw 'no new task' }; $script:state = 'Ready' }
    function Unregister-ScheduledTask { }
    function Write-Host { }
    function Show-It($What) { "\${What}: $(($keys.Keys | Sort-Object | ForEach-Object { $its = $keys[$_]; "$(($_ -split '\\\\')[0..1] -join '\\') $(($its.Keys | Sort-Object | ForEach-Object { "$_=$($its[$_])" }) -join ', ')" }) -join '; ')" }
    foreach ($Mode in 'background', 'background', 'tray', 'tray', 'background') { Set-Mode 'its folder'; Show-It $Mode }
    # The PC went off while the tray app was changed to the background: the person's entry is gone, and only the one for everybody starts the icon. An update leaves it.
    $Mode = 'tray'; Set-Mode 'its folder'; Set-SignIn 'its folder'; $Update = $true; Set-Mode 'its folder'; Show-It 'an update after a change that was cut off'
    $Update = $false; Set-Mode 'its folder'; Show-It 'tray, by setup'
    $broken = $true; $keys["Registry::HKEY_LOCAL_MACHINE\\$run"].Remove('Vibe Worker')
    $Mode = 'background'; try { Set-Mode 'its folder' } catch { }; Show-It 'a change that fails'
    $broken = $false; Set-Mode 'its folder'
    # As a tray app for one person, and then somebody else has it run in the background.
    $Mode = 'tray'; Set-Mode 'its folder'
    $keys["Registry::HKEY_USERS\\$person\\$run"] = @{ 'Vibe Worker' = 'theirs'; Other = 'y' }
    $Mode = 'background'; $before = $person; $person = 'S-1-5-21-1-1002'; Set-Mode 'its folder'; Show-It 'for another person'
    $person = $before; Set-Mode 'its folder'
    # The tray app of one person becomes another's, and then stays theirs.
    $Mode = 'tray'; Set-Mode 'its folder'
    $keys["Registry::HKEY_USERS\\$person\\$run"] = @{ 'Vibe Worker' = 'theirs'; Other = 'y' }
    $person = 'S-1-5-21-1-1002'; Set-Mode 'its folder'; Show-It 'another person''s tray app'
    $keys["Registry::HKEY_USERS\\$person\\$run"] = @{ 'Vibe Worker' = 'its own' }
    Set-Mode 'its folder'; Show-It 'the same person''s'
    $keys.Remove("Registry::HKEY_USERS\\$person\\$run")
    $Mode = 'background'; $person = $before; Set-Mode 'its folder'
    $keys["Registry::HKEY_USERS\\$person\\$run"] = @{ 'Vibe Worker' = 'theirs'; Other = 'y' }
    foreach ($sid in $person, 'S-1-5-21-1-1002') { $keys["Registry::HKEY_USERS\\$sid\\Software\\Vibe Worker"] = @{ Told = 'removed' } }
    Remove-Worker 'its folder'; Show-It 'uninstalled'
    # Setup says whether there is to be an entry, and it is the person's, whoever runs setup.
    $keys.Remove("Registry::HKEY_USERS\\$person\\$run")
    $Mode = 'tray'; $SignIn = 'on'; Set-Mode 'its folder'; Show-It 'with a start at sign-in'
    $SignIn = 'off'; Set-Mode 'its folder'; Show-It 'without'
    $SignIn = 'on'; Set-Mode 'its folder'; $SignIn = ''; Set-Mode 'its folder'; Show-It 'left as it is'
    # They have signed out.
    $script:signedIn = @('S-1-5-21-1-1002'); Move-Part $person "file of $person"
    $keys["Registry::HKEY_USERS\\file of $person\\Software\\Vibe Worker"] = @{ Told = 'removed' }
    Remove-Worker 'its folder'; Show-It 'uninstalled without them'; "still loaded: $loaded"
    $keys["Registry::HKEY_USERS\\file of $person\\$run"]['Vibe Worker'] = 'theirs'
    $before = $person; $script:stored = @{ TrayUser = $before; ServiceMode = '0' }
    $person = 'S-1-5-21-1-1002'; Set-Mode 'its folder'; Show-It 'another person''s, without them'; "still loaded: $loaded"
    # While the cards are tried it starts for everybody already, and no longer when the change fails then.
    function Find-Account { $script:seen = Show-It 'while the cards are tried'; if ($broken) { throw 'no cards' }; $LocalServiceSid }
    $Mode = 'background'; $broken = $true; try { Set-Mode 'its folder' } catch { }; $seen; Show-It 'it fails then'
    $broken = $false; $script:stored = @{}; Set-Mode 'its folder'; $seen
    $script:stored = @{ TrayUser = 'S-1-5-21-1-1003' }; Remove-Worker 'its folder'; "for an account that is gone: nothing$loaded"
  `);
  const all = 'Registry::HKEY_LOCAL_MACHINE\\Software Other=x';
  const starts = `Vibe Worker=String "${path.join('its folder', 'VibeWorkerTray.exe')}"`;
  const icon = `${all}, ${starts}`;
  const of = (n: number) => `Registry::HKEY_USERS\\S-1-5-21-1-${n}`;
  assert.deepEqual(said.split('\n'), [
    `background: ${icon}`, `background: ${icon}`, `tray: ${all}`, `tray: ${all}`, `background: ${icon}`,
    `an update after a change that was cut off: ${icon}`, `tray, by setup: ${all}`,
    `a change that fails: ${all}`,
    `for another person: ${icon}; Registry::HKEY_USERS\\S-1-5-21-1-1001 Other=y`,
    `another person's tray app: ${all}; Registry::HKEY_USERS\\S-1-5-21-1-1001 Other=y`,
    `the same person's: ${all}; Registry::HKEY_USERS\\S-1-5-21-1-1001 Other=y; Registry::HKEY_USERS\\S-1-5-21-1-1002 Vibe Worker=its own`,
    `uninstalled: ${all}; Registry::HKEY_USERS\\S-1-5-21-1-1001 Other=y`,
    `with a start at sign-in: ${all}; ${of(1001)} ${starts}`,
    `without: ${all}; ${of(1001)} `,
    `left as it is: ${all}; ${of(1001)} ${starts}`,
    `uninstalled without them: ${all}; Registry::HKEY_USERS\\file of S-1-5-21-1-1001 `,
    'still loaded: ',
    `another person's, without them: ${all}; Registry::HKEY_USERS\\file of S-1-5-21-1-1001 `,
    'still loaded: ',
    `while the cards are tried: ${icon}; Registry::HKEY_USERS\\file of S-1-5-21-1-1001 `,
    `it fails then: ${all}; Registry::HKEY_USERS\\file of S-1-5-21-1-1001 `,
    // (Where no Vibe Worker was before nothing starts before all is set up.)
    `while the cards are tried: ${all}; Registry::HKEY_USERS\\file of S-1-5-21-1-1001 `,
    'for an account that is gone: nothing',
  ]);
});

test('the uninstaller, which waits in the program folder for the script, is not ended', { skip }, () => {
  const said = inSetup('uninstaller', `
    function Test-Inside { $true }
    function Get-Process { foreach ($name in 'vibe-worker', 'unins000', 'ffmpeg', 'VibeWorkerTray') { [pscustomobject]@{ ProcessName = $name; Path = "its folder/$name.exe" } } }
    "$((Get-RunningFrom 'its folder').ProcessName)"
  `);
  assert.equal(said, 'vibe-worker ffmpeg VibeWorkerTray');
});

test('the setup program that the updater has fetched into the program folder, and that runs this script, is not ended', { skip }, () => {
  const said = inSetup('from-updates', `
    function Test-Inside([string]$File, [string]$Dir) { $File.StartsWith((Join-Path $Dir 'x').TrimEnd('x')) }
    function Get-Process { foreach ($path in 'vibe-worker.exe', 'updates/vibe-worker-1.0.71-windows-x64-setup.exe', 'updates 2/vibe-worker-1.0.71-windows-x64-setup.exe', 'ffmpeg.exe') {
      [pscustomobject]@{ ProcessName = [IO.Path]::GetFileNameWithoutExtension($path); Path = Join-Path 'its folder' $path } } }
    (Get-RunningFrom 'its folder').Path -replace '\\\\', '/' -join ', '
  `);
  assert.equal(said, 'its folder/vibe-worker.exe, its folder/updates 2/vibe-worker-1.0.71-windows-x64-setup.exe, its folder/ffmpeg.exe');
});

/** What Windows is asked about tasks, a line each. The one that updates is there when `$there` is. */
const UPDATER = `
  $script:there = $false
  function Get-ScheduledTask($TaskName, $TaskPath, $ErrorAction) { if ($script:there -and $TaskName -eq $UpdaterTaskName) { [pscustomobject]@{ TaskName = $TaskName } } }
  function New-ScheduledTaskAction($Execute, $Argument, $WorkingDirectory) { "$($Execute.Split([char]92)[-1]) $Argument" }
  function New-ScheduledTaskTrigger([switch]$AtStartup) { "at startup $AtStartup" }
  function New-ScheduledTaskSettingsSet($ExecutionTimeLimit, $MultipleInstances, [switch]$StartWhenAvailable, [switch]$AllowStartIfOnBatteries, [switch]$DontStopIfGoingOnBatteries) { "$ExecutionTimeLimit $MultipleInstances" }
  function New-ScheduledTaskPrincipal($UserId, $LogonType, $RunLevel) { "$UserId $RunLevel" }
  function Register-ScheduledTask($TaskName, $Action, $Trigger, $Settings, $Principal, $Description, [switch]$Force) { Write-Host "$TaskName, $Principal, $Settings, \${Trigger}: $Action" }
  function Set-TaskAccess($Name, $Access) { Write-Host "\${Name}: $Access" }
`;
test('the task that updates runs with all rights, and only the account of the worker may start it; the others see how it is', { skip }, () => {
  const said = inSetup('updater', `
    ${UPDATER}
    foreach ($account in $LocalServiceSid, $SystemSid, 'S-1-5-21-1-1001') { Register-Updater "it's folder" $account }
    # An update runs in that task, and leaves it as it is. Where there is none it is made.
    $Update = $true
    Write-Host 'an update'; Register-Updater "it's folder" $LocalServiceSid
    $script:there = $true
    Write-Host 'an update of one that has it'; Register-Updater "it's folder" $LocalServiceSid
    $Update = $false
    Write-Host 'by hand'; Register-Updater "it's folder" $LocalServiceSid
  `);
  const script = path.join("it's folder", 'update-vibe-worker.ps1');
  const task = `Vibe Worker updater, S-1-5-18 Highest, 01:00:00 Queue, at startup True: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${script}"`;
  const list = (more = '') => `Vibe Worker updater: D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GR;;;AU)${more}`;
  const service = [task, list('(A;;GRGX;;;S-1-5-19)')];
  assert.deepEqual(said.split('\n').map((line) => line.trim()), [...service, task, list(), task, list('(A;;GRGX;;;S-1-5-21-1-1001)'), 'an update', ...service, 'an update of one that has it', 'by hand', ...service]);
});

test('with each way to run the task that updates is for the account of the worker, before anything goes on; when the change fails it is again for the one from before', { skip }, () => {
  const said = inSetup('updater-modes', `
    ${TASK}
    function Assert-Usable { }
    function Find-Person { 'S-1-5-21-1-1001' }
    function Protect-ProgramFolder { }
    function Set-AllFolders { }
    function Remove-SignIn { }
    function Set-SignIn { Write-Host 'starts at sign-in' }
    function Unregister-ScheduledTask { }
    function Register-Updater($Dir, $Account) { Write-Host "updater for $Account" }
    function Register-Worker($Dir, $Account) { if ($broken) { throw 'no new task' }; $script:state = 'Ready'; Write-Host "worker as $Account" }
    foreach ($Mode in 'background', 'tray') { Set-Mode 'its folder' }
    $broken = $true; $Mode = 'background'
    try { Set-Mode 'its folder' } catch { Write-Host $_.Exception.Message }
    $broken = $false; Set-Mode 'its folder'
    # An update leaves what starts at sign-in as it is.
    $Update = $true; Set-Mode 'its folder'
  `);
  const [service, person] = ['S-1-5-19', 'S-1-5-21-1-1001'];
  const background = [`updater for ${service}`, `worker as ${service}`, 'starts at sign-in', 'started', `Vibe Worker runs in the background, as ${service}.`];
  assert.deepEqual(said.split('\n'), [
    ...background,
    `updater for ${person}`, `Vibe Worker runs while ${person} is signed in.`,
    // (For everybody before the cards are tried, where the person has had an entry of their own.)
    'starts at sign-in', `updater for ${service}`, `updater for ${person}`, 'no new task',
    'starts at sign-in', ...background.filter((line) => line !== 'starts at sign-in'),
    ...background.filter((line) => line !== 'starts at sign-in'),
  ]);
});

test('uninstalling goes on with the next thing when one can not go, beginning with what starts at sign-in, and says at the end what is still there', { skip }, () => {
  const said = inSetup('each-by-itself', `
    ${TASK}
    function Try-It([string]$What, [string[]]$Fails) {
      function Note([string]$Step) { Write-Host $Step; if ($Step -in $Fails) { throw "$Step fails." } }
      $script:state = 'Ready'; $script:stored = @{ TrayUser = 'S-1-5-21-1-1001' }
      try { Remove-Worker 'its folder'; "\${What}: done" } catch { "\${What}: $($_.Exception.Message)" }
    }
    $ProgramData = $PSScriptRoot; $SettingsDir = 'the settings'; $PageDir = 'the page'; $RemoveData = $true
    function Get-LoadedAccounts { 'S-1-5-21-1-1001' }
    function Test-Path { $true }
    function Get-ScheduledTask { $true }
    function Unregister-ScheduledTask($TaskName) { Note "task $TaskName" }
    function Remove-SignIn($Whose) { Note "at sign-in $Whose" }
    function Stop-Worker { Note 'programs' }
    function Remove-Kept($Part) { Note 'kept' }
    function Remove-CardsTests { }
    function Remove-Item { Note 'values' }
    function Remove-OwnFolder($Dir) { Note $Dir; $true }
    Try-It 'all goes' @()
    Try-It 'nothing goes' @('task Vibe Worker updater', 'at sign-in HKEY_LOCAL_MACHINE', 'at sign-in HKEY_USERS\\S-1-5-21-1-1001', 'programs', 'task Vibe Worker', 'kept', 'values', 'the page', 'the settings')
  `).split('\n');
  const steps = ['task Vibe Worker updater', 'at sign-in HKEY_LOCAL_MACHINE', 'at sign-in HKEY_USERS\\S-1-5-21-1-1001', 'kept', 'programs', 'task Vibe Worker', 'kept', 'values', 'the page', 'the settings'];
  assert.deepEqual(said.slice(0, 11), [...steps, 'all goes: done']);
  // (What was kept for that person is asked for again with that of all who are signed in.)
  assert.deepEqual(said.slice(11, -1), steps.filter((_, i) => i !== 3));
  const end = said.at(-1)!;
  assert.match(end, /^nothing goes: Still there: the task that updates it \(task Vibe Worker updater fails\); /);
  assert.match(end, /; its programs \(programs fails\); .*; its settings with the key by which your Vibe server knows this computer, the settings \(the settings fails\)\.$/);
  assert.equal(end.split('; ').length, 9);
});

test('uninstalled, the task that updates goes first', { skip }, () => {
  const said = inSetup('updater-goes', `
    ${TASK}
    ${UPDATER}
    ${HELD}
    $ProgramData = $PSScriptRoot; $PageDir = Join-Path $PSScriptRoot 'no page'
    function Stop-Worker { Write-Host 'the worker is stopped' }
    function Stop-ScheduledTask($TaskName) { Write-Host "stops $TaskName" }
    function Unregister-ScheduledTask($TaskName) { Write-Host "removes $TaskName" }
    function Remove-SignIn { }
    function Remove-Kept { }
    function Remove-CardsTests { }
    function Test-Path { $false }
    $script:there = $true
    Remove-Worker 'its folder'
  `);
  assert.deepEqual(said.split('\n'), ['stops Vibe Worker updater', 'removes Vibe Worker updater', 'the worker is stopped', 'removes Vibe Worker']);
});

test('the icon that was told to go waits for the task that updates, and an answer that it does not get counts as "it may run"', { skip }, () => {
  // What it hands to PowerShell, out of its own code, with the answers of Windows made up.
  const cs = read('windows-worker/VibeWorkerTray.cs');
  const its = cs.slice(cs.indexOf('static string Script(string program)'), cs.indexOf('internal static void LeaveScript()'));
  const script = [...its.slice(its.indexOf('return ')).matchAll(/"((?:[^"\\]|\\.)*)"|\+ (Task) \+/g)].map(([, text, task]) => (task ? 'Vibe Worker updater' : (JSON.parse(`"${text}"`) as string))).join('');
  assert.match(script, /Start-Process/);
  const look = script.replace(/Start-Process[^]*$/, "Write-Host 'the icon is started'\n");
  fs.writeFileSync(path.join(folder, 'script-of-the-icon.ps1'), look);
  const said = inSetup('waits', `
    function Start-Sleep { $global:slept++ }
    # (-2147024894: there is no such task. -2147024891: it isn't for this account.)
    function New-Object($ComObject) {
      if ($global:answers[0] -eq 'no service') { $global:answers = @($global:answers | Select-Object -Skip 1); throw 'The service is not available.' }
      $tasks = [pscustomobject]@{} | Add-Member ScriptMethod Connect { } -PassThru
      $tasks | Add-Member ScriptMethod GetFolder { $this } -PassThru | Add-Member ScriptMethod GetTask {
        $is, $global:answers = $global:answers
        if ($is -is [string]) { throw (Microsoft.PowerShell.Utility\\New-Object Runtime.InteropServices.COMException $is, $(if ($is -eq 'none') { -2147024894 } else { -2147024891 })) }
        [pscustomobject]@{ State = $is }
      } -PassThru
    }
    function Try-It($What, $Answers) { $global:answers = $Answers; $global:slept = 0; Write-Host "- $What"; & "$PSScriptRoot/script-of-the-icon.ps1"; Write-Host "slept $global:slept times" }
    Try-It 'there is no such task' @('none')
    Try-It 'it does not run' @(3, 3)
    Try-It 'it runs' @(4, 4, 4, 3)
    Try-It 'it is not said' @('denied', 'denied', 4, 3)
    Try-It 'no service at first' @('no service', 4, 'none')
  `);
  const back = (times: number) => ['the icon is started', `slept ${times} times`];
  assert.deepEqual(said.split('\n'), [
    '- there is no such task', 'slept 0 times', '- it does not run', 'slept 0 times', '- it runs', ...back(3), '- it is not said', ...back(3), '- no service at first', ...back(2),
  ]);
});

test('the key of the page is a new one when the person at setup is another one, and is written into a folder that is closed', { skip }, () => {
  const said = inSetup('key', `
    $SettingsDir = "$PSScriptRoot/settings"; $PageDir = "$PSScriptRoot/page"; $KeyDir = "$PageDir/key"; $LogsDir = "$PageDir/logs"
    ${HELD}
    function New-List { if ($args) { 'theirs' } }
    function New-ClosedFolder($Dir) { New-Item -ItemType Directory -Force $Dir | Out-Null }
    function Test-MadeByAdmins { $true }
    function Test-FolderAccess { $script:right }
    $script:known = ''
    function Get-Key { [Convert]::ToBase64String([IO.File]::ReadAllBytes("$KeyDir/page.key")) }
    # (What is in the folder of the key when that is closed.)
    $own = (Get-Command Open-OwnFolder).ScriptBlock
    function Open-OwnFolder($Dir, $In) {
      $held = & $own $Dir $In
      if ($held.Name -ne 'key') { return $held }
      return $held | Add-Member -Force ScriptMethod SetList { if (-not $args[0]) { $script:known = if (Test-Path "$KeyDir/page.key") { Get-Key } } } -PassThru
    }
    $was = ''
    foreach ($who in 'one', 'one', 'another', 'another') {
      Set-AllFolders 'worker' $who -NewKey:($who -ne $before)
      $is = Get-Key
      "$([IO.File]::ReadAllBytes("$KeyDir/page.key").Length) $(if ($is -eq $was) { 'the same' } else { 'new' }) $($script:known -ne $is)"
      $before = $who; $was = $is
    }
    [IO.File]::WriteAllBytes("$KeyDir/page.key", [byte[]](1, 2, 3))
    Set-AllFolders 'worker' 'another'
    [IO.File]::ReadAllBytes("$KeyDir/page.key").Length
  `);
  assert.deepEqual(said.split('\n'), ['32 new True', '32 the same False', '32 new True', '32 the same False', '32']);
});

test('an update that changes neither the account nor the person looks into no folder; anything else does', { skip }, () => {
  const said = inSetup('same', `
    ${HELD}
    $SettingsDir = "$PSScriptRoot/same"; $PageDir = "$PSScriptRoot/same page"; $KeyDir = "$PageDir/key"; $LogsDir = "$PageDir/logs"
    New-Item -ItemType Directory -Force $SettingsDir, $KeyDir, $LogsDir | Out-Null
    [IO.File]::WriteAllBytes("$KeyDir/page.key", (New-Object byte[] 32))
    function New-List { "$($args | ForEach-Object { $_[0] })" }
    # What each folder has as its list.
    $its = @{ $SettingsDir = 'worker'; $PageDir = "worker $UsersSid"; $KeyDir = 'worker one'; $LogsDir = 'worker one' }
    function Test-FolderAccess($Dir, $Rules) { $its[$Dir] -eq $Rules }
    function Open-Folder { throw 'opens a folder' }
    function Try-It($What, $Worker, $Who, [switch]$NewKey) { "\${What}: $(try { Set-AllFolders $Worker $Who -NewKey:$NewKey; 'nothing' } catch { $_.Exception.Message })" }
    Try-It 'the same' 'worker' 'one'
    Try-It 'another account' 'system' 'one'
    Try-It 'another person' 'worker' 'another'
    Try-It 'a new key' 'worker' 'one' -NewKey
    $its[$LogsDir] = 'somebody'; Try-It 'a folder with another list' 'worker' 'one'
    $its[$LogsDir] = 'worker one'; [IO.File]::WriteAllBytes("$KeyDir/page.key", (New-Object byte[] 3)); Try-It 'a key that is none' 'worker' 'one'
    Remove-Item -LiteralPath "$KeyDir/page.key"; Try-It 'no key' 'worker' 'one'
  `);
  assert.deepEqual(said.split('\n'), ['the same: nothing', ...['another account', 'another person', 'a new key', 'a folder with another list', 'a key that is none', 'no key'].map((what) => `${what}: opens a folder`)]);
});

test('a folder that somebody else has made, or a link, gets another name, and a closed one is made in its place', { skip }, () => {
  const said = inSetup('aside', `
    ${HELD}
    $around = "$PSScriptRoot/aside"; $today = Get-Date -Format 'yyyy-MM-dd'
    New-Item -ItemType Directory -Force "$around/theirs", "$around/theirs (before $today)", "$around/ours" | Out-Null
    function New-List { }
    $make = (Get-Command New-Held).ScriptBlock
    function New-Held($Path) {
      & $make $Path | Add-Member ScriptMethod Rename { if ($script:open) { throw 'is open' }; [IO.Directory]::Move($this.FullName, "$around/$($args[0])") } -PassThru
    }
    $script:made = @('ours')
    function Test-MadeByAdmins($Item) { $script:made -contains $Item.Name }
    function New-ClosedFolder($Dir, $Rules) { New-Item -ItemType Directory -Force $Dir | Out-Null; if ($script:mine) { $script:made += Split-Path -Leaf $Dir } }
    function Write-Host($Text) { $Text.Replace('\\', '/').Replace($around.Replace('\\', '/'), 'X').Replace($today, 'today') }
    # (In the order of their letters, whatever the language of Windows.)
    function Get-All { $names = [string[]]@(Get-ChildItem -LiteralPath $around | ForEach-Object { $_.Name.Replace($today, 'today') }); [Array]::Sort($names, [StringComparer]::Ordinal); "there: $($names -join ', ')" }
    $held = Open-OwnFolder "$around/ours"; $held.Name; Get-All
    $script:open = $true; try { Open-OwnFolder "$around/theirs" } catch { "$($_.Exception.GetBaseException().Message)" }; Get-All
    $script:open = $false; $script:mine = $true; $out = @(Open-OwnFolder "$around/theirs"); $out[0]; $out[1].Name; Get-All
    Remove-OwnFolder "$around/theirs (before $today)"; Remove-OwnFolder "$around/theirs"; Remove-OwnFolder "$around/theirs"; Get-All
  `);
  assert.deepEqual(said.split('\n'), [
    'ours', 'there: ours, theirs, theirs (before today)',
    'is open', 'there: ours, theirs, theirs (before today)',
    'X/theirs was not made by an administrator. It is now called X/theirs (before today, 2), and Vibe Worker begins with an empty one.', 'theirs', 'there: ours, theirs, theirs (before today), theirs (before today, 2)',
    'False', 'True', 'True', 'there: ours, theirs (before today), theirs (before today, 2)',
  ]);
});

test('the trial of both products on one PC says that nothing is different only when it has found what it compares', { skip }, () => {
  const trial = (file: string) => fs.readFileSync(new URL(`../../scripts/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const beside = trial('worker-beside-server-test.ps1');
  const lib = trial('lib/worker-trial.ps1');
  // (The names as the trial has them. Those of folders are only there on Windows.)
  const names = ['registryKey', 'uninstallKeys', 'uninstallKey', 'signIn', 'updaterTask', 'vibeKey', 'vibeUninstallKey', 'variablesKey', 'ports'].map((name) => {
    const line = `${lib}\n${beside}`.split('\n').find((l) => l.startsWith(`$${name} = `));
    assert.ok(line, name);
    return line;
  });
  const said = inSetup('beside', [...names, functionsOf(lib).get('Expect'), ...functionsOf(beside).values(), `
    # What Windows has, by name: tasks, keys and what starts at sign-in. A task can be closed to who asks.
    function New-Object($ComObject) {
      $tasks = [pscustomobject]@{} | Add-Member ScriptMethod Connect { } -PassThru
      $tasks | Add-Member ScriptMethod GetFolder { $this } -PassThru | Add-Member ScriptMethod GetTask {
        param($Name)
        $is = $global:has[$Name]
        if ($is -ne 'task') { throw (Microsoft.PowerShell.Utility\\New-Object Runtime.InteropServices.COMException "$is", $(if ($is) { -2147024891 } else { -2147024894 })) }
        [pscustomobject]@{ State = 3; Xml = '<Task />' } | Add-Member ScriptMethod GetSecurityDescriptor { 'D:' } -PassThru
      } -PassThru
    }
    function Test-Path($LiteralPath) { $LiteralPath -eq $variablesKey -or $global:has[$LiteralPath] }
    function Get-Item($LiteralPath) { [pscustomobject]@{} | Add-Member ScriptMethod GetValueNames { 'Version' } -PassThru | Add-Member ScriptMethod GetValue { '9.9.9' } -PassThru }
    function Get-ItemProperty { [CmdletBinding()] param($LiteralPath) [pscustomobject]@{ 'Vibe' = $global:has["$LiteralPath Vibe"]; 'Vibe Worker' = $global:has["$LiteralPath Vibe Worker"] } }
    # Not what this is about.
    function Invoke-RestMethod { [pscustomobject]@{ id = 'x'; version = '9.9.9' } }
    foreach ($name in 'Get-Process', 'Get-FolderText', 'Get-RightsText', 'Get-Rules', 'Get-Worker', 'Get-Icon', 'Get-Content', 'Get-Hash', 'Get-Who', 'Get-ServerLines') { Set-Item "function:$name" { } }

    function Try-It([string]$What, [hashtable]$Also = @{}, [string]$Without = '') {
      $global:has = @{}
      foreach ($name in $there.Keys) { if ($name -ne $Without) { $global:has[$name] = $there[$name] } }
      foreach ($name in $Also.Keys) { $global:has[$name] = $Also[$name] }
      $is = try { Beside "$other is updated" { } 6>$null; 'nothing is different' } catch { ($_.Exception.Message -split "\`n")[0] -replace '.*not to be seen', 'not seen' -replace '.*"denied"$', 'denied' }
      "\${What}: $is"
    }
    $run = @{ HKLM = "HKLM:\\$signIn"; HKCU = "HKCU:\\$signIn" }
    foreach ($one in @(
      @('Vibe', 'Vibe Worker', 'service', 'Vibe', 'Vibe updater', $vibeKey, $vibeUninstallKey),
      @('Vibe', 'Vibe Worker', 'tray', "$($run.HKCU) Vibe", 'Vibe updater', $vibeKey, $vibeUninstallKey),
      @('Vibe Worker', 'Vibe', 'background', 'Vibe Worker', "$($run.HKLM) Vibe Worker", $updaterTask, $registryKey, $uninstallKey),
      @('Vibe Worker', 'Vibe', 'tray', "$($run.HKCU) Vibe Worker", $updaterTask, $registryKey, $uninstallKey)
    )) {
      $its, $other, $mode, $parts = $one
      $vibeMode = if ($its -eq 'Vibe') { $mode } else { '' }
      $workerMode = if ($its -ne 'Vibe') { $mode } else { '' }
      $there = @{}
      foreach ($part in $parts) { $there[$part] = if ($part -like 'HK*Run *') { "\`"C:\\Program Files\\$its\\$($its -replace ' ')Tray.exe\`"" } elseif ($part -like 'HK*') { 'key' } else { 'task' } }
      "- $its, $mode"
      Try-It 'all there'
      foreach ($part in $parts) { Try-It "without $($part -replace '^.*\\\\')" @{} $part }
      # What belongs to the other mode, and a task that isn't shown: that doesn't mean that there is none.
      if ($mode -eq 'tray') {
        Try-It 'with a main task' @{ $its = 'task' }
        Try-It 'the main task is not shown' @{ $its = 'denied' }
      } else { Try-It 'with an entry of who is signed in' @{ "$($run.HKCU) $its" = 'x' } }
    }
  `].join('\n\n'));
  const all = (name: string, id: string) => [
    `without ${name} updater: not seen: ${name} updater: state *`,
    `without ${name}: not seen: HKLM:\\SOFTWARE\\${name}`,
    `without ${id}_is1: not seen: HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${id}_is1`,
  ];
  const vibe = all('Vibe', '{6F1C3B52-8E4A-4C1D-9B7E-2A5D0C9E4F17}');
  const worker = all('Vibe Worker', '{97A58AA9-E590-41D4-A59E-E4702BF29EA4}');
  const fine = 'all there: nothing is different';
  const background = 'with an entry of who is signed in: not seen: HKCU sign-in = ';
  const tray = (name: string) => [`with a main task: not seen: ${name}: there is none`, 'the main task is not shown: denied'];
  assert.deepEqual(said.split('\n'), [
    '- Vibe, service', fine, 'without Vibe: not seen: Vibe: state *', ...vibe, background,
    '- Vibe, tray', fine, 'without Run Vibe: not seen: HKCU sign-in = *\\VibeTray.exe*', ...vibe, ...tray('Vibe'),
    '- Vibe Worker, background', fine, 'without Vibe Worker: not seen: Vibe Worker: state *', 'without Run Vibe Worker: not seen: HKLM sign-in = *\\VibeWorkerTray.exe*', ...worker, background,
    '- Vibe Worker, tray', fine, 'without Run Vibe Worker: not seen: HKCU sign-in = *\\VibeWorkerTray.exe*', ...worker, ...tray('Vibe Worker'),
  ]);
});

test('PowerShell can read the scripts, and compares versions with them as the server does', { skip }, () => {
  fs.writeFileSync(path.join(folder, 'shared.ps1'), sharedPs1(read));
  fs.writeFileSync(path.join(folder, 'setup.ps1'), setup);
  fs.writeFileSync(path.join(folder, 'update.ps1'), read('windows-worker/update-vibe-worker.ps1'));
  fs.writeFileSync(path.join(folder, 'try.ps1'), `
    foreach ($file in 'shared.ps1', 'setup.ps1', 'update.ps1') {
      $tokens = $errors = $null
      [void][Management.Automation.Language.Parser]::ParseFile("$PSScriptRoot/$file", [ref]$tokens, [ref]$errors)
      foreach ($e in $errors) { "\${file}: $e" }
    }
    . "$PSScriptRoot/shared.ps1"
    @(Compare-Semver '1.0.70' '1.0.9'; Compare-Semver '1.0.70-beta.2' '1.0.70'; Compare-Semver 'v1.0.70' '1.0.70') -join ' '
  `);
  const said = execFileSync(powershell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(folder, 'try.ps1')], { encoding: 'utf8' });
  assert.equal(said.trim(), '1 -1 0');
});
