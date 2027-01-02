import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { functionsOf } from '../../scripts/lib/shared-ps1.mjs';
import { removeAll } from './film-fake.ts';

/* Setup sets the access to Vibe's folders on Windows with tray-data-access.ps1, the zip with install-service.ps1. Only
   the second one is in the zip, so what both need stands in both, word for word: a repair in one of them has to reach
   the other. The firewall rules are made by the zip's script in one of setup's two modes, and by vibe.iss in the other.
   What the functions and the rules do is tried on Windows, in the Release workflow; what is said about the folders above
   the program also here, with made-up answers of Windows. */

const read = (file: string) => fs.readFileSync(new URL(`../../packaging/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const setup = read('windows-installer/tray-data-access.ps1');
const zip = read('windows/install-service.ps1');
const wizard = read('windows-installer/vibe.iss');

/** What both scripts need. */
const SHARED = [
  'New-Rule', 'Get-Access', 'Get-AccessSummary', 'New-Access', 'Use-Held', 'Open-Folder', 'Open-Target', 'Get-ListText', 'Set-AllAccess', 'Set-DataFolderAccess', 'Add-DataAccess',
  'Get-FullName', 'Test-Inside', 'Test-WholeDrive', 'Test-UnderProgramFiles', 'Assert-OwnFolder', 'Protect-ProgramFolder',
  'Get-AccountName', 'Test-OnDrive', 'Get-FoldersAbove', 'Read-Access', 'Find-Stranger', 'Find-OpenAbove', 'Find-OpenLater', 'Get-OtherPlaces', 'Get-PlaceWarning',
];
/** In both under one name, but each script's own: setup keeps a log, the zip's script speaks to whoever runs it. */
const OWN = ['Write-Log'];

/** What is not the same in both scripts, one line each. */
function differences(one: string, other: string): string[] {
  const a = functionsOf(one);
  const b = functionsOf(other);
  const out: string[] = [];
  for (const name of SHARED) {
    if (!a.has(name) || !b.has(name)) out.push(`${name} is missing`);
    else if (a.get(name) !== b.get(name)) out.push(`${name} differs`);
  }
  for (const name of a.keys()) if (b.has(name) && !SHARED.includes(name) && !OWN.includes(name)) out.push(`${name} is in both but not compared`);
  return out;
}

/** The names of accounts that the shared functions use: "$SystemSid = 'S-1-5-18'; ...". */
const accounts = (script: string) => script.split('\n').filter((l) => /^\$(SystemSid|InstallerSid|Admins) = /.test(l));

test('the functions both setup scripts need are the same in both, word for word', () => {
  assert.deepEqual(differences(setup, zip), []);
});

test('and so are the accounts those functions name', () => {
  assert.equal(accounts(setup).length, 3);
  assert.deepEqual(accounts(setup), accounts(zip));
});

test('a function that was changed, left out or added in one script only is noticed', () => {
  const at = zip.indexOf('function Protect-ProgramFolder');
  const changed = zip.slice(0, at) + zip.slice(at).replace("'ReadAndExecute'", "'Modify'");
  assert.notEqual(changed, zip);
  assert.deepEqual(differences(setup, changed), ['Protect-ProgramFolder differs']);
  assert.deepEqual(differences(setup, zip.replace('function Test-Inside(', 'function Test-Within(')), ['Test-Inside is missing']);
  assert.deepEqual(differences(setup.replace('function Get-ListText(', 'function Get-Text('), zip), ['Get-ListText is missing']);
  assert.deepEqual(differences(`${setup}\nfunction Get-New { 1 }`, `${zip}\nfunction Get-New { 1 }`), ['Get-New is in both but not compared']);
});

/** The firewall rule of this name as a script makes it, without what is only Pascal's or PowerShell's way to write it over several lines. */
function ruleIn(script: string, name: string): string[] {
  const text = script.replace(/' \+\n\s*'|`\n/g, '').replace(/''/g, "'").replace(/' \+ (\w+) \+ '/g, '$$$1');
  const at = [...text.matchAll(/New-NetFirewallRule [^|]*/g)].map((m) => m[0]).filter((rule) => rule.includes(`(${name})`));
  return at.map((rule) => rule.replace(/\s+/g, ' ').trim());
}

