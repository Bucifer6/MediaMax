import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { functionsOf } from '../../scripts/lib/shared-ps1.mjs';
import { removeAll } from './film-fake.ts';

/* Setup on Windows, of the server and of Vibe Worker, sets who may do what with files and folders, and deletes folders, by what it has in its hand (Use-Held in
   install-service.ps1 and tray-data-access.ps1), never by a path. Only Windows can show that it does: there this runs as an administrator,
   in Windows PowerShell and in PowerShell 7, for install-service.ps1 is started by hand in either. */

const script = fs.readFileSync(new URL('../../packaging/windows/install-service.ps1', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const functions = functionsOf(script);
const windows = process.platform === 'win32';
/** Each PowerShell that has to do this, and why it can't be asked here. */
const shells = (windows ? ['powershell.exe', 'pwsh'] : ['pwsh']).map((name) => ({
  name, missing: spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status !== 0 && `no ${name} here`,
}));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-held-'));
after(() => removeAll(folder));

/** Runs code beside the functions of the script, in a folder of its own ($here), and gives the lines that it said. */
function runIn(shell: string, what: string, code: string) {
  const name = `${what}-${path.parse(shell).name}`;
  const here = path.join(folder, name);
  fs.mkdirSync(here);
  const accounts = script.split('\n').filter((l) => /^\$(SystemSid|InstallerSid|Admins) = /.test(l));
  const file = path.join(folder, `${name}.ps1`);
  fs.writeFileSync(file, ["\uFEFF$ErrorActionPreference = 'Stop'", ...accounts, ...functions.values(), `
    $here = (Get-Item -LiteralPath "$PSScriptRoot\\${name}").FullName
    [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
    $script:log = @()
    function Write-Log($Message) { $script:log += $Message }
    $Service = 'S-1-5-19'; $Network = 'S-1-5-20'
    $closed = @((New-Rule $SystemSid 'FullControl'), (New-Rule $AdminsSid 'FullControl'))
    $wanted = $closed + @(New-Rule $Service 'Modify')
    function Get-Is($Path) { Get-AccessSummary (Get-Access (Get-Item -LiteralPath $Path -Force)) }
    # Who may do what with each thing below a folder, and the folder itself.
    function Get-All($Path) { @($Path) + @(Get-ChildItem -LiteralPath $Path -Recurse -Force | ForEach-Object { $_.FullName }) | ForEach-Object { "$_ $(Get-Is $_)" } }
    function New-Tree($Path) {
      New-Item -ItemType Directory -Force "$Path\\one\\deep", "$Path\\two [1] \u00fc", "$Path\\empty" | Out-Null
      foreach ($file in 'a.txt', 'one\\b.txt', 'one\\deep\\c.txt', "two [1] \u00fc\\d.txt") { [IO.File]::WriteAllText("$Path\\$file", 'theirs') }
    }
    function New-Junction($Path, $To) { New-Item -ItemType Junction -Path $Path -Target $To | Out-Null }
    function Try-It($What, [scriptblock]$Do) { "\${What}: $(try { & $Do; 'done' } catch { $_.Exception.Message.Replace($here, 'X') })" }
  `, code].join('\n\n'));
  const { status, stdout, stderr } = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' });
  assert.equal(status, 0, `${stdout}\n${stderr}`);
  return stdout.replace(/\r\n/g, '\n').trim().split('\n');
}

for (const { name: shell, missing } of shells) {
  const skip = missing || (!windows && 'only on Windows');
  const run = (what: string, code: string) => runIn(shell, what, code);

  test(`what holds the folders is written in C# as old as Windows PowerShell reads it (${shell})`, { skip: missing }, () => {
    const code = /@'\n([^]*?)\n'@/.exec(functions.get('Use-Held') ?? '')?.[1] ?? '';
    assert.match(code, /class Held/);
    assert.match(code, /^[\x00-\x7f]*$/, 'in letters that no code page changes');
    fs.writeFileSync(path.join(folder, 'held.cs'), code);
    const file = path.join(folder, 'compile.ps1');
    // (Windows PowerShell knows nothing newer. Any other has to be told.)
    fs.writeFileSync(file, `$ErrorActionPreference = 'Stop'
      $how = if ($PSVersionTable.PSVersion.Major -gt 5) { @{ CompilerOptions = '-langversion:5' } } else { @{} }
      Add-Type -TypeDefinition ([IO.File]::ReadAllText("$PSScriptRoot/held.cs")) -IgnoreWarnings @how
      [Vibe.Held].FullName`);
    const { stdout, stderr } = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' });
    assert.equal(stdout.trim(), 'Vibe.Held', stderr);
  });

  test(`a folder gets its list, and everything in it what Windows hands down from there, whatever it had before (${shell})`, { skip }, () => {
    const said = run('lists', `
      New-Tree "$here\\top"
      # One that only another account may open, and one that may only be read.
      & icacls.exe "$here\\top\\one\\b.txt" /inheritance:r /grant:r "*$($Service):F" /Q | Out-Null
      & icacls.exe "$here\\top\\one\\b.txt" /setowner "*$Service" /Q | Out-Null
      (Get-Item -LiteralPath "$here\\top\\a.txt").IsReadOnly = $true
      $before = $env:TEMP, $env:TMP
      $folder = Open-Folder "$here\\top"
      Set-AllAccess $folder $wanted -CloseFirst
      $folder.Dispose()
      "as wanted: $((Get-Is "$here\\top") -eq (Get-AccessSummary (New-Access (Get-Item -LiteralPath "$here\\top") $wanted)))"
      # New ones, which Windows itself gives their list.
      New-Item -ItemType Directory "$here\\top\\new" | Out-Null; [IO.File]::WriteAllText("$here\\top\\new.txt", '')
      $no = [regex]'^owner [^;]+'
      $folderList = $no.Replace((Get-Is "$here\\top\\new"), ''); $fileList = $no.Replace((Get-Is "$here\\top\\new.txt"), '')
      $n = 0
      foreach ($item in Get-ChildItem -LiteralPath "$here\\top" -Recurse -Force | Where-Object { $_.Name -notlike 'new*' }) {
        $n++; $is = Get-Is $item.FullName
        if ($is -notlike "owner $AdminsSid; inherits; *" -or $no.Replace($is, '') -ne $(if ($item.PSIsContainer) { $folderList } else { $fileList })) { "$($item.FullName) is $is" }
      }
      "the same: $n"
      "left in the folder for temporary files: $(@(Get-ChildItem "$([Environment]::GetFolderPath('Windows'))\\Temp" -Filter 'vibe-*').Count), its name is as before: $(($env:TEMP, $env:TMP -join ';') -eq ($before -join ';'))"
    `);
    assert.deepEqual(said, ['as wanted: True', 'the same: 8', 'left in the folder for temporary files: 0, its name is as before: True']);
  });

  test(`a link, and a file with a second name elsewhere, end it while nothing is changed yet; where the rest counts they are left (${shell})`, { skip }, () => {
    const said = run('links', `
      New-Tree "$here\\elsewhere"; New-Tree "$here\\top"
      $there = Get-All "$here\\elsewhere"
      function Get-Same { "elsewhere the same: $(-not (Compare-Object $there @(Get-All "$here\\elsewhere")))" }
      New-Junction "$here\\top\\two [1] \u00fc\\link" "$here\\elsewhere"
      $was = Is-All
      Try-It 'a link' { $folder = Open-Folder "$here\\top"; try { Set-AllAccess $folder $wanted -CloseFirst } finally { $folder.Dispose() } }
      "nothing changed: $($was -eq (Is-All))"
      $passed = New-Object 'Collections.Generic.List[string]'
      Try-It 'left' { $folder = Open-Folder "$here\\top"; try { Set-AllAccess $folder $wanted -Passed $passed -CloseFirst } finally { $folder.Dispose() } }
      $passed | Select-Object -Unique | ForEach-Object { $_.Replace($here, 'X') }
      Get-Same
      [IO.Directory]::Delete("$here\\top\\two [1] \u00fc\\link")
      New-Item -ItemType HardLink -Path "$here\\top\\second.txt" -Target "$here\\elsewhere\\a.txt" | Out-Null
      $was = Is-All
      Try-It 'a second name' { $folder = Open-Folder "$here\\top"; try { Set-AllAccess $folder $closed -CloseFirst } finally { $folder.Dispose() } }
      "nothing changed: $($was -eq (Is-All))"
      Get-Same
    `.replaceAll('Is-All', '((Get-All "$here\\top" | Where-Object { $_ -notlike "*\\link\\*" }) -join "|")'));
    const link = 'X\\top\\two [1] \u00fc\\link is a link to another place.';
    assert.deepEqual(said, [`a link: ${link}`, 'nothing changed: True', 'left: done', link, 'elsewhere the same: True', 'a second name: X\\top\\second.txt has a second name at another place.', 'nothing changed: True', 'elsewhere the same: True']);
  });

  test(`the program folder is closed to others with all that is in it, without a data folder as well (${shell})`, { skip }, () => {
    const said = run('program', `
      function Assert-OwnFolder { }
      foreach ($data in '', "$here\\top\\one") {
        New-Tree "$here\\top"
        & icacls.exe "$here\\top" /grant "*$($UsersSid):(OI)(CI)F" /T /Q | Out-Null
        Protect-ProgramFolder "$here\\top" $data
        $list = Get-AccessSummary (New-Access (Get-Item -LiteralPath $here) @($closed + @(New-Rule $UsersSid 'ReadAndExecute')))
        "as wanted: $((Get-Is "$here\\top") -eq $list), others may still change: $(@(Get-All "$here\\top" | Where-Object { $_ -match "$UsersSid [^;]*0x1f01ff" } | ForEach-Object { $_.Substring($here.Length + 1).Split(' ')[0] } | Sort-Object) -join ', ')"
        Remove-Folder "$here\\top"
      }
    `);
    assert.deepEqual(said, ['locked', 'as wanted: True, others may still change: ', 'locked', 'as wanted: True, others may still change: top\\one, top\\one\\b.txt, top\\one\\deep, top\\one\\deep\\c.txt']);
  });

  test(`what was taken into the hand is changed, not what has its name by then (${shell})`, { skip }, () => {
    const said = run('exchange', `
      New-Tree "$here\\elsewhere"; New-Tree "$here\\top"
      $there = Get-All "$here\\elsewhere"
      function Get-Same { "elsewhere the same: $(-not (Compare-Object $there @(Get-All "$here\\elsewhere")))" }
      $top = Open-Folder "$here\\top"
      $one = $top.Item('one', $false)
      Rename-Item -LiteralPath "$here\\top\\one" -NewName 'was one'
      New-Junction "$here\\top\\one" "$here\\elsewhere"
      Set-AllAccess $one $wanted -CloseFirst
      $one.Dispose()
      "the one in the hand: $((Get-Is "$here\\top\\was one") -eq (Get-AccessSummary (New-Access (Get-Item -LiteralPath $here) $wanted)))"
      Get-Same
      # By its name it is the link now, and that is what is deleted.
      $one = $top.Item('one', $true); $one.LinkType; $one.Delete(''); $one.Dispose()
      "the link: $(Test-Path -LiteralPath "$here\\top\\one")"; Get-Same

      # Exchanged again and again while it goes on.
      $state = [hashtable]::Synchronized(@{ goes = $true; n = 0 })
      New-Item -ItemType Directory "$here\\side" | Out-Null; New-Junction "$here\\side\\link" "$here\\elsewhere"
      $other = [PowerShell]::Create().AddScript({ param($here, $state)
        while ($state.goes) {
          try { [IO.Directory]::Move("$here\\top\\was one", "$here\\side\\was one"); [IO.Directory]::Move("$here\\side\\link", "$here\\top\\was one"); $state.n++ } catch { }
          try { [IO.Directory]::Move("$here\\top\\was one", "$here\\side\\link") } catch { }
          try { [IO.Directory]::Move("$here\\side\\was one", "$here\\top\\was one") } catch { }
        }
      }).AddArgument($here).AddArgument($state)
      $run = $other.BeginInvoke()
      $until = (Get-Date).AddSeconds(6); $done = 0
      while ((Get-Date) -lt $until) {
        $passed = New-Object 'Collections.Generic.List[string]'
        Set-AllAccess $top $(if ($done++ % 2) { $closed } else { $wanted }) -Passed $passed -CloseFirst
      }
      $state.goes = $false; $other.EndInvoke($run) | Out-Null
      "many times each: $($done -gt 20 -and $state.n -gt 20)$(if ($done -le 20 -or $state.n -le 20) { " ($done, $($state.n))" })"
      Get-Same
      $top.Dispose()
    `);
    assert.deepEqual(said, ['the one in the hand: True', 'elsewhere the same: True', 'Link', 'the link: False', 'elsewhere the same: True', 'many times each: True', 'elsewhere the same: True']);
  });

  test(`a folder is deleted with all that is in it, and of a link only the link; what shall stay stays (${shell})`, { skip }, () => {
    const said = run('delete', `
      New-Tree "$here\\elsewhere"; New-Tree "$here\\top"
      New-Junction "$here\\top\\one\\link" "$here\\elsewhere"
      (Get-Item -LiteralPath "$here\\top\\a.txt").IsReadOnly = $true
      & icacls.exe "$here\\top\\one\\deep" /inheritance:r /grant:r "*$($Service):(OI)(CI)F" /Q | Out-Null
      Remove-Folder "$here\\top"
      "gone: $(-not (Test-Path -LiteralPath "$here\\top")), elsewhere: $(@(Get-ChildItem -LiteralPath "$here\\elsewhere" -Recurse -Force).Count)"
      Remove-Folder "$here\\top"
      New-Tree "$here\\top"
      New-Junction "$here\\top\\link" "$here\\elsewhere"
      Remove-Folder "$here\\top" "$here\\top\\one\\deep"
      (Get-ChildItem -LiteralPath "$here\\top" -Recurse -Force | ForEach-Object { $_.FullName.Substring("$here\\top\\".Length) } | Sort-Object) -join ', '
      New-Junction "$here\\top\\link" "$here\\elsewhere"
      Remove-Folder "$here\\top" "$here\\top\\link\\one"
      "elsewhere: $(@(Get-ChildItem -LiteralPath "$here\\elsewhere" -Recurse -Force).Count), the link: $(Test-Path -LiteralPath "$here\\top\\link")"
      New-Junction "$here\\itself" "$here\\elsewhere"
      Remove-Folder "$here\\itself"
      "elsewhere: $(@(Get-ChildItem -LiteralPath "$here\\elsewhere" -Recurse -Force).Count), the link: $(Test-Path -LiteralPath "$here\\itself")"
    `);
    assert.deepEqual(said, ['gone: True, elsewhere: 8', 'one, one\\deep, one\\deep\\c.txt', 'elsewhere: 8, the link: True', 'elsewhere: 8, the link: False']);
  });

  test(`nobody gives a folder another name while it is held, and what is made in it has its list at once (${shell})`, { skip }, () => {
    const said = run('held', `
      New-Tree "$here\\top"
      $top = Open-Folder "$here\\top"
      "its name: $(try { [IO.Directory]::Move("$here\\top", "$here\\other"); 'changed' } catch { 'stays' })"
      $new = $top.MakeFolder('new', (Get-ListText $wanted 'top'))
      "a folder: $((Get-Is "$here\\top\\new") -eq (Get-AccessSummary (New-Access (Get-Item -LiteralPath $here) $wanted)))"
      Try-It 'once more' { $top.MakeFolder('new', (Get-ListText $wanted 'top')).Dispose() } | ForEach-Object { $_ -match 'top.new: ' }
      $new.MakeFile('a key', (Get-ListText $wanted 'file'), [byte[]](1, 2, 3))
      "a file: $([IO.File]::ReadAllBytes("$here\\top\\new\\a key") -join ' '), $((Get-Is "$here\\top\\new\\a key").Substring(0, 28))"
      $new.Dispose()
      $one = $top.Item('one', $true); $one.Rename('one [2]'); $one.FullName.Replace($here, 'X'); $one.Dispose()
      "nothing of that name: $($null -eq $top.Item('one', $false)), $($null -eq (Open-Folder "$here\\nowhere"))"
      $top.Dispose()
      [IO.Directory]::Move("$here\\top", "$here\\other"); "its name: $(Test-Path -LiteralPath "$here\\other\\one [2]\\b.txt")"
    `);
    assert.deepEqual(said, ['its name: stays', 'a folder: True', 'True', 'a file: 1 2 3, owner S-1-5-32-544; inherits', 'X\\top\\one [2]', 'nothing of that name: True, True', 'its name: True']);
  });

  test(`a data folder that is right already keeps its list all the while, also when everything in it is looked at (${shell})`, { skip }, () => {
    const said = run('stays', `
      New-Tree "$here\\data"
      foreach ($i in 1..300) { [IO.File]::WriteAllText("$here\\data\\one\\$i.txt", '') }
      Set-DataFolderAccess "$here\\data" $wanted
      # Somebody who looks at the folder's list again and again meanwhile.
      $state = [hashtable]::Synchronized(@{ goes = $true; n = 0; seen = @{} })
      $other = [PowerShell]::Create().AddScript({ param($path, $get, $say, $state)
        $get = [scriptblock]::Create($get); $say = [scriptblock]::Create($say); $item = [IO.DirectoryInfo]::new($path)
        while ($state.goes) { $state.seen[(& $say (& $get $item))] = $true; $state.n++ }
      }).AddArgument("$here\\data").AddArgument("\${function:Get-Access}").AddArgument("\${function:Get-AccessSummary}").AddArgument($state)
      $run = $other.BeginInvoke()
      while ($state.n -eq 0 -and -not $run.IsCompleted) { Start-Sleep -Milliseconds 20 }
      $meanwhile = 0
      foreach ($i in 1..5) {
        & icacls.exe "$here\\data\\one\\b.txt" /grant "*$($UsersSid):F" /Q | Out-Null
        $before = $state.n
        Set-DataFolderAccess "$here\\data" $wanted -Always
        $meanwhile += $state.n - $before
        if ((Get-Is "$here\\data\\one\\b.txt") -match $UsersSid) { 'not all in it was looked at' }
      }
      $state.goes = $false; $other.EndInvoke($run) | Out-Null
      "looked at many times: $($meanwhile -gt 10)$(if ($meanwhile -le 10) { " ($meanwhile)" }), lists that it had: $($state.seen.Count)"
      # One that isn't right is for nobody else until all in it is.
      $folder = Open-Folder "$here\\data"; $folder.SetList((Get-ListText ($wanted + @(New-Rule $UsersSid 'Modify')) 'top')); $folder.Dispose()
      Set-DataFolderAccess "$here\\data" $wanted -Always
      "right again: $((Get-Is "$here\\data") -eq (Get-AccessSummary (New-Access (Get-Item -LiteralPath $here) $wanted)))"
    `);
    assert.deepEqual(said, ['looked at many times: True, lists that it had: 1', 'right again: True']);
  });

  test(`the data folder is closed but for its account; one that somebody has chosen keeps the rest of its permissions, and a link counts when administrators have made it (${shell})`, { skip }, () => {
    const said = run('data', `
      New-Tree "$here\\data"; New-Tree "$here\\elsewhere"
      $exact = Get-AccessSummary (New-Access (Get-Item -LiteralPath $here) $wanted)
      Set-DataFolderAccess "$here\\data" $wanted
      "closed: $((Get-Is "$here\\data") -eq $exact)"
      & icacls.exe "$here\\data\\a.txt" /grant "*$($UsersSid):F" /Q | Out-Null
      function Test-Users($Path) { (Get-Is $Path) -match $UsersSid }
      Set-DataFolderAccess "$here\\data" $wanted
      "right already, so nobody looks into it: $(Test-Users "$here\\data\\a.txt")"
      Set-DataFolderAccess "$here\\data" $wanted -Always
      "asked to: $(Test-Users "$here\\data\\a.txt")"

      # As older setups left it, with something of whoever has chosen it, and a folder in it that inherits nothing.
      $mine = $closed + @((New-Rule $UsersSid 'Modify'), (New-Rule $Network 'ReadAndExecute'))
      $chosen = Open-Folder "$here\\elsewhere"; Set-AllAccess $chosen $mine
      $one = $chosen.Item('one', $false); Set-AllAccess $one $mine; $one.Dispose(); $chosen.Dispose()
      New-Junction "$here\\elsewhere\\link" "$here\\data"
      Add-DataAccess "$here\\elsewhere" $Service $UsersSid
      foreach ($path in '', '\\a.txt', '\\one', '\\one\\b.txt', '\\one\\deep') { (Get-Is "$here\\elsewhere$path") -replace '^owner [^;]+; ' -replace 'Allow ' -replace 'ContainerInherit, ObjectInherit', 'below' }
      $script:log | Where-Object { $_ -match 'is a link' } | ForEach-Object { $_.Replace($here, 'X') }
      "behind the link: $((Get-Is "$here\\data") -eq $exact)"
      $was = Get-Is "$here\\elsewhere\\one\\b.txt"; Add-DataAccess "$here\\elsewhere" $Service $UsersSid; "once more: $($was -eq (Get-Is "$here\\elsewhere\\one\\b.txt"))"

      New-Junction "$here\\link" "$here\\data"
      $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      foreach ($owner in $me, 'BA') {
        $link = Open-Folder "$here\\link"; $link.SetList("O:$($owner)D:P(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)"); $link.Dispose()
        Try-It "a link of $(if ($owner -eq 'BA') { 'administrators' } else { 'a person' })" { Set-DataFolderAccess "$here\\link" $closed }
      }
      "behind it: $((Get-Is "$here\\data") -eq (Get-AccessSummary (New-Access (Get-Item -LiteralPath $here) $closed)))"
    `);
    const own = (below: string, inherited = '') => `S-1-5-18 ${below} 0x1f01ff None${inherited}; S-1-5-19 ${below} 0x1301bf None${inherited}; S-1-5-20 ${below} 0x1200a9 None${inherited}; S-1-5-32-544 ${below} 0x1f01ff None${inherited}`;
    assert.deepEqual(said, [
      'closed: True', 'right already, so nobody looks into it: True', 'asked to: False',
      `protected; ${own('below')}`, `inherits; ${own('None', ' inherited')}`, `protected; ${own('below')}`, `inherits; ${own('None', ' inherited')}`, `inherits; ${own('below', ' inherited')}`,
      'Left as it is: X\\elsewhere\\link is a link to another place.', 'behind the link: True', 'once more: True',
      'a link of a person: X\\link is a link to another place, and not one that administrators have made.', 'a link of administrators: done', 'behind it: True',
    ]);
  });
}
