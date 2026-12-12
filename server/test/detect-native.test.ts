// Native watching: something writing into a library all the time no longer holds back the scan of everything else in
// it, folders behind a symlink are watched (a link made while watched only where one at start-up would be followed), a
// library folder that is a link onto a share is polled like the share,
// and (Linux) a disk mounted, unmounted or remounted under a watched folder is noticed, while a disk the automounter
// unmounts when idle is left unmounted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const { db } = await import('../src/db.ts');
const { scanLibrary, isScanning } = await import('../src/services/scanner.ts');
const { syncWatchers, watchInfo, watchTiming, pathWatchMode } = await import('../src/services/watcher.ts');
const { DirWatcher, rootCheck } = await import('../src/services/storage/dirwatch.ts');
const mountsMod = await import('../src/services/storage/mounts.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-dn-${tag}-`));
function touch(p: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
}
function addLib(id: string, roots: string[]) {
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', id, id, 'movies', JSON.stringify(roots), '2026-01-01');
}
const files = (lib: string) =>
  db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? ORDER BY m.path', lib).map((r) => path.basename(r.path)).sort();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 10000) {
  for (const t0 = Date.now(); !cond() && Date.now() - t0 < ms;) await sleep(20);
}

/** Run `fn` with these watcher timings, the library removed and the watchers synced again after. */
async function watching(id: string, timing: Partial<typeof watchTiming>, fn: () => Promise<void>) {
  const saved = { ...watchTiming };
  Object.assign(watchTiming, timing);
  try {
    await fn();
  } finally {
    // A scan the watcher started may still be running: deleting its library under it fails the scan part-way
    // (FOREIGN KEY), with files on the disk the mount tests unmount next still open.
    await until(() => !isScanning(id));
    Object.assign(watchTiming, saved);
    db.run('DELETE FROM libraries WHERE id = ?', id);
    syncWatchers();
    await sleep(50);
  }
}

test('a file written all the time in a library no longer holds back the scan of a new film in it', { skip: process.platform !== 'linux' && 'inotify timing' }, async () => {
  const root = mkRoot('busy');
  const growing = path.join(root, 'Rec (2026)', 'Rec (2026).ts');
  touch(growing);
  addLib('dn-busy', [root]);
  await watching('dn-busy', { settleMs: 300, maxWaitMs: 1000 }, async () => {
    await scanLibrary('dn-busy');
    syncWatchers();
    await until(() => watchInfo('dn-busy').directories >= 2);
    const t0 = Date.now();
    const writer = setInterval(() => fs.appendFileSync(growing, 'x'.repeat(1000)), 100); // a recording, a download
    try {
      await sleep(100);
      touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
      await until(() => files('dn-busy').includes('Heat (1995).mkv'), 3500);
      const foundAt = Date.now() - t0;
      assert.ok(files('dn-busy').includes('Heat (1995).mkv') && foundAt < 2500, `found after ${foundAt} ms while the writes went on`);
    } finally {
      clearInterval(writer);
    }
  });
});