for (const [what, script] of [['the setup program', wizard], ["the zip's script", zip]]) {
  test(`${what} opens UDP 8484 for the search, on the same networks as DLNA`, () => {
    const [dlna, search] = [ruleIn(script, 'DLNA discovery'), ruleIn(script, 'worker discovery')];
    assert.equal(dlna.length, 1);
    assert.match(dlna[0], /-Direction Inbound -Action Allow -Protocol UDP -LocalPort 1900 -Program \S+ -Profile \S+$/);
    assert.deepEqual(search, [dlna[0].replace('DLNA discovery', 'worker discovery').replace('1900', '8484')]);
  });
}

test('the command by which the setup program makes the rules holds no double quote, which would end it', () => {
  const command = /RunPS\('Get-NetFirewallRule[^;]*;[^]*?\);\n/.exec(wizard)?.[0] ?? '';
  assert.match(command, /worker discovery/);
  assert.doesNotMatch(command, /"/);
});

/* ------------------------------ a program folder below one that others can change ------------------------------ */

const powershell = ['powershell.exe', 'pwsh'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const skip = !powershell && 'no PowerShell here';
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-setup-scripts-'));
after(() => removeAll(folder));

test('without a data folder nothing in the program folder is left out of the lock, and with one only that', { skip }, () => {
  for (const script of [setup, zip]) {
    const file = path.join(folder, 'left-out.ps1');
    fs.writeFileSync(file, `\uFEFF$ErrorActionPreference = 'Stop'\n${accounts(script).filter((l) => !l.startsWith('$Admins')).join('\n')}\n${[...functionsOf(script).values()].join('\n')}
      function Write-Log { }
      function Assert-OwnFolder { }
      function Test-UnderProgramFiles { $false }
      function Get-FullName($Dir) { "full $Dir" }
      function New-Rule { }
      function Get-Access { }
      function Get-AccessSummary { }
      function Get-ListText { }
      # (What looks through the folder goes over the list of what is left out, so there has to be one: Use-Held.)
      function Open-Target {
        $held = [pscustomobject]@{ FullName = 'the program' }
        $held | Add-Member ScriptMethod LookInside { if ($null -eq $args[0]) { throw 'no list' }; $script:but = "$($args[0].Count): $($args[0])" }
        $held | Add-Member ScriptMethod SetList { }
        $held | Add-Member ScriptMethod SetInside { if ($null -eq $args[2]) { throw 'no list' } }
        $held | Add-Member ScriptMethod Dispose { } -PassThru
      }
      foreach ($data in '', 'data') { "$(Protect-ProgramFolder 'the program' $data), $but" }
    `);
    const run = spawnSync(powershell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' });
    assert.deepEqual([run.stdout.trim().split(/\r?\n/), run.stderr], [['locked, 0: ', 'locked, 1: full data'], '']);
  }
});

test('a data folder is closed to all others only while its own list is not the right one; what is in it is gone through in either case', { skip }, () => {
  for (const script of [setup, zip]) {
    const file = path.join(folder, 'data-folder.ps1');
    fs.writeFileSync(file, `\uFEFF$ErrorActionPreference = 'Stop'\n${accounts(script).filter((l) => !l.startsWith('$Admins')).join('\n')}\n${[...functionsOf(script).values()].join('\n')}
      function Write-Log { }
      function New-Rule($Sid) { $Sid }
      function New-Access($Item, $Rules) { "$Rules" }
      function Get-Access { $script:list }
      function Get-AccessSummary($Acl) { $Acl }
      function Get-ListText($Rules) { "$Rules" }
      # (Each list that the folder itself gets, and what is set on all in it.)
      function Open-Target {
        $held = [pscustomobject]@{ FullName = 'the data' }
        $held | Add-Member ScriptMethod SetList { $script:list = $args[0]; $script:did += "folder: $($args[0])" }
        $held | Add-Member ScriptMethod SetInside { $script:did += "inside: $($args[0])" }
        $held | Add-Member ScriptMethod Dispose { } -PassThru
      }
      foreach ($has in "$SystemSid $AdminsSid service", 'anything') {
        foreach ($always in $false, $true) {
          $script:list = $has; $script:did = @()
          Set-DataFolderAccess 'the data' @($SystemSid, $AdminsSid, 'service') -Always:$always
          ($did -join ', ').Replace("$SystemSid $AdminsSid", 'admins')
        }
      }
      '.'
    `);
    const run = spawnSync(powershell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' });
    const anew = 'folder: admins, inside: admins, inside: admins service, folder: admins service';
    assert.deepEqual([run.stdout.split(/\r?\n/).slice(0, 4), run.stderr], [['', 'folder: admins service, inside: admins service', anew, anew], '']);
  }
});

/** Folders with the lists that Windows gives for them: whose it is, and by account the rights,
    with "below" for what only counts for things made in there later, and "files" for what only counts for files made in there. */
const FOLDERS: Record<string, { owner?: string; rules?: [string, number, string?][]; link?: true }> = {
  // As Windows makes them: C: in Windows 10 and 11, another drive, Program Files.
  'C:\\': { owner: 'installer', rules: [['S-1-5-11', 0x4], ['S-1-5-11', 0x1301bf, 'below'], ['system', 0x1f01ff], ['admins', 0x1f01ff], ['users', 0x1200a9]] },
  'D:\\': { owner: 'system', rules: [['admins', 0x1f01ff], ['system', 0x1f01ff], ['S-1-5-11', 0x1301bf], ['S-1-5-11', -0x1fff0000, 'below'], ['users', 0x1200a9]] },
  'C:\\Program Files': { owner: 'installer', rules: [['installer', 0x1f01ff], ['system', 0x1301bf], ['admins', 0x1301bf], ['users', 0x1200a9], ['S-1-3-0', 0x10000000, 'below']] },
  // Others may change nothing in a new folder on it: what they may counts for the drive, for files, or lets them add something.
  'F:\\': { owner: 'system', rules: [['admins', 0x1f01ff], ['S-1-5-11', 0x1301bf], ['S-1-5-11', 0x1301bf, 'files'], ['users', 0x1200af, 'below'], ['S-1-3-0', 0x10000000, 'below']] },
  // Others may change what is made in there later, and not the folder.
  'D:\\Later': { owner: 'admins', rules: [['admins', 0x1f01ff], ['S-1-5-11', 0x1301bf, 'below']] },
  // Others may change it.
  'D:\\Spiele für alle': { owner: 'admins', rules: [['admins', 0x1f01ff], ['S-1-5-11', 0x1301bf]] },
  'D:\\Games': { owner: 'admins', rules: [['admins', 0x1f01ff], ['S-1-5-11', 0x1301bf]] },
  'D:\\Spiele für alle\\More': { owner: 'S-1-5-21-1-1001', rules: [['admins', 0x1f01ff]] },
  'E:\\': { owner: 'S-1-5-21-1-1001', rules: [['admins', 0x1f01ff]] },
  // Nobody can say.
  'D:\\Shut': {},
  'D:\\Link': { owner: 'admins', rules: [['admins', 0x1f01ff]], link: true },
};

/** PowerShell in which the folders are those above, and what is asked of Windows otherwise is made up. */
const WINDOWS = `
  $ids = @{ system = $SystemSid; admins = $AdminsSid; users = $UsersSid; installer = $InstallerSid }
  function Get-Id($Name) { if ($ids.ContainsKey($Name)) { $ids[$Name] } else { $Name } }
  $folders = ConvertFrom-Json ([IO.File]::ReadAllText("$PSScriptRoot/folders.json"))
  function Get-FoldersAbove($Dir) {
    $names = @($folders.PSObject.Properties.Name | Where-Object { $Dir -ne $_ -and $Dir.StartsWith("$($_.TrimEnd('\\'))\\") } | Sort-Object Length)
    foreach ($name in $names) {
      $drive = $name.Substring(0, 3)
      [pscustomobject]@{ FullName = $name; Parent = $(if ($name -ne $drive) { $drive }); Root = [pscustomobject]@{ FullName = $drive }
        Attributes = $(if ($folders.$name.link) { [IO.FileAttributes]'Directory, ReparsePoint' } else { [IO.FileAttributes]::Directory }) }
    }
  }
  function Get-Access($Item) {
    $list = $folders.($Item.FullName)
    if (-not $list.owner) { throw 'Attempted to perform an unauthorized operation.' }
    $rules = foreach ($r in $list.rules) {
      [pscustomobject]@{ AccessControlType = 'Allow'; IdentityReference = [pscustomobject]@{ Value = (Get-Id $r[0]) }; FileSystemRights = $r[1]; PropagationFlags = $(if ($r[2]) { 2 } else { 0 })
        InheritanceFlags = $(switch ($r[2]) { 'below' { 3 } 'files' { 2 } default { 0 } }) }
    }
    $acl = [pscustomobject]@{ Rules = @($rules); Owner = [pscustomobject]@{ Value = (Get-Id $list.owner) } }
    return $acl | Add-Member ScriptMethod GetOwner { $this.Owner } -PassThru | Add-Member ScriptMethod GetAccessRules { $this.Rules } -PassThru
  }
  function Get-FullName($Dir) { $Dir.TrimEnd('\\') }
  function Test-OnDrive($Dir) { $Dir -match '^[a-z]:' }
  function Get-AccountName($Sid) { "account $Sid" }
  function Join-Path($A, $B) { "$($A.TrimEnd('\\'))\\$B" }
`;

/** A script with these answers instead of Windows' own, from `from` on. */
function pretend(script: string, from: string, name: string, args: string[]) {
  const at = script.indexOf(from);
  assert.ok(at > 0, `${from} is there`);
  const file = path.join(folder, `${name}.ps1`);
  fs.writeFileSync(path.join(folder, 'folders.json'), JSON.stringify(FOLDERS));
  // (The mark at the beginning: without it Windows PowerShell takes the file for one in the old code page.)
  fs.writeFileSync(file, `\uFEFF${script.slice(0, at).replace(/^\$Admins = .*$/m, '')}\n${WINDOWS}\n${script.slice(at)}`);
  const run = spawnSync(powershell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8' });
  assert.equal(run.stderr, '');
  return run;
}

/** Whether others can change a folder on the way to the program, as setup asks its script: what is in setup's log, and what the script answers. */
function look(dir: string) {
  const result = path.join(folder, 'answer.txt');
  const text = (file: string) => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const run = pretend(setup, "\ntry {\n  if (Test-Path -LiteralPath $LogFile)", 'look', ['-LookAbove', '-AppDir', dir, '-ResultFile', result]);
  return { code: run.status, log: text(`${result}.log`), answer: text(result) };
}

const programs = process.env.ProgramFiles ?? '';

test("nothing is said in Program Files, straight on a drive and on a drive as Windows makes it, nor about what only counts for things made in a folder later", { skip }, () => {
  for (const dir of ['C:\\Program Files\\Vibe', 'C:\\Vibe', 'D:\\Vibe', 'D:\\Later\\Vibe']) {
    assert.deepEqual(look(dir), { code: 0, log: [`The folders above ${dir}: only administrators and Windows can change them.`], answer: [''] });
  }
});

test('a folder above the program that others can change is named, the first one from the drive on, with a place that works', { skip }, () => {
  const [others, person] = ['account S-1-5-11', 'account S-1-5-21-1-1001'];
  for (const [dir, open, who, places] of [
    ['D:\\Spiele für alle\\Vibe', 'D:\\Spiele für alle', others, `Choose D:\\Vibe or a folder in ${programs}.`],
    ['D:\\Spiele für alle\\More\\Vibe', 'D:\\Spiele für alle', others, `Choose D:\\Vibe or a folder in ${programs}.`],
    // The whole drive: there is no good place on it.
    ['E:\\Vibe', 'E:\\', person, `Choose a folder in ${programs}.`],
  ]) assert.deepEqual(look(dir), { code: 0, log: [`The folders above ${dir}: ${open} can also be changed by ${who}. ${places}`], answer: [open, places] });
});

test('a folder above the program that is not there yet is named too, when others could change it as soon as setup has made it', { skip }, () => {
  const others = 'account S-1-5-11';
  for (const [dir, open] of [
    ['D:\\Music\\Vibe', 'D:\\Music'],
    ['C:\\Music\\Vibe\\', 'C:\\Music'],
    // The first one that setup has to make.
    ['D:\\Music\\More\\Vibe', 'D:\\Music'],
    ['D:\\Later\\New\\Vibe', 'D:\\Later\\New'],
  ]) {
    const places = `Choose ${open.slice(0, 3)}Vibe or a folder in ${programs}.`;
    assert.deepEqual(look(dir), { code: 0, log: [`The folders above ${dir}: ${open} isn't there yet, and a new folder there can also be changed by ${others}. ${places}`], answer: [open, places] });
  }
  // Nothing where a new folder is the administrators' own: what counts for whoever makes it counts for them.
  for (const dir of ['C:\\Program Files\\Tools\\Vibe', 'F:\\Tools\\Vibe', 'F:\\Tools\\More\\Vibe']) {
    assert.deepEqual(look(dir), { code: 0, log: [`The folders above ${dir}: only administrators and Windows can change them.`], answer: [''] });
  }
});

test('a look that fails is a line in the log, and stops nothing', { skip }, () => {
  for (const [dir, why] of [
    ['D:\\Shut\\Vibe', "D:\\Shut can't be used: Windows doesn't say who may change it (Attempted to perform an unauthorized operation.)."],
    ['D:\\Link\\Vibe', 'D:\\Link is a link to another place'],
    ['\\\\nas\\programs\\Vibe', 'that is no drive of this PC'],
  ]) assert.deepEqual(look(dir), { code: 0, log: [`The folders above ${dir}: who can change them isn't known: ${why}`], answer: [''] });
});

test("the zip's script says it as well, beside what it says of the folder itself, and goes on", { skip }, () => {
  const from = 'try { Protect-ProgramFolder $target $DataDir';
  const said = (target: string, locked: boolean) => {
    const block = zip.slice(zip.indexOf(from), zip.indexOf('\n# The service loads plugins'));
    const script = `param($target)\n$ErrorActionPreference = 'Stop'\n${accounts(zip).join('\n')}\n${[...functionsOf(zip).values()].join('\n')}\n${block}\n'and goes on'\n`;
    const own = `function Protect-ProgramFolder { ${locked ? "'locked'" : "throw 'no lock there'"} }\n`;
    const run = pretend(script.replace(from, () => own + from), own, 'zip', [target]);
    assert.equal(run.status, 0);
    return run.stdout.trim().split(/\r?\n/);
  };
  const warned = [
    "D:\\Games, which Vibe's program folder is in, can also be changed by account S-1-5-11, without an administrator's permission.",
    `Vibe is set up there all the same. It is safer in a place that only administrators can change (-InstallDir). Choose D:\\Vibe or a folder in ${programs}.`,
  ];
  assert.deepEqual(said('D:\\Games\\Vibe', true), [...warned, 'and goes on']);
  assert.deepEqual(said('D:\\Vibe', true), ['and goes on']);
  assert.deepEqual(said('\\\\nas\\programs\\Vibe', true), ['and goes on']);
  const both = said('D:\\Games\\Vibe', false);
  assert.match(both[0], /no lock there$/);
  assert.deepEqual(both.slice(2), [...warned, 'and goes on']);
});

/** A function or procedure of the setup program, from its name to the "end;" at the start of a line. */
const pascal = (name: string) => new RegExp(`^(?:function|procedure) ${name}\\b[^]*?^end;$`, 'm').exec(wizard)?.[0] ?? '';

test('setup asks on the page for the folder, with No picked, or says it at the end instead of what it says of a folder that is not locked, and nothing when nobody is there', () => {
  const page = pascal('NextButtonClick');
  assert.match(page, /if \(CurPageID = wpSelectDir\) and not WizardSilent and not OpenPlaceTaken then\n\s*if OpenPlaceAbove\(WizardDirValue, /);
  assert.match(page, /MsgBox\([^;]*all the same\?', mbError, MB_YESNO or MB_DEFBUTTON2\) = IDYES;\n\s*OpenPlaceTaken := Result;/);
  // Said in other words of a folder that isn't there yet.
  assert.match(page, /if DirExists\(OpenFolder\) then\n\s*Said := ' can be changed without[^;]*\n\s*else\n\s*Said := ' isn''t there yet, [^;]*;/);
  const end = pascal('CurStepChanged');
  const [locked, open] = end.split(/^ {4}else$/m).slice(-2);
  assert.match(locked, /if FolderLocked then[^]*if Open and not WizardSilent then TellOpenPlace\(/);
  assert.match(open, /TellFolderNotLocked;/);
  assert.doesNotMatch(open, /TellOpenPlace/);
  // Looked at in every run, for the log, unless the answer was given on the page.
  assert.match(end, /^ {4}Open := not OpenPlaceTaken and OpenPlaceAbove\(ExpandConstant\('\{app\}'\), /m);
});

test('a look at the folders above that fails never stops setup', () => {
  const look = pascal('OpenPlaceAbove');
  const [tried, failed] = look.split(/^ {2}except$/m);
  assert.match(tried, /\n {2}try\n[^]*ExtractTemporaryFile\([^]*if TrayAccessScript\([^;]* = '!' then exit;/);
  assert.match(failed, /^\n\s*Log\([^;]*GetExceptionMessage\);\n {2}end;\nend;$/);
  assert.ok(look.indexOf('Result := False;') < look.indexOf('  try\n'));
});

test("setup's log never has what an earlier look said once more: its lines go before the script starts, as its answer does", () => {
  const before = pascal('TrayAccessScript').split('RunHidden(')[0];
  assert.match(before, /^ {2}DeleteFile\(ResultFile\);$/m);
  assert.match(before, /^ {2}DeleteFile\(ResultFile \+ '\.log'\);$/m);
});

test('the script that setup asks on that page is its first file, for what is unpacked alone takes all before it along', () => {
  const first = /^Source: .*$/m.exec(wizard.slice(wizard.indexOf('[Files]')))?.[0];
  assert.equal(first, 'Source: "tray-data-access.ps1"; Flags: dontcopy');
});
