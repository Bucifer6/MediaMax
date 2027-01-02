import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { functionsOf } from '../../scripts/lib/shared-ps1.mjs';
import { removeAll } from './film-fake.ts';

/* The script that Windows runs with all rights to bring the server to a newer version (packaging/windows/update-vibe.ps1), with the answers of GitHub and of the
   setup program made up. What it is asked for it finds in the data folder, which belongs to the account of the server. */

const powershell = ['powershell.exe', 'pwsh'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const skip = !powershell && 'no PowerShell here';
const script = fs.readFileSync(new URL('../../packaging/windows/update-vibe.ps1', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-updater-'));
after(() => removeAll(root));

const SETUP = 'the new setup';
const sum = createHash('sha256').update(SETUP).digest('hex');
const id = () => randomUUID().replaceAll('-', '');
let pcs = 0;
/** A PC with Vibe 1.0.60, where the releases 1.0.61 and 1.0.62 can be had. `more`: what is different there. */
function pc(more = '') {
  const app = path.join(root, `it's $app ${++pcs}`);
  const [updates, data] = [path.join(app, 'updates'), path.join(app, 'data')];
  const request = path.join(data, 'update-request.json');
  fs.mkdirSync(updates, { recursive: true });
  fs.mkdirSync(data);
  const values = script.slice(script.indexOf("$ErrorActionPreference = "), script.indexOf('\nif ($Unregister)'));
  fs.writeFileSync(path.join(app, 'try.ps1'), [values, ...functionsOf(script).values(), `
    $script:installed = if (Test-Path -LiteralPath "$PSScriptRoot/installed") { [IO.File]::ReadAllText("$PSScriptRoot/installed") } else { '1.0.60' }
    function Get-Installed { $script:installed }
    function Get-DataDir { "$PSScriptRoot/data" }
    function Invoke-RestMethod($Uri) {
      Write-Host "asks $(([string]$Uri).Split('/')[-1])"
      $tag = ([string]$Uri).Split('/')[-1]; if ($tag -eq 'latest') { $tag = 'v1.0.62' }
      if ($tag -cnotin 'v1.0.61', 'v1.0.62') { throw 'Not Found' }
      $assets = foreach ($name in "vibe-$($tag.Substring(1))-windows-x64-setup.exe", 'SHA256SUMS.txt') { [pscustomobject]@{ name = $name; browser_download_url = "https://github.com/Bucifer6/MediaMax/releases/download/$tag/$name" } }
      [pscustomobject]@{ tag_name = $tag; draft = $false; assets = @($assets) }
    }
    function Invoke-WebRequest($Uri, $OutFile) {
      if ($OutFile) { return [IO.File]::WriteAllText($OutFile, '${SETUP}') }
      [pscustomobject]@{ Content = "${sum}  vibe-1.0.61-windows-x64-setup.exe\`n${sum}  vibe-1.0.62-windows-x64-setup.exe\`n" }
    }
    function Start-Setup($File) {
      $version = ([IO.Path]::GetFileName($File)).Split('-')[1]
      Write-Host "installs $version"
      $script:installed = $version; [IO.File]::WriteAllText("$PSScriptRoot/installed", $version); 0
    }
    ${more}
    Invoke-Updates
  `].join('\n\n'));
  const ask = (its: unknown) => fs.writeFileSync(request, typeof its === 'string' ? its : JSON.stringify(its));
  return {
    app, data, request, ask,
    /** Runs it, as the task does, and gives what it did. */
    run: () => execFileSync(powershell!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(app, 'try.ps1')], { encoding: 'utf8' }).trim().split(/\r?\n/).join(', '),
    result: () => {
      const { ok, version, message } = JSON.parse(fs.readFileSync(path.join(updates, 'result.json'), 'utf8').replace(/^\uFEFF/, '')) as { ok: boolean; version: string; message: string };
      return `${ok} ${version}: ${message}`;
    },
  };
}

test('the version that the server asks for is installed, once, and its request is left to the server', { skip }, () => {
  const it = pc();
  const asked = JSON.stringify({ version: '1.0.61', id: id() });
  it.ask(asked);
  assert.equal(it.run(), 'asks v1.0.61, installs 1.0.61');
  assert.equal(it.result(), 'true 1.0.61: Installed Vibe 1.0.61.');
  assert.equal(fs.readFileSync(it.request, 'utf8'), asked);
  // Without a new request the newest release is meant.
  assert.equal(it.run(), 'asks latest, installs 1.0.62');
  assert.equal(it.run(), 'asks latest');
  assert.equal(it.result(), 'true 1.0.62: Vibe 1.0.62 is already up to date (newest asked for: 1.0.62).');
});

test('a server of an older version gives no id: then the time of its request says whether it is a new one', { skip }, () => {
  const it = pc("function Start-Setup { Write-Host 'runs'; 5 }");
  const wanted = (at: number) => {
    it.ask({ version: '1.0.61' });
    fs.utimesSync(it.request, at, at);
  };
  wanted(1_700_000_000);
  assert.equal(it.run(), 'asks v1.0.61, runs');
  assert.match(it.result(), /^false 1\.0\.61: The setup program for 1\.0\.61 stopped with exit code 5/);
  assert.equal(it.run(), 'asks latest, runs', 'the same one counts no more');
  wanted(1_700_000_005);
  assert.equal(it.run(), 'asks v1.0.61, runs', 'asked for once more');
});

test('a request that is written while another one is worked on is done after it', { skip }, () => {
  const next = JSON.stringify({ version: '1.0.62', id: id() });
  const it = pc(`
    $script:setup = \${function:Start-Setup}
    function Start-Setup($File) { [IO.File]::WriteAllText((Join-Path (Get-DataDir) 'update-request.json'), '${next}'); & $script:setup $File }`);
  it.ask({ version: '1.0.61', id: id() });
  assert.equal(it.run(), 'asks v1.0.61, installs 1.0.61, asks v1.0.62, installs 1.0.62');
  assert.equal(it.result(), 'true 1.0.62: Installed Vibe 1.0.62.');
  const none = pc(`
    $script:installed = '1.0.62'
    $script:answers = \${function:Invoke-RestMethod}
    function Invoke-RestMethod($Uri) { [IO.File]::WriteAllText((Join-Path (Get-DataDir) 'update-request.json'), '${next}'); & $script:answers $Uri }`);
  assert.equal(none.run(), 'asks latest, asks v1.0.62', 'also when it has looked for the newest one');
});

test('what is no version number is used for nothing and repeated nowhere', { skip }, () => {
  const WRONG = ['1.0.61 & more', '1.0.61\n', '../1.0.61', 'some text from elsewhere', `1.0.61-${'x'.repeat(41)}`, '٣.٠.٠', 5, ['1.0.61'], { a: 1 }];
  for (const version of WRONG) {
    const it = pc();
    it.ask({ version, id: id() });
    assert.equal(it.run(), '', JSON.stringify(version));
    assert.equal(it.result(), 'false : What was asked for is not a version number.', JSON.stringify(version));
  }
  // What holds no version at all is no request.
  for (const none of ['', 'some text from elsewhere', '[]', '{}', JSON.stringify({ version: '1.0.61', more: 'x'.repeat(5000) })]) {
    const it = pc();
    it.ask(none);
    assert.equal(it.run(), 'asks latest, installs 1.0.62', none.slice(0, 40));
  }
});

test('in the data folder the script changes nothing, wherever that leads', { skip }, () => {
  const it = pc();
  const elsewhere = path.join(it.app, 'elsewhere');
  const what = JSON.stringify({ version: '1.0.61', id: id() });
  fs.mkdirSync(elsewhere);
  for (const name of ['update-request.json', 'another']) fs.writeFileSync(path.join(elsewhere, name), what);
  fs.rmdirSync(it.data);
  fs.symlinkSync(elsewhere, it.data, 'junction');
  it.run();
  assert.deepEqual(fs.readdirSync(elsewhere).sort(), ['another', 'update-request.json']);
  for (const name of fs.readdirSync(elsewhere)) assert.equal(fs.readFileSync(path.join(elsewhere, name), 'utf8'), what);
  assert.ok(fs.lstatSync(it.data).isSymbolicLink());
});
