import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

/* Setup sets the access to Vibe's folders on Windows with tray-data-access.ps1, the zip with install-service.ps1. Only
   the second one is in the zip, so what both need stands in both, word for word: a repair in one of them has to reach
   the other. The firewall rules are made by the zip's script in one of setup's two modes, and by vibe.iss in the other.
   What the functions and the rules do is tried on Windows, in the Release workflow. */

const read = (file: string) => fs.readFileSync(new URL(`../../packaging/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const setup = read('windows-installer/tray-data-access.ps1');
const zip = read('windows/install-service.ps1');
const wizard = read('windows-installer/vibe.iss');

/** What both scripts need. */
const SHARED = [
  'New-Rule', 'Get-Access', 'Set-Access', 'Get-AccessSummary', 'New-Access', 'Set-ItemAccess', 'Set-ExactAccess',
  'Get-FullName', 'Test-Inside', 'Test-WholeDrive', 'Test-UnderProgramFiles', 'Assert-OwnFolder', 'Get-FolderItems', 'Get-Rights', 'Protect-ProgramFolder',
];
/** In both under one name, but each script's own: setup keeps a log, the zip's script speaks to whoever runs it. */
const OWN = ['Write-Log'];

/** The functions of a script by name: from "function" at the start of a line to the brace that closes it there. */
function functionsOf(script: string): Map<string, string> {
  const found = new Map<string, string>();
  const lines = script.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const name = /^function ([\w-]+)/.exec(lines[i])?.[1];
    if (!name) continue;
    assert.ok(!found.has(name), `${name} is there twice`);
    const oneLine = lines[i].endsWith('}');
    const end = oneLine ? i : lines.indexOf('}', i);
    assert.ok(end >= i, `${name} has no end`);
    found.set(name, lines.slice(i, end + 1).join('\n'));
    i = end;
  }
  return found;
}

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
const accounts = (script: string) => script.split('\n').filter((l) => /^\$(SystemSid|Admins) = /.test(l));

test('the functions both setup scripts need are the same in both, word for word', () => {
  assert.deepEqual(differences(setup, zip), []);
});

test('and so are the accounts those functions name', () => {
  assert.equal(accounts(setup).length, 2);
  assert.deepEqual(accounts(setup), accounts(zip));
});

test('a function that was changed, left out or added in one script only is noticed', () => {
  const at = zip.indexOf('function Protect-ProgramFolder');
  const changed = zip.slice(0, at) + zip.slice(at).replace("'ReadAndExecute'", "'Modify'");
  assert.notEqual(changed, zip);
  assert.deepEqual(differences(setup, changed), ['Protect-ProgramFolder differs']);
  assert.deepEqual(differences(setup, zip.replace('function Test-Inside(', 'function Test-Within(')), ['Test-Inside is missing']);
  assert.deepEqual(differences(setup.replace('function Get-Rights(', 'function Get-Right('), zip), ['Get-Rights is missing']);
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
