// A library folder that does not answer in time (a NAS slow to wake, a share hiccup) is unknown, not empty: nothing
// below it is removed, however the scan was started (scheduled, Scan now, a poll or a watcher event).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary, rootTiming } = await import('../src/services/scanner.ts');
const tasks = await import('../src/services/tasks.ts');
const { getKv } = await import('../src/services/settings.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-so-${tag}-`));
/** Not real media (probes fail, logged); a size per name so files are told apart. */
function touch(p: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x'.repeat(100 + path.basename(p).length * 7));
}
function addLib(id: string, name: string, roots: string[]) {
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', id, name, 'movies', JSON.stringify(roots), '2026-01-01');
}
const dropLib = (id: string) => db.run('DELETE FROM libraries WHERE id = ?', id);
const files = (lib: string) =>
  db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? ORDER BY m.path', lib).map((r) => path.basename(r.path)).sort();
const watched = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM user_data')!.n;
const eio = (p: string) => Object.assign(new Error(`EIO: i/o error, '${p}'`), { code: 'EIO' });

db.run("INSERT INTO users (id, username, display_name, created_at) VALUES ('so-u', 'so-u', 'so-u', '2026-01-01')");
function markWatched(lib: string, file: string) {
  const id = db.get<{ item_id: string }>('SELECT m.item_id FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? AND m.path LIKE ?', lib, `%${file}`)!.item_id;
  db.run('INSERT INTO user_data (user_id, item_id, played, play_count, position_ms) VALUES (?, ?, 1, 3, 0)', 'so-u', id);
}

type Fn = 'access' | 'readdir' | 'realpath' | 'stat' | 'lstat';
/** Replace fs.promises calls on paths under `root` (or equal to it); returns the restore function. */
function stub(root: string, names: Fn[], fn: (name: Fn, p: string, real: () => Promise<unknown>) => Promise<unknown>) {
  const orig = new Map(names.map((n) => [n, (fs.promises as any)[n]]));
  for (const n of names) {
    (fs.promises as any)[n] = function (p: any, ...rest: any[]) {
      const real = () => orig.get(n).call(this, p, ...rest);
      return String(p) === root || String(p).startsWith(root + path.sep) ? fn(n, String(p), real) : real();
    };
  }
  return () => {
    for (const n of names) (fs.promises as any)[n] = orig.get(n);
  };
}

/**
 * A NAS asleep after sleep(): the call that reaches it first answers only once it has spun up (wakeMs, longer than the
 * scan waits); by the next call it is awake. That is the trap: skipped as offline, then answering a moment later.
 */
function sleepingNas(root: string, wakeMs: number) {
  let asleep = false;
  const restore = stub(root, ['access', 'readdir', 'realpath', 'stat', 'lstat'], async (_n, _p, real) => {
    if (asleep) {
      asleep = false; // this call wakes it
      await new Promise((r) => setTimeout(r, wakeMs));
    }
    return real();
  });
  return {
    sleep: () => {
      asleep = true;
    },
    restore,
  };
}

/** rootTiming shortened for one test: 300 ms stands for the real 15 s, a 1 s wake for a NAS that takes 20-60 s. */
async function withRootTiming<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const saved = rootTiming.timeoutMs;
  rootTiming.timeoutMs = ms;
  try {
    return await fn();
  } finally {
    rootTiming.timeoutMs = saved;
  }
}

