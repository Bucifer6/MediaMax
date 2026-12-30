import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { functionsOf, sharedPs1 } from '../../scripts/lib/shared-ps1.mjs';
import { removeAll } from './film-fake.ts';

/* Vibe Worker's setup on Windows takes the functions for folders and versions out of the server's scripts, so that a repair there reaches both. It is a program of
   its own all the same, and must never touch a server on the same PC. What its script does is tried on Windows: scripts/worker-setup-test.ps1. */

const packaging = new URL('../../packaging/', import.meta.url);
const read = (file: string) => fs.readFileSync(new URL(file, packaging), 'utf8').replace(/\r\n/g, '\n');
const own = fs.readdirSync(new URL('windows-worker/', packaging)).map((name) => `windows-worker/${name}`);
const setup = read('windows-worker/vibe-worker-setup.ps1');

/** The functions of the server's scripts that the worker's need, by the script they come from. */
const WANTED = {
  'windows-installer/tray-data-access.ps1': [
    'Test-PersonSid', 'Get-AccountName', 'Get-OwnerSid', 'Get-SessionUserSid', 'New-Rule', 'Get-Access', 'Set-Access', 'Get-AccessSummary', 'New-Access', 'Set-ItemAccess',
    'Set-ExactAccess', 'Get-FullName', 'Test-Inside', 'Test-WholeDrive', 'Test-UnderProgramFiles', 'Assert-OwnFolder', 'Get-FolderItems', 'Get-Rights', 'Protect-ProgramFolder',
  ],
  'windows/install-service.ps1': ['Remove-Folder'],
  'windows/update-vibe.ps1': ['Split-Semver', 'Compare-Semver'],
};

test("the worker's scripts get the functions for folders and versions as the server's have them", () => {
  const shared = sharedPs1(read);
  const its = functionsOf(shared);
  assert.deepEqual([...its.keys()], Object.values(WANTED).flat());
  for (const [file, names] of Object.entries(WANTED)) for (const name of names) assert.equal(its.get(name), functionsOf(read(file)).get(name), name);
  // The accounts that those functions name come before them.
  for (const account of ['SystemSid', 'AdminsSid', 'UsersSid', 'Admins']) {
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
  // (Without comments: they may speak of the server.)
  const code = (text: string) => text.replace(/<#[^]*?#>/g, '').replace(/^\s*(#|;|\/\/).*$/gm, '');
  const its = [...own.map((file) => [file, read(file)]), ['shared.ps1', sharedPs1(read)]];
  for (const [what, name, server] of names) {
    assert.match(code(read(server)), name, `the server's ${what} is found in ${server}`);
    for (const [file, text] of its) assert.doesNotMatch(code(text), name, `the server's ${what} in ${file}`);
  }
});

test('names of tasks stand in quotes', () => {
  assert.match(setup, /\$TaskName = 'Vibe Worker'\n/);
  const given = [...setup.matchAll(/-TaskName\s+(\S+)/g)].map((m) => m[1]);
  assert.ok(given.length > 3, 'tasks are named');
  assert.deepEqual(given.filter((name) => name !== '$TaskName'), []);
  for (const file of own) assert.doesNotMatch(read(file), /\/TN\s+(?!["'$])/i, file);
});

/* ------------------------------ in PowerShell, where there is one ------------------------------ */

const powershell = ['powershell.exe', 'pwsh'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-setup-'));
after(() => removeAll(folder));
const skip = !powershell && 'no PowerShell here';

/** Runs code beside the functions of the setup script and those it shares with the server's, and gives what it said. What Windows would answer the code says itself. */
function inSetup(name: string, code: string) {
  const file = path.join(folder, `${name}.ps1`);
  const values = setup.slice(setup.indexOf("$ErrorActionPreference = "), setup.indexOf('$ProgramData = '));
  fs.writeFileSync(file, [sharedPs1(read), values, 'function Write-Log([string]$Message) { }', ...functionsOf(setup).values(), code].join('\n\n'));
  return execFileSync(powershell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', stdio: 'pipe' }).replace(/\r\n/g, '\n').trim();
}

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
  function Disable-ScheduledTask { $script:state = 'Disabled' }
  function Enable-ScheduledTask { $script:state = 'Ready'; Write-Host 'enabled' }
  function Start-ScheduledTask { if ($script:state -eq 'Disabled') { throw 'is disabled' }; Write-Host 'started' }
  function Stop-ScheduledTask { }
  function Get-AccountName($Sid) { $Sid }
`;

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

test('the key of the page is a new one when the person at setup is another one, and is written into a folder that is closed', { skip }, () => {
  const said = inSetup('key', `
    $SettingsDir = "$PSScriptRoot/settings"; $PageDir = "$PSScriptRoot/page"; $KeyDir = "$PageDir/key"; $LogsDir = "$PageDir/logs"
    function New-List { }
    function New-OwnFolder($Dir) { New-Item -ItemType Directory -Force $Dir | Out-Null }
    $script:known = ''
    function Get-Key { [Convert]::ToBase64String([IO.File]::ReadAllBytes("$KeyDir/page.key")) }
    # (What is in the folder of the key when that gets its list.)
    function Set-FolderAccess($Dir) { if ($Dir -eq $KeyDir) { $script:known = if (Test-Path "$KeyDir/page.key") { Get-Key } } }
    function Set-ItemAccess { }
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

test('PowerShell can read the scripts, and compares versions with them as the server does', { skip }, () => {
  fs.writeFileSync(path.join(folder, 'shared.ps1'), sharedPs1(read));
  fs.writeFileSync(path.join(folder, 'setup.ps1'), setup);
  fs.writeFileSync(path.join(folder, 'try.ps1'), `
    foreach ($file in 'shared.ps1', 'setup.ps1') {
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