test('a film added inside a symlinked folder is seen by the folder watcher', { skip: process.platform !== 'linux' && 'the per-folder watcher is Linux only' }, async () => {
  const root = mkRoot('sym');
  const target = mkRoot('symtarget');
  touch(path.join(target, 'Heat (1995)', 'Heat (1995).mkv'));
  fs.symlinkSync(target, path.join(root, 'More films'));
  fs.symlinkSync(root, path.join(target, 'Back')); // a loop: not watched twice
  addLib('dn-sym', [root]);
  await watching('dn-sym', { settleMs: 50 }, async () => {
    await scanLibrary('dn-sym');
    syncWatchers();
    await until(() => watchInfo('dn-sym').directories >= 3);
    assert.equal(watchInfo('dn-sym').directories, 3, 'the folder, the linked folder and the film folder in it');
    touch(path.join(target, 'Alien (1979)', 'Alien (1979).mkv'));
    await until(() => files('dn-sym').length === 2, 5000);
    assert.deepEqual(files('dn-sym'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
  });
});

test('a link made while watched is followed as one there at start-up: not into the library folder or above it', { skip: process.platform !== 'linux' && 'the per-folder watcher is Linux only' }, async () => {
  const parent = mkRoot('linkup');
  const root = path.join(parent, 'Movies');
  fs.mkdirSync(path.join(root, 'Heat (1995)'), { recursive: true });
  // Folders next to the library (another library, a download folder).
  for (let i = 0; i < 20; i++) fs.mkdirSync(path.join(parent, `Other ${i}`, 'sub'), { recursive: true });
  const outside = mkRoot('linkout');
  fs.mkdirSync(path.join(outside, 'Alien (1979)'));
  fs.symlinkSync(root, path.join(outside, 'Back')); // from the linked folder back into the library
  const changes: string[] = [];
  const w = new DirWatcher(root, (rel) => changes.push(rel));
  try {
    assert.equal((await w.start()).directories, 2);
    fs.symlinkSync(parent, path.join(root, 'Up'));
    fs.symlinkSync(root, path.join(root, 'Again'));
    fs.symlinkSync(outside, path.join(root, 'More films')); // elsewhere: followed, as at start-up
    await until(() => w.result().directories >= 4, 3000);
    await sleep(200);
    assert.equal(w.result().directories, 4, 'the folder, its film folder, and the linked folder with the film in it');
    changes.length = 0;
    fs.writeFileSync(path.join(parent, 'Other 7', 'sub', 'unrelated.txt'), 'x');
    fs.writeFileSync(path.join(outside, 'Alien (1979)', 'Alien (1979).mkv'), 'x');
    await until(() => changes.length > 0, 3000);
    await sleep(100);
    assert.deepEqual([...new Set(changes)], [path.join('More films', 'Alien (1979)', 'Alien (1979).mkv')], 'only the library\'s own changes');
  } finally {
    w.close();
  }
});

test('a library folder that is a link onto a share is polled like the share, also when the link answers late', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  const nas = mkRoot('nas');
  const nas2 = mkRoot('nas2');
  const link = path.join(mkRoot('media'), 'films');
  const link2 = path.join(mkRoot('media2'), 'films');
  fs.symlinkSync(nas, link);
  fs.symlinkSync(nas2, link2);
  const share = (mountPoint: string, id: number) => ({ id, parent: 1, dev: `0:${id}`, root: '/', mountPoint, fsType: 'cifs', source: '//nas/films' });
  mountsMod._setMounts([...mountsMod.mounts(), share(nas, 9001), share(nas2, 9002)]);
  const real = fs.promises.realpath;
  // The second link's real path takes longer than the time limit to come back (a share slow to wake).
  (fs.promises as any).realpath = function (p: any, ...rest: any[]) {
    const call = () => (real as any).call(this, p, ...rest);
    return String(p) === link2 ? sleep(600).then(call) : call();
  };
  const saved = rootCheck.timeoutMs;
  rootCheck.timeoutMs = 200;
  addLib('dn-link', [link]);
  addLib('dn-link2', [link2]);
  try {
    assert.equal(pathWatchMode('auto', link), 'native', 'the link itself is on a local disk');
    syncWatchers();
    await until(() => watchInfo('dn-link').mode === 'poll', 3000);
    assert.deepEqual(watchInfo('dn-link'), { mode: 'poll', directories: 0, error: null }, 'polled, not watched natively');
    assert.equal(watchInfo('dn-link2').mode, 'native', 'no answer yet: taken as the folder itself');
    await sleep(700); // it answers
    syncWatchers(); // the scheduler's next minute
    await until(() => watchInfo('dn-link2').mode === 'poll', 3000);
    assert.deepEqual(watchInfo('dn-link2'), { mode: 'poll', directories: 0, error: null });
  } finally {
    (fs.promises as any).realpath = real;
    rootCheck.timeoutMs = saved;
    mountsMod._setMounts(null);
    db.run("DELETE FROM libraries WHERE id IN ('dn-link', 'dn-link2')");
    syncWatchers();
    await sleep(50);
  }
});

/** Whether this process may mount a tmpfs (root on Linux); the mount tests are skipped otherwise. */
function canMount(): boolean {
  if (process.platform !== 'linux') return false;
  const probe = mkRoot('probe');
  try {
    execFileSync('mount', ['-t', 'tmpfs', 'none', probe], { stdio: 'ignore' });
    execFileSync('umount', [probe], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const mountable = canMount();
const mount = (mp: string) => execFileSync('mount', ['-t', 'tmpfs', 'none', mp]);
const mounted = (mp: string) => fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some((l) => l.split(' ')[4] === mp);
/**
 * Unmount `mp`. A scan that just ended can leave a file open for a moment ("target is busy"): tried again for 5 s, then
 * detached (umount -l) and failed loudly. Swallowing the error left a tmpfs mounted on the machine running the tests.
 */
async function unmount(mp: string) {
  for (let tries = 0; mounted(mp); tries++) {
    try {
      execFileSync('umount', [mp], { stdio: 'pipe' });
    } catch (e) {
      if (tries < 50) {
        await sleep(100);
        continue;
      }
      execFileSync('umount', ['-l', mp], { stdio: 'pipe' });
      throw new Error(`${mp} stayed busy; detached it (umount -l): ${(e as Error).message}`);
    }
  }
}

test('a disk mounted on a watched folder after start-up is watched, and what is on it is found', { skip: !mountable && 'needs permission to mount (root on Linux)' }, async () => {
  const mp = mkRoot('late');
  addLib('dn-late', [mp]);
  try {
    await watching('dn-late', { settleMs: 50, retryMs: 0 }, async () => {
      syncWatchers(); // the server starts before the disk is mounted: the empty mount point is watched
      await until(() => watchInfo('dn-late').directories === 1);
      mount(mp);
      touch(path.join(mp, 'Heat (1995)', 'Heat (1995).mkv'));
      syncWatchers(); // the scheduler's next minute
      await until(() => files('dn-late').length === 1, 5000);
      assert.deepEqual(files('dn-late'), ['Heat (1995).mkv']);
      touch(path.join(mp, 'Alien (1979)', 'Alien (1979).mkv'));
      await until(() => files('dn-late').length === 2, 5000);
      assert.deepEqual(files('dn-late'), ['Alien (1979).mkv', 'Heat (1995).mkv'], 'and watched from then on');
    });
  } finally {
    await unmount(mp);
  }
});

test('a watched disk unmounted and mounted again is watched again, and a film added meanwhile is found', { skip: !mountable && 'needs permission to mount (root on Linux)' }, async () => {
  const mp = mkRoot('re');
  mount(mp);
  touch(path.join(mp, 'Heat (1995)', 'Heat (1995).mkv'));
  addLib('dn-re', [mp]);
  try {
    await watching('dn-re', { settleMs: 50, retryMs: 0 }, async () => {
      await scanLibrary('dn-re');
      syncWatchers();
      await until(() => watchInfo('dn-re').directories === 2);
      await unmount(mp);
      await until(() => /went away/.test(watchInfo('dn-re').error ?? ''), 3000);
      assert.match(watchInfo('dn-re').error ?? '', /went away/, 'the watcher noticed its disk is gone');
      syncWatchers();
      await sleep(300);
      assert.deepEqual(files('dn-re'), ['Heat (1995).mkv'], 'an empty mount point removes nothing');
      mount(mp);
      touch(path.join(mp, 'Heat (1995)', 'Heat (1995).mkv'));
      touch(path.join(mp, 'Alien (1979)', 'Alien (1979).mkv'));
      syncWatchers();
      await until(() => files('dn-re').length === 2, 5000);
      assert.deepEqual(files('dn-re'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
      assert.equal(watchInfo('dn-re').error, null);
    });
  } finally {
    await unmount(mp);
  }
});

/** Record the paths inside `dir` that fs.promises.stat / lstat / readdir are asked about; returns them and the restore. */
function spyInside(dir: string) {
  const paths: string[] = [];
  const names = ['stat', 'lstat', 'readdir'] as const;
  const orig = names.map((n) => (fs.promises as any)[n]);
  names.forEach((n, i) => {
    (fs.promises as any)[n] = function (p: any, ...rest: any[]) {
      if (String(p).startsWith(dir + path.sep)) paths.push(String(p));
      return orig[i].call(this, p, ...rest);
    };
  });
  return { paths, restore: () => names.forEach((n, i) => void ((fs.promises as any)[n] = orig[i])) };
}

test('a disk the automounter unmounts when idle is left unmounted; once something mounts it again it is watched, and what was added is found', { skip: !mountable && 'needs permission to mount (root on Linux)' }, async () => {
  const mp = mkRoot('auto');
  const system = mountsMod.mounts(0);
  // x-systemd.automount: an autofs entry stays on the folder, and the disk is mounted on top of it while in use.
  const autofs = { id: 9300, parent: 1, dev: '0:93', root: '/', mountPoint: mp, fsType: 'autofs', source: 'systemd-1' };
  const disk = (id: number) => ({ id, parent: 9300, dev: '8:17', root: '/', mountPoint: mp, fsType: 'ext4', source: '/dev/sdb1' });
  const scans = (t0: number) => recentLogLines(2000).filter((l) => l.includes('Scanning library "dn-auto"') && Date.parse(l.slice(0, 24)) >= t0).length;
  mount(mp);
  touch(path.join(mp, 'Heat (1995)', 'Heat (1995).mkv'));
  mountsMod._setMounts([...system, autofs, disk(9301)]);
  addLib('dn-auto', [mp]);
  try {
    await watching('dn-auto', { settleMs: 50, retryMs: 0 }, async () => {
      await scanLibrary('dn-auto');
      syncWatchers();
      await until(() => watchInfo('dn-auto').directories === 2);
      for (const [cycle, film] of [[1, 'Alien (1979)'], [2, 'Up (2009)']] as const) {
        // The disk sits idle (every follow-up look at what was scanned is done), then the automounter unmounts it (its
        // watches see that), leaving only its autofs entry.
        await until(() => !isScanning('dn-auto'));
        await sleep(300);
        const t0 = Date.now();
        mountsMod._setMounts([...system, autofs]);
        const inside = spyInside(mp);
        try {
          await unmount(mp);
          await sleep(300);
          syncWatchers(); // the scheduler's next minutes
          await sleep(300);
          syncWatchers();
          await sleep(300);
        } finally {
          inside.restore();
        }
        // Looking inside the folder would mount the disk again; a scan would also keep it from sleeping.
        assert.deepEqual(inside.paths, [], `idle ${cycle}: nothing inside the folder is looked at`);
        assert.equal(scans(t0), 0, `idle ${cycle}: nothing is scanned`);
        assert.equal(watchInfo('dn-auto').directories, 0, `idle ${cycle}: not watched again while unmounted`);
        // Something else mounts it again (a film played, a copy onto it). A tmpfs comes back empty: the disk's films
        // are put back.
        mount(mp);
        const had = files('dn-auto');
        for (const f of [...had, `${film}.mkv`]) touch(path.join(mp, f.slice(0, -4), f));
        mountsMod._setMounts([...system, autofs, disk(9301 + cycle)]);
        syncWatchers();
        await until(() => files('dn-auto').length === had.length + 1, 5000);
        assert.deepEqual(files('dn-auto'), [...had, `${film}.mkv`].sort(), `mounted again ${cycle}: what was added is found`);
        await until(() => watchInfo('dn-auto').directories === had.length + 2);
        assert.equal(watchInfo('dn-auto').directories, had.length + 2, `mounted again ${cycle}: watched again`);
      }
    });
  } finally {
    mountsMod._setMounts(null);
    await unmount(mp);
  }
});
