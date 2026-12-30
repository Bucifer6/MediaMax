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

test('PowerShell can read the scripts, and compares versions with them as the server does', { skip: !powershell && 'no PowerShell here' }, () => {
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
