// What a scan reports back (what it could not read, an error, files that may still be copying), and what the
// scheduled "Scan all libraries" task makes of it: an error naming what was not read and may hide media instead of a
// success, a sooner retry that backs off, nothing recorded for a run that had nothing to do, and a library on several
// disks scanned one disk at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const tasks = await import('../src/services/tasks.ts');
const storage = await import('../src/services/storage/storage.ts');
const { events } = await import('../src/services/events.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-sr-${tag}-`));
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
const lastScan = (lib: string) => db.get<{ last_scan_at: string | null }>('SELECT last_scan_at FROM libraries WHERE id = ?', lib)!.last_scan_at;
type State = { lastRunAt: string | null; lastResult: string | null; lastError: string | null; retryAt?: string };
const taskState = () => getKv<State>('task:scan-libraries', null as any);
const OLD_RUN = { lastRunAt: '2020-01-01T00:00:00.000Z', lastDurationMs: 1, lastResult: 'ok', lastError: null };

test('a scan resolves with what it read, and the files that may still be copying', async () => {
  const root = mkRoot('ok');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  const hourAgo = new Date(Date.now() - 3600_000);
  fs.utimesSync(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'), hourAgo, hourAgo);
  addLib('sr-ok', 'Films', [root]);
  try {
    const r = await scanLibrary('sr-ok');
    assert.deepEqual(r, { complete: true, unreadable: [], missed: [], error: null, recent: [path.join(root, 'Alien (1979)', 'Alien (1979).mkv')] });
    assert.deepEqual(await scanLibrary('no-such-library'), { complete: true, unreadable: [], missed: [], error: null, recent: [] });
  } finally {
    dropLib('sr-ok');
  }
});

test('a scheduled scan with a library folder missing reports an error, is tried again sooner, and leaves the library unscanned', async () => {
  const gone = path.join(mkRoot('gone'), 'share-offline');
  addLib('sr-gone', 'Offline films', [gone]);
  try {
    const r = await scanLibrary('sr-gone');
    assert.deepEqual(r.unreadable, [gone]);
    assert.equal(r.complete, false);
    assert.equal(lastScan('sr-gone'), null, 'not counted as scanned: its first real scan is still the initial one');

    setKv('task:scan-libraries', OLD_RUN);
    const before = Date.now();
    await tasks.runTask('scan-libraries', undefined, { run: true });
    const st = taskState();
    assert.equal(st.lastResult, 'error');
    assert.equal(st.lastError, `Could not read: Offline films (${gone})`);
    assert.ok(Date.parse(st.lastRunAt!) >= before - 5);
    const retry = Date.parse(st.retryAt!) - Date.now();
    assert.ok(retry > 25 * 60000 && retry <= 30 * 60000, `tried again in 30 minutes (${retry} ms)`);
    const listed = tasks.listTasks().find((t) => t.id === 'scan-libraries')!;
    assert.equal('retryAt' in listed, false, 'the retry time is not part of the API');
    assert.equal(lastScan('sr-gone'), null);

    // Back: the next run succeeds and the sooner retry is dropped.
    fs.mkdirSync(gone);
    await tasks.runTask('scan-libraries', undefined, { run: true });
    assert.equal(taskState().lastResult, 'ok');
    assert.equal(taskState().retryAt, undefined);
    assert.ok(lastScan('sr-gone'));

    // A manual run that fails reports the error but schedules no retry (the admin is watching).
    fs.rmSync(gone, { recursive: true });
    await tasks.runTask('scan-libraries');
    assert.equal(taskState().lastResult, 'error');
    assert.equal(taskState().retryAt, undefined);
  } finally {
    dropLib('sr-gone');
  }
});

test('a library folder that stays away is tried again after 30 minutes, then 1, 2 and 4 hours, then at the interval', async () => {
  const gone = path.join(mkRoot('away'), 'usb-disk');
  addLib('sr-away', 'Films', [gone]);
  setKv('task:scan-libraries', OLD_RUN);
  // Minutes from each failed run to its retry (null: none, the 6-hour interval comes first).
  const nextRetry = async () => {
    await tasks.runTask('scan-libraries', undefined, { run: true });
    const st = taskState();
    assert.equal(st.lastResult, 'error');
    return st.retryAt ? Math.round((Date.parse(st.retryAt) - Date.parse(st.lastRunAt!)) / 60000) : null;
  };
  try {
    const delays = [];
    for (let i = 0; i < 6; i++) delays.push(await nextRetry());
    assert.deepEqual(delays, [30, 60, 120, 240, null, null], 'not a full scan of every library every half hour while it is away');
    assert.equal('failures' in tasks.listTasks().find((t) => t.id === 'scan-libraries')!, false, 'not part of the API');

    // Back for a run: the next time it is away starts again at half an hour.
    fs.mkdirSync(gone);
    await tasks.runTask('scan-libraries', undefined, { run: true });
    assert.equal(taskState().lastResult, 'ok');
    fs.rmSync(gone, { recursive: true });
    assert.equal(await nextRetry(), 30);
  } finally {
    dropLib('sr-away');
  }
});

/** Make fs.promises.readdir fail with EACCES on these folders (what a server not run as root or SYSTEM gets on some). */
function denyListing(dirs: string[]) {
  const orig = fs.promises.readdir;
  const asked: string[] = [];
  (fs.promises as any).readdir = function (p: any, ...rest: any[]) {
    if (!dirs.includes(String(p))) return (orig as any).call(this, p, ...rest);
    asked.push(String(p));
    return Promise.reject(Object.assign(new Error(`EACCES: permission denied, scandir '${p}'`), { code: 'EACCES' }));
  };
  return { asked, restore: () => ((fs.promises as any).readdir = orig) };
}

test('a library at the root of a disk: its system, recycle-bin and snapshot folders are not looked into, and the scheduled scan succeeds', async () => {
  const root = mkRoot('sys');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  const sys = ['lost+found', 'System Volume Information', '@Recycle', '#snapshot'].map((n) => path.join(root, n));
  for (const d of sys) touch(path.join(d, 'Old (2001).mkv'));
  addLib('sr-sys', 'Films', [root]);
  // lost+found is root's (mode 700) on ext4 and System Volume Information is SYSTEM's on NTFS: the Linux package runs
  // as its own user, so it may not list them.
  const deny = denyListing(sys.slice(0, 2));
  storage._resetStorage();
  try {
    const r = await scanLibrary('sr-sys');
    assert.deepEqual(deny.asked, [], 'not even asked');
    assert.deepEqual(r.unreadable, []);
    assert.equal(r.complete, true);
    assert.deepEqual(files('sr-sys'), ['Heat (1995).mkv'], 'nothing from a recycle bin or a snapshot');

    setKv('task:scan-libraries', OLD_RUN);
    await tasks.runTask('scan-libraries', undefined, { run: true });
    assert.equal(taskState().lastResult, 'ok');
    assert.equal(taskState().retryAt, undefined);
    // A postponed scan run when the disk wakes is done for that disk.
    storage._queue().defer('scan-libraries');
    assert.equal(await storage.piggyback(storage.diskKeyForPath(root)), 1);
    assert.equal(storage._queue().isDeferred('scan-libraries'), false);
  } finally {
    deny.restore();
    storage._resetStorage();
    dropLib('sr-sys');
  }
});

test('a folder the server may not read is only logged while the library has nothing in it; once it hides films the scheduled scan names it', async () => {
  const root = mkRoot('deny');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  const priv = path.join(root, 'Private');
  const heat = path.join(root, 'Heat (1995)');
  fs.mkdirSync(priv);
  addLib('sr-deny', 'Films', [root]);
  let deny = denyListing([priv]);
  try {
    const r = await scanLibrary('sr-deny');
    assert.deepEqual(r.unreadable, [priv], 'kept and logged');
    assert.deepEqual(r.missed, []);
    assert.equal(r.complete, true, 'nothing the library has was missed');
    setKv('task:scan-libraries', OLD_RUN);
    await tasks.runTask('scan-libraries', undefined, { run: true });
    assert.equal(taskState().lastResult, 'ok');
    assert.equal(taskState().retryAt, undefined);
    deny.restore();

    // Heat's folder can no longer be read (its permissions changed): the film is kept, and the task names the folder.
    deny = denyListing([priv, heat]);
    const r2 = await scanLibrary('sr-deny');
    assert.deepEqual(r2.unreadable.sort(), [heat, priv]);
    assert.deepEqual(r2.missed, [heat]);
    assert.equal(r2.complete, false);
    assert.deepEqual(files('sr-deny'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    await tasks.runTask('scan-libraries', undefined, { run: true });
    assert.equal(taskState().lastResult, 'error');
    assert.equal(taskState().lastError, `Could not read: Films (${heat})`);
  } finally {
    deny.restore();
    dropLib('sr-deny');
  }
});

test('a scan that fails part-way resolves with the error, and the scheduled task reports it', async () => {
  const root = mkRoot('throws');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  addLib('sr-throws', 'Films', [root]);
  const orig = events.toAdmins;
  events.toAdmins = function (ev: any) {
    if (ev.type === 'library.scan' && ev.message === 'Fetching metadata') throw new Error('database or disk is full');
    return orig.call(this, ev);
  };
  try {
    const r = await scanLibrary('sr-throws');
    assert.equal(r.complete, false);
    assert.equal(r.error, 'database or disk is full');
    await tasks.runTask('scan-libraries', undefined, { run: true });
    assert.equal(taskState().lastResult, 'error');
    assert.equal(taskState().lastError, 'Could not read: Films (database or disk is full)');
  } finally {
    events.toAdmins = orig;
    dropLib('sr-throws');
  }
});

test('a disk-filtered run that leaves out every library records nothing', async () => {
  const root = mkRoot('none');
  addLib('sr-none', 'Films', [root]);
  storage._resetStorage();
  storage._queue().defer('scan-libraries');
  setKv('task:scan-libraries', OLD_RUN);
  try {
    const key = storage.diskKeyForPath(root);
    await tasks.runTask('scan-libraries', () => false, { run: true, filter: () => false, awakeKeys: [key] });
    assert.deepEqual(taskState(), OLD_RUN, 'not a run: the schedule and result are unchanged');
    assert.deepEqual(storage._queue().snapshot().map((e) => [e.taskId, e.doneDisks]), [['scan-libraries', []]], 'no disk marked done');
    assert.equal(lastScan('sr-none'), null);
  } finally {
    storage._resetStorage();
    dropLib('sr-none');
  }
});

test('a library with folders on two disks is scanned one disk at a time, and nothing on the other disk is removed', async () => {
  const a = mkRoot('diskA');
  const b = mkRoot('diskB');
  touch(path.join(a, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(b, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('sr-mix', 'Films', [a, b]);
  const onA = (p: string) => p === a || p.startsWith(a + path.sep);
  const onB = (p: string) => p === b || p.startsWith(b + path.sep);
  try {
    await scanLibrary('sr-mix');
    touch(path.join(a, 'Avatar (2009)', 'Avatar (2009).mkv'));
    touch(path.join(b, 'Brazil (1985)', 'Brazil (1985).mkv'));
    fs.rmSync(path.join(b, 'Alien (1979)'), { recursive: true });

    // Disk B is asleep: the run for disk A scans the library's folder on A only.
    await tasks.runTask('scan-libraries', onA);
    assert.deepEqual(files('sr-mix'), ['Alien (1979).mkv', 'Avatar (2009).mkv', 'Heat (1995).mkv'], 'A read; nothing on B touched');
    assert.equal(taskState().lastResult, 'ok', 'a folder left out on purpose is not an error');

    // B wakes up: its share of the postponed scan finds the new film and the deleted one.
    fs.rmSync(path.join(a, 'Heat (1995)'), { recursive: true });
    await tasks.runTask('scan-libraries', onB);
    assert.deepEqual(files('sr-mix'), ['Avatar (2009).mkv', 'Brazil (1985).mkv', 'Heat (1995).mkv'], 'B read; Heat on A kept until A is scanned');
    await tasks.runTask('scan-libraries', onA);
    assert.deepEqual(files('sr-mix'), ['Avatar (2009).mkv', 'Brazil (1985).mkv']);
  } finally {
    dropLib('sr-mix');
  }
});

test('scan requests made during a scan: one for every disk wins over a disk-filtered one; two disk filters add up', async () => {
  const a = mkRoot('mA');
  const b = mkRoot('mB');
  const c = mkRoot('mC');
  for (const r of [a, b, c]) touch(path.join(r, `${path.basename(r)} (2000)`, 'x (2000).mkv'));
  addLib('sr-merge', 'Films', [a, b, c]);
  const on = (root: string) => (p: string) => p === root || p.startsWith(root + path.sep);
  const orig = events.toAdmins;
  let late: (() => Promise<unknown>[]) | null = null;
  let queued: Promise<unknown>[] = [];
  let round = 0;
  events.toAdmins = function (ev: any) {
    // The first scan has walked every folder: files land on all three disks, and scans are asked for.
    if (late && ev.type === 'library.scan' && ev.message === 'Fetching metadata') {
      round++;
      for (const r of [a, b, c]) touch(path.join(r, `New ${round} (2020)`, `New ${round} (2020).mkv`));
      queued = late();
      late = null;
    }
    return orig.call(this, ev);
  };
  const count = (root: string) => db.get<{ n: number }>("SELECT COUNT(*) n FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = 'sr-merge' AND m.path LIKE ?", `${root}%`)!.n;
  try {
    late = () => [scanLibrary('sr-merge', { rootFilter: on(a) }), scanLibrary('sr-merge', { rootFilter: on(b) })];
    await scanLibrary('sr-merge');
    assert.equal(queued.length, 2);
    await queued[0];
    assert.deepEqual([count(a), count(b), count(c)], [2, 2, 1], 'the follow-up read disks A and B, not C');

    late = () => [scanLibrary('sr-merge', { rootFilter: on(a) }), scanLibrary('sr-merge')];
    await scanLibrary('sr-merge');
    await queued[0];
    assert.deepEqual([count(a), count(b), count(c)], [3, 3, 3], 'the follow-up read every disk');
  } finally {
    events.toAdmins = orig;
    dropLib('sr-merge');
  }
});

test('a postponed scan is marked done for a disk only once a run on that disk read it', async () => {
  const root = path.join(mkRoot('pig'), 'Films');
  addLib('sr-pig', 'Films', [root]);
  storage._resetStorage();
  try {
    const key = storage.diskKeyForPath(root);
    storage._queue().defer('scan-libraries');
    // The disk is awake (someone plays from it), but the library folder is not there (share not mounted yet).
    assert.equal(await storage.piggyback(key), 1);
    assert.equal(storage._queue().isDeferred('scan-libraries'), true, 'still postponed: nothing was read');
    assert.equal(taskState().lastResult, 'error');

    touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
    assert.equal(await storage.piggyback(key), 1);
    assert.equal(storage._queue().isDeferred('scan-libraries'), false, 'caught up');
    assert.deepEqual(files('sr-pig'), ['Heat (1995).mkv']);
  } finally {
    storage._resetStorage();
    dropLib('sr-pig');
  }
});

test('a postponed scan that failed for a disk is not run again each time the disk wakes: it waits 30 minutes, then an hour…', async (t) => {
  const base = mkRoot('wake');
  const healthy = path.join(base, 'Healthy');
  const films = path.join(base, 'Films');
  const gone = path.join(base, 'Old Films'); // renamed away; the library still lists it
  touch(path.join(healthy, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(films, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('sr-wake-h', 'Healthy', [healthy]);
  addLib('sr-wake-f', 'Films', [films, gone]);
  storage._resetStorage();
  // Scans of the healthy library on the same disk: each one reads a disk that disk-friendly mode wants left alone.
  let scans = 0;
  const orig = events.toAdmins;
  events.toAdmins = function (ev: any) {
    if (ev.type === 'library.scan' && ev.status === 'started' && ev.libraryId === 'sr-wake-h') scans++;
    return orig.call(this, ev);
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const later = (min: number) => t.mock.timers.tick(min * 60000);
  try {
    const key = storage.diskKeyForPath(films);
    assert.equal(storage.diskKeyForPath(healthy), key);
    assert.equal(storage.diskKeyForPath(gone), key);
    storage._queue().defer('scan-libraries');
    assert.equal(await storage.piggyback(key, true), 1, 'the disk woke: its share of the scan runs');
    assert.equal(taskState().lastResult, 'error');
    assert.equal(scans, 1);

    // Every playback start, watcher scan and 5-minute check while the disk spins tells it the disk is awake again.
    assert.equal(await storage.piggyback(key, true), 0);
    storage.noteDiskAwake(films, 0);
    await wait(300);
    later(29);
    assert.equal(await storage.piggyback(key, true), 0);
    assert.equal(scans, 1, 'no scan in the first half hour');
    later(1);
    storage.noteDiskAwake(films, 0);
    for (let i = 0; i < 750 && (scans < 2 || tasks.isTaskRunning('scan-libraries')); i++) await wait(20);
    assert.equal(scans, 2, 'after 30 minutes the next wake runs it');
    later(59);
    assert.equal(await storage.piggyback(key, true), 0);
    later(1);
    assert.equal(await storage.piggyback(key, true), 1, 'then after an hour');
    assert.equal(scans, 3);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((f) => tasks.piggybackRetryMinutes('scan-libraries', f)), [30, 60, 120, 240, 360, 360], 'at most the 6-hour interval');

    // The folder is back. A wake still waits, but an admin's "run postponed work now" doesn't, and catches the disk up.
    touch(path.join(gone, 'Brazil (1985)', 'Brazil (1985).mkv'));
    assert.equal(await storage.piggyback(key, true), 0);
    assert.equal(storage._queue().isDeferred('scan-libraries'), true, 'still to do for that disk');
    assert.equal(await storage.piggyback(key), 1);
    assert.equal(storage._queue().isDeferred('scan-libraries'), false);
    assert.deepEqual(files('sr-wake-f'), ['Alien (1979).mkv', 'Brazil (1985).mkv']);
    assert.equal(scans, 4);
  } finally {
    events.toAdmins = orig;
    storage._resetStorage();
    dropLib('sr-wake-h');
    dropLib('sr-wake-f');
  }
});
