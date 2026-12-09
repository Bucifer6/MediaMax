// Network shares are polled in auto mode wherever they are mounted: mapped drives on Windows, mounted shares on macOS,
// Windows drives inside WSL and host folders shared into Docker Desktop (native watching misses what other computers
// write there). A file dropped straight into a library folder is scanned as a file, not read as a folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const m = await import('../src/services/storage/mounts.ts');
const { pathWatchMode } = await import('../src/services/watcher.ts');

test('mapped network drives are read from net use (English and other Windows languages)', () => {
  const en = [
    'New connections will be remembered.',
    '',
    'Status       Local     Remote                    Network',
    '-------------------------------------------------------------------------------',
    'OK           Z:        \\\\nas\\media                Microsoft Windows Network',
    'Unavailable  Y:        \\\\backup\\films            Microsoft Windows Network',
    'Disconnected X:        \\\\10.0.0.5\\music          Microsoft Windows Network',
    'OK                     \\\\nas\\IPC$                Microsoft Windows Network',
    'The command completed successfully.',
  ].join('\r\n');
  assert.deepEqual(m.parseNetUse(en), ['Z:', 'Y:', 'X:']);
  assert.deepEqual(m.parseNetUse('État       Local     Distant\r\nOK           m:        \\\\serveur\\films   Réseau Microsoft Windows'), ['M:']);
  assert.deepEqual(m.parseNetUse('There are no entries in the list.'), []);
  assert.deepEqual(m.parseDriveList('Z:\r\ny:\r\n\r\n'), ['Z:', 'Y:']);
});

test('mounted shares are read from macOS mount', () => {
  const out = [
    '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
    '//guest@nas._smb._tcp.local/Media on /Volumes/Media (smbfs, nodev, nosuid, mounted by me)',
    'nas:/export/films on /Volumes/films (nfs, nodev, nosuid)',
    '/dev/disk5s1 on /Volumes/USB Disk (exfat, local, nodev, nosuid, noowners)',
    'afp_xyz on /Volumes/Old Share (afpfs, nodev, nosuid)',
  ].join('\n');
  assert.deepEqual(m.parseDarwinMount(out), ['/Volumes/Media', '/Volumes/films', '/Volumes/Old Share']);
});

test('a folder on a mapped drive or a mounted share counts as a network path', () => {
  assert.equal(m.isNetworkPath('Z:\\Movies', [], ['Z:']), true);
  assert.equal(m.isNetworkPath('z:/Movies/Older', [], ['Z:']), true);
  assert.equal(m.isNetworkPath('C:\\Media\\Movies', [], ['Z:']), false);
  assert.equal(m.isNetworkPath('/Volumes/Media/Movies', [], ['/Volumes/Media']), true);
  assert.equal(m.isNetworkPath('/Volumes/MediaLocal/Movies', [], ['/Volumes/Media']), false, 'only whole folder names match');
  assert.equal(m.isNetworkPath('\\\\nas\\media\\Movies', [], []), true, 'UNC paths as before');
});

test('Windows drives in WSL and Docker Desktop host folders are polled like shares', () => {
  const entry = (mountPoint: string, fsType: string) => ({ id: 1, parent: 0, dev: '0:1', root: '/', mountPoint, fsType, source: 'x' });
  assert.equal(m.isNetworkPath('/mnt/d/Movies', [entry('/', 'ext4'), entry('/mnt/d', 'drvfs')], []), true);
  assert.equal(m.isNetworkPath('/media/movies', [entry('/', 'overlay'), entry('/media', 'fakeowner')], []), true);
  assert.equal(m.isNetworkPath('/media/movies', [entry('/', 'overlay'), entry('/media', 'ext4')], []), false);
  assert.equal(pathWatchMode('native', '\\\\nas\\media'), 'native', 'a chosen mode is kept');
});

test('a file dropped straight into the library folder is scanned without reading it as a folder', async () => {
  const { db } = await import('../src/db.ts');
  const { scanLibrary } = await import('../src/services/scanner.ts');
  const { recentLogLines } = await import('../src/util/log.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-loose-'));
  fs.mkdirSync(path.join(root, 'A (2000)'));
  fs.writeFileSync(path.join(root, 'A (2000)', 'A (2000).mkv'), 'x');
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', 'loose', 'loose', 'movies', JSON.stringify([root]), '2026-01-01');
  await scanLibrary('loose');
  fs.writeFileSync(path.join(root, 'B (2001).mkv'), 'x');
  await scanLibrary('loose', { paths: [path.join(root, 'B (2001).mkv')] });
  const warnings = recentLogLines(500).map(String).filter((l) => l.includes(root) && /could not be read|Cannot read/.test(l));
  const files = db.all<{ path: string }>("SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = 'loose' ORDER BY m.path").map((r) => path.basename(r.path));
  assert.deepEqual(files, ['A (2000).mkv', 'B (2001).mkv']);
  assert.deepEqual(warnings, []);
});

test('Windows watches network shares live as well as polling them; other systems only poll', async () => {
  const { nativelyWatched, liveOnShares, pathWatchMode } = await import('../src/services/watcher.ts');
  const share = '\\\\nas\\media\\Movies';
  assert.equal(pathWatchMode('auto', share), 'poll', 'still polled everywhere: the backstop');
  assert.equal(nativelyWatched('auto', share, 'win32'), true);
  assert.equal(nativelyWatched('auto', share, 'linux'), false);
  assert.equal(nativelyWatched('auto', share, 'darwin'), false);
  assert.equal(nativelyWatched('poll', share, 'win32'), false, 'polling only when chosen');
  assert.equal(liveOnShares('native', 'win32'), false);
  assert.equal(nativelyWatched('auto', '/srv/media', 'linux'), true, 'local folders are watched natively');
});
