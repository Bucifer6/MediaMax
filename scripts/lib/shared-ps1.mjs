/**
 * What the scripts of Vibe Worker's setup on Windows take from the server's: the functions for folders and their rights, for the person who is signed in, and for
 * comparing versions. scripts/package-worker.mjs puts them beside those scripts as shared.ps1, so that a repair in the server's reaches the worker's too.
 */
import path from 'node:path';

/** By the server's script, from packaging/: the functions that the worker's need. */
const WANTED = {
  'windows-installer/tray-data-access.ps1': [
    'Test-PersonSid', 'Get-AccountName', 'Get-OwnerSid', 'Get-SessionUserSid', 'New-Rule', 'Get-Access', 'Set-Access', 'Get-AccessSummary', 'New-Access', 'Set-ItemAccess',
    'Set-ExactAccess', 'Get-FullName', 'Test-Inside', 'Test-WholeDrive', 'Test-UnderProgramFiles', 'Assert-OwnFolder', 'Get-FolderItems', 'Get-Rights', 'Protect-ProgramFolder',
    'Test-OnDrive', 'Get-FoldersAbove', 'Read-Access', 'Find-Stranger', 'Find-OpenAbove', 'Get-OtherPlaces',
  ],
  'windows/install-service.ps1': ['Remove-Folder'],
  'windows/update-vibe.ps1': ['Read-Values', 'Test-Version', 'Save-File', 'Split-Semver', 'Compare-Semver'],
};
/** The accounts that the functions for folders name, and the script that sets them. */
const ACCOUNTS = { file: 'windows-installer/tray-data-access.ps1', names: ['SystemSid', 'InstallerSid', 'Admins'] };

const linesOf = (script) => script.replace(/\r\n/g, '\n').split('\n');

/**
 * The functions of a script by name: from "function" at the start of a line to the brace that closes it there.
 * @param {string} script
 * @returns {Map<string, string>}
 */
export function functionsOf(script) {
  const found = new Map();
  const lines = linesOf(script);
  for (let i = 0; i < lines.length; i++) {
    const name = /^function ([\w-]+)/.exec(lines[i])?.[1];
    if (!name) continue;
    if (found.has(name)) throw new Error(`${name} is there twice`);
    const end = lines[i].endsWith('}') ? i : lines.indexOf('}', i);
    if (end < i) throw new Error(`${name} has no end`);
    found.set(name, lines.slice(i, end + 1).join('\n'));
    i = end;
  }
  return found;
}

/**
 * The text of shared.ps1. `read` gives the text of a file in packaging/. Throws when a script has one of the functions no longer.
 * @param {(file: string) => string} read
 */
export function sharedPs1(read) {
  const missing = (file, name) => new Error(`${path.basename(file)} has no ${name}`);
  const accounts = ACCOUNTS.names.map((name) => {
    const line = linesOf(read(ACCOUNTS.file)).find((l) => l.startsWith(`$${name} = `));
    if (!line) throw missing(ACCOUNTS.file, `$${name}`);
    return line;
  });
  const functions = Object.entries(WANTED).flatMap(([file, names]) => {
    const its = functionsOf(read(file));
    return names.map((name) => {
      if (!its.has(name)) throw missing(file, name);
      return its.get(name);
    });
  });
  return `${['# Made by scripts/lib/shared-ps1.mjs out of the scripts of the server\'s setup. Whoever uses it brings a Write-Log along.', accounts.join('\n'), ...functions].join('\n\n')}\n`;
}