test('a share slow to wake keeps its films and watch history through a scheduled scan, which reports it', async () => {
  const local = mkRoot('local');
  const nasRoot = mkRoot('nas');
  touch(path.join(local, 'Local (1999)', 'Local (1999).mkv'));
  touch(path.join(nasRoot, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(nasRoot, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('so-wake', 'Films', [local, nasRoot]);
  const nas = sleepingNas(nasRoot, 1000);
  try {
    await scanLibrary('so-wake');
    assert.deepEqual(files('so-wake'), ['Alien (1979).mkv', 'Heat (1995).mkv', 'Local (1999).mkv']);
    markWatched('so-wake', 'Heat (1995).mkv');

    nas.sleep(); // the disks spun down overnight
    await withRootTiming(300, () => tasks.runTask('scan-libraries', undefined, { run: true }));
    assert.deepEqual(files('so-wake'), ['Alien (1979).mkv', 'Heat (1995).mkv', 'Local (1999).mkv'], 'the NAS films are kept');
    assert.equal(watched(), 1, 'and so is their watch history');
    const st = getKv<{ lastResult: string; lastError: string }>('task:scan-libraries', null as any);
    assert.equal(st.lastResult, 'error', 'Admin → Tasks shows the scan did not read everything');
    assert.ok(st.lastError.includes('Films') && st.lastError.includes(nasRoot), st.lastError);

    // Scan now while it sleeps again: the same, and the result names the folder.
    nas.sleep();
    const r = await withRootTiming(300, () => scanLibrary('so-wake'));
    assert.equal(r.complete, false);
    assert.deepEqual(r.unreadable, [path.resolve(nasRoot)]);
    assert.equal(r.error, null);
    assert.deepEqual(files('so-wake'), ['Alien (1979).mkv', 'Heat (1995).mkv', 'Local (1999).mkv']);
    assert.equal(watched(), 1);
  } finally {
    nas.restore();
    dropLib('so-wake');
  }
});

test('a poll or watcher scan of a share slow to wake keeps its films', async () => {
  const nasRoot = mkRoot('nas1');
  touch(path.join(nasRoot, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(nasRoot, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('so-poll', 'Films', [nasRoot]);
  const nas = sleepingNas(nasRoot, 1000);
  try {
    await scanLibrary('so-poll');
    markWatched('so-poll', 'Alien (1979).mkv');
    const scanned = db.get<{ last_scan_at: string }>("SELECT last_scan_at FROM libraries WHERE id = 'so-poll'")!.last_scan_at;
    touch(path.join(nasRoot, 'Brazil (1985)', 'Brazil (1985).mkv'));
    nas.sleep();
    // What a poll that saw the new folder asks for, by the time the share has dozed off again.
    const r = await withRootTiming(300, () => scanLibrary('so-poll', { paths: [path.join(nasRoot, 'Brazil (1985)')] }));
    assert.deepEqual(files('so-poll'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.equal(watched(), 1);
    assert.equal(r.complete, false, 'the poll hears the folder was not read');
    assert.deepEqual(r.unreadable, [path.resolve(nasRoot)]);
    assert.equal(db.get<{ last_scan_at: string }>("SELECT last_scan_at FROM libraries WHERE id = 'so-poll'")!.last_scan_at, scanned, 'not counted as scanned');
  } finally {
    nas.restore();
    dropLib('so-poll');
  }
});

test('a change under a library folder that does not answer does not turn into a scan of every other folder', async () => {
  const local = mkRoot('local2');
  const nasRoot = mkRoot('nas2');
  touch(path.join(local, 'Local (1999)', 'Local (1999).mkv'));
  touch(path.join(nasRoot, 'Heat (1995)', 'Heat (1995).mkv'));
  addLib('so-scope', 'Films', [local, nasRoot]);
  const restore = stub(nasRoot, ['access'], (_n, p) => Promise.reject(eio(p)));
  try {
    await scanLibrary('so-scope');
    // Only one root was readable at first: the NAS film arrives once it answers.
    restore();
    await scanLibrary('so-scope');
    assert.deepEqual(files('so-scope'), ['Heat (1995).mkv', 'Local (1999).mkv']);
    const restore2 = stub(nasRoot, ['access'], (_n, p) => Promise.reject(eio(p)));
    try {
      touch(path.join(local, 'New (2020)', 'New (2020).mkv')); // not reported yet (a watcher event is on its way)
      const r = await scanLibrary('so-scope', { paths: [path.join(nasRoot, 'Heat (1995)')] });
      assert.deepEqual(files('so-scope'), ['Heat (1995).mkv', 'Local (1999).mkv'], 'the local folder was not walked: no full scan');
      assert.deepEqual(r.unreadable, [path.resolve(nasRoot)]);
    } finally {
      restore2();
    }
  } finally {
    restore();
    dropLib('so-scope');
  }
});

test('a library folder saved with a trailing separator keeps its items when it cannot be listed for a moment', async () => {
  const root = mkRoot('slash');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  const saved = root + path.sep; // the DVR library keeps its settings text as typed
  addLib('so-slash', 'Films', [saved]);
  try {
    await scanLibrary('so-slash');
    assert.deepEqual(files('so-slash'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    // The walk's listing of the folder fails once (a share hiccup); the check after the walk lists it fine.
    let failures = 0;
    const restore = stub(root, ['readdir'], (_n, p, real) => (p === saved && failures++ === 0 ? Promise.reject(eio(p)) : real()));
    let r;
    try {
      r = await scanLibrary('so-slash');
    } finally {
      restore();
    }
    assert.equal(failures > 0, true);
    assert.deepEqual(files('so-slash'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.deepEqual(r.unreadable, [root]);
  } finally {
    dropLib('so-slash');
  }
});

test('a folder that answered and then says it is not there while the walk reads it (a share remounting) keeps its items', async () => {
  const root = mkRoot('bounce');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('so-bounce', 'Films', [root]);
  const enoent = (p: string) => Object.assign(new Error(`ENOENT: no such file or directory, scandir '${p}'`), { code: 'ENOENT' });
  /** The walk's listing of `dir` fails with ENOENT once; it lists fine again for the check after the walk. */
  const dropOnce = (dir: string) => {
    let n = 0;
    const restore = stub(dir, ['readdir'], (_n, p, real) => (p === dir && n++ === 0 ? Promise.reject(enoent(p)) : real()));
    return { restore, fired: () => n > 0 };
  };
  try {
    await scanLibrary('so-bounce');
    markWatched('so-bounce', 'Heat (1995).mkv');
    const before = watched();

    // A full scan: the library folder answered the check before the walk.
    let drop = dropOnce(root);
    let r;
    try {
      r = await scanLibrary('so-bounce');
    } finally {
      drop.restore();
    }
    assert.equal(drop.fired(), true);
    assert.deepEqual(files('so-bounce'), ['Alien (1979).mkv', 'Heat (1995).mkv'], 'not taken for "everything deleted"');
    assert.equal(watched(), before, 'and the watch history stays');
    assert.equal(r.complete, false, 'the scheduled scan names it');
    assert.deepEqual(r.missed, [root]);

    // A poll's partial scan: the changed folder answered access() just before its walk.
    const unit = path.join(root, 'Heat (1995)');
    drop = dropOnce(unit);
    try {
      r = await scanLibrary('so-bounce', { paths: [unit] });
    } finally {
      drop.restore();
    }
    assert.equal(drop.fired(), true);
    assert.deepEqual(files('so-bounce'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.deepEqual(r.missed, [unit], 'the poll scans it again');

    // Really deleted: the next scan removes it.
    fs.rmSync(unit, { recursive: true });
    r = await scanLibrary('so-bounce', { paths: [unit] });
    assert.deepEqual(files('so-bounce'), ['Alien (1979).mkv']);
    assert.equal(r.complete, true);
  } finally {
    dropLib('so-bounce');
  }
});

test('a partial scan keeps a changed folder that cannot be read for a moment; one that was deleted goes', async () => {
  const root = mkRoot('partial');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('so-partial', 'Films', [root]);
  try {
    await scanLibrary('so-partial');
    markWatched('so-partial', 'Heat (1995).mkv');
    const unit = path.join(root, 'Heat (1995)');

    // access() on the changed folder fails with an I/O error (what a poll or watcher event on it asks for).
    let restore = stub(unit, ['access'], (_n, p) => Promise.reject(eio(p)));
    let r;
    try {
      r = await scanLibrary('so-partial', { paths: [unit] });
    } finally {
      restore();
    }
    assert.deepEqual(files('so-partial'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.equal(watched(), 1);
    assert.deepEqual(r.unreadable, [unit]);
    assert.ok(recentLogLines(200).map(String).some((l) => l.includes(`Cannot read ${unit}`)), 'logged');

    // lstat (which decides whether the change is a folder) fails for a moment, but the folder can be read: it is
    // walked like any changed folder, and not taken for gone (that would also walk the library folder's own files).
    restore = stub(unit, ['lstat'], (_n, p) => Promise.reject(eio(p)));
    try {
      r = await scanLibrary('so-partial', { paths: [path.join(unit, 'Heat (1995).mkv')] });
    } finally {
      restore();
    }
    assert.deepEqual(files('so-partial'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.equal(r.complete, true);
    const scope = recentLogLines(200).map(String).filter((l) => l.includes('Scanning library "Films"')).at(-1);
    assert.ok(scope?.endsWith(`(movies): ${unit}`), scope);

    // Really deleted: its film goes.
    fs.rmSync(unit, { recursive: true });
    r = await scanLibrary('so-partial', { paths: [unit] });
    assert.deepEqual(files('so-partial'), ['Alien (1979).mkv']);
    assert.equal(r.complete, true);
  } finally {
    dropLib('so-partial');
  }
});

test('a share unmounted during the walk leaves its empty mount point: nothing is removed and the scan says so', async () => {
  const root = mkRoot('unmount');
  const away = mkRoot('unmount-away');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('so-unmount', 'Films', [root]);
  try {
    await scanLibrary('so-unmount');
    // Right after the walk lists the folder, everything in it goes (the share is unmounted).
    let listed = 0;
    const restore = stub(root, ['readdir'], async (_n, p, real) => {
      const r = await real();
      if (p === root && listed++ === 0) for (const n of fs.readdirSync(root)) fs.renameSync(path.join(root, n), path.join(away, n));
      return r;
    });
    let r;
    try {
      r = await scanLibrary('so-unmount');
    } finally {
      restore();
    }
    assert.deepEqual(files('so-unmount'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.equal(r.complete, false);
    assert.deepEqual(r.unreadable, [root]);

    // An empty folder for a library that has nothing in it yet is not a problem.
    const empty = mkRoot('empty');
    addLib('so-empty', 'Films', [empty]);
    const e = await scanLibrary('so-empty');
    assert.equal(e.complete, true);
    dropLib('so-empty');
  } finally {
    dropLib('so-unmount');
  }
});

test('a symlinked folder whose target answers with an error (a dead rclone or FUSE mount) keeps its films; a dangling link does not', async () => {
  const root = mkRoot('links');
  const remote = mkRoot('links-remote');
  touch(path.join(root, 'Local (2001)', 'Local (2001).mkv'));
  touch(path.join(remote, 'Remote (2002)', 'Remote (2002).mkv'));
  const link = path.join(root, 'Remote (2002)');
  fs.symlinkSync(path.join(remote, 'Remote (2002)'), link);
  addLib('so-links', 'Films', [root]);
  try {
    await scanLibrary('so-links');
    assert.deepEqual(files('so-links'), ['Local (2001).mkv', 'Remote (2002).mkv']);
    markWatched('so-links', 'Remote (2002).mkv');
    const before = watched();

    const restore = stub(link, ['stat'], (_n, p) => Promise.reject(eio(p)));
    let r;
    try {
      r = await scanLibrary('so-links');
    } finally {
      restore();
    }
    assert.deepEqual(files('so-links'), ['Local (2001).mkv', 'Remote (2002).mkv'], 'what is behind the link is unknown, not gone');
    assert.equal(watched(), before, 'and its watch history stays');
    assert.equal(r.complete, false, 'the scheduled scan names it');
    assert.deepEqual(r.missed, [link]);

    // The target folder was really deleted: the link points at nothing, and the film goes.
    fs.rmSync(path.join(remote, 'Remote (2002)'), { recursive: true });
    r = await scanLibrary('so-links');
    assert.deepEqual(files('so-links'), ['Local (2001).mkv']);
    assert.equal(r.complete, true);
  } finally {
    dropLib('so-links');
  }
});
