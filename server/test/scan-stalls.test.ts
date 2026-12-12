// A share that stops answering for good (an NFS hard mount whose server is off): calls on it never return, and each
// one holds a libuv thread. Checks of a library folder are made one at a time, and a scan gives up on such a share
// after one time limit instead of waiting for ever (or once per file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary, rootTiming } = await import('../src/services/scanner.ts');
const { pollOnce } = await import('../src/services/watcher.ts');
const { rootCheck } = await import('../src/services/storage/dirwatch.ts');
const storage = await import('../src/services/storage/storage.ts');
const tasks = await import('../src/services/tasks.ts');
const { getKv } = await import('../src/services/settings.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-ss-${tag}-`));
function touch(p: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x'.repeat(100 + path.basename(p).length * 7));
}
function addLib(id: string, roots: string[]) {
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', id, id, 'movies', JSON.stringify(roots), '2026-01-01');
}
const dropLib = (id: string) => db.run('DELETE FROM libraries WHERE id = ?', id);
const files = (lib: string) =>
  db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? ORDER BY m.path', lib).map((r) => path.basename(r.path)).sort();

type Fn = 'access' | 'readdir' | 'realpath' | 'stat' | 'lstat';
/** Make the fs.promises calls named never answer for paths `hang` picks; returns the restore function. */
function hangWhere(names: Fn[], hang: (name: Fn, p: string, args: any[]) => boolean) {
  const orig = new Map(names.map((n) => [n, (fs.promises as any)[n]]));
  for (const n of names) {
    (fs.promises as any)[n] = function (p: any, ...rest: any[]) {
      return hang(n, String(p), rest) ? new Promise(() => {}) : orig.get(n).call(this, p, ...rest);
    };
  }
  return () => {
    for (const n of names) (fs.promises as any)[n] = orig.get(n);
  };
}

/** `p`, or 'still running' when it has not settled after `ms` (what the test sees of a scan that hangs for good). */
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<'still running'>((r) => setTimeout(() => r('still running'), ms).unref())]);

async function withTimings<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const saved = [rootTiming.timeoutMs, rootCheck.timeoutMs];
  rootTiming.timeoutMs = rootCheck.timeoutMs = ms;
  try {
    return await fn();
  } finally {
    [rootTiming.timeoutMs, rootCheck.timeoutMs] = saved;
  }
}

test('a library folder that never answers gets one check at a time, however many polls and scans ask', async () => {
  const dead = mkRoot('dead');
  touch(path.join(dead, 'Heat (1995)', 'Heat (1995).mkv'));
  addLib('ss-dead', [dead]);
  await scanLibrary('ss-dead');
  storage.saveStorageSettings({ watchMode: 'poll' });
  let outstanding = 0;
  const restore = hangWhere(['access'], (_n, p) => p === dead && ++outstanding > 0);
  try {
    await withTimings(50, async () => {
      for (let i = 0; i < 5; i++) await pollOnce();
      for (let i = 0; i < 2; i++) assert.equal((await scanLibrary('ss-dead')).complete, false);
    });
    assert.equal(outstanding, 1, 'one call left waiting on the share, not one per poll and scan');
    assert.deepEqual(files('ss-dead'), ['Heat (1995).mkv']);
  } finally {
    restore();
    storage.saveStorageSettings({ watchMode: 'auto' });
    dropLib('ss-dead');
  }
});

test('the check after a scan that the folder still lists something is made one at a time too', async () => {
  const root = mkRoot('list');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  addLib('ss-list', [root]);
  await scanLibrary('ss-list');
  // The folder answers access() but its listing never comes back (the walk gives up on it after the time limit).
  let checks = 0;
  const restore = hangWhere(['readdir'], (_n, p, args) => p === root && (args[0] ? true : ++checks > 0));
  try {
    await withTimings(50, async () => {
      for (let i = 0; i < 3; i++) {
        const r = await within(scanLibrary('ss-list'), 5000);
        assert.equal(r !== 'still running' && r.complete, false);
      }
    });
    assert.equal(checks <= 1, true, `${checks} listings of the folder left waiting by the check after the walk`);
    assert.deepEqual(files('ss-list'), ['Heat (1995).mkv']);
  } finally {
    restore();
    dropLib('ss-list');
  }
});

test('a scan whose share stops answering mid-walk ends, keeps its films, and the scheduled task reports the share', async () => {
  const root = mkRoot('hung');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('ss-hung', [root]);
  await scanLibrary('ss-hung');
  // The root answers; reading the folders inside never returns.
  const restore = hangWhere(['readdir', 'realpath', 'stat'], (_n, p) => p.startsWith(root + path.sep));
  try {
    const done = await withTimings(200, () => within(tasks.runTask('scan-libraries', undefined, { run: true }), 5000));
    assert.notEqual(done, 'still running', 'the scan gave up on the share');
    assert.equal(tasks.isTaskRunning('scan-libraries'), false);
    const st = getKv<{ lastResult: string; lastError: string }>('task:scan-libraries', null as any);
    assert.equal(st.lastResult, 'error');
    assert.ok(st.lastError.includes('ss-hung'), st.lastError);
    assert.deepEqual(files('ss-hung'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
  } finally {
    restore();
    dropLib('ss-hung');
  }
});

test('a folder of files that stop answering is given up on after one time limit, not one per file', async () => {
  const root = mkRoot('many');
  const dir = path.join(root, 'Clips');
  for (let i = 0; i < 60; i++) touch(path.join(dir, `clip ${String(i).padStart(3, '0')}.mkv`));
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', 'ss-many', 'ss-many', 'videos', JSON.stringify([root]), '2026-01-01');
  await scanLibrary('ss-many');
  assert.equal(files('ss-many').length, 61);
  let stats = 0;
  const restore = hangWhere(['stat'], (_n, p) => p.startsWith(dir + path.sep) && ++stats > 0);
  try {
    const t0 = Date.now();
    const r = await withTimings(200, () => within(scanLibrary('ss-many'), 5000));
    assert.notEqual(r, 'still running');
    assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
    assert.ok(stats <= 32, `${stats} file checks left waiting`);
    assert.equal(files('ss-many').length, 61, 'nothing removed');
  } finally {
    restore();
    dropLib('ss-many');
  }
});

test('a poll or watcher scan whose changed folder never answers ends and keeps it', async () => {
  const root = mkRoot('scope');
  touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv'));
  touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv'));
  addLib('ss-scope', [root]);
  await scanLibrary('ss-scope');
  const unit = path.join(root, 'Heat (1995)');
  const restore = hangWhere(['lstat', 'access', 'realpath', 'readdir'], (_n, p) => p === unit);
  try {
    const r = await withTimings(200, () => within(scanLibrary('ss-scope', { paths: [path.join(unit, 'Heat (1995).mkv')] }), 5000));
    assert.notEqual(r, 'still running');
    assert.deepEqual(files('ss-scope'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    assert.deepEqual(r !== 'still running' && r.unreadable, [unit]);
  } finally {
    restore();
    dropLib('ss-scope');
  }
});

test('a share that stops answering after the walk, while artwork and NFOs are looked up, ends the scan with an error and keeps every film', async () => {
  const root = mkRoot('pass');
  const names = Array.from({ length: 12 }, (_, i) => `Film ${i} (${2000 + i})`);
  for (const n of names) touch(path.join(root, n, `${n}.mkv`));
  addLib('ss-pass', [root]);
  await scanLibrary('ss-pass');
  assert.equal(files('ss-pass').length, 12);
  // The walk lists folders with their file types; the lookups after it list them by name only. Those never come back.
  let listings = 0;
  const restore = hangWhere(['readdir'], (_n, p, args) => p.startsWith(root) && !args[0]?.withFileTypes && ++listings > 0);
  try {
    const t0 = Date.now();
    const done = await withTimings(200, () => within(tasks.runTask('scan-libraries', undefined, { run: true }), 5000));
    assert.notEqual(done, 'still running', 'the scan gave up on the share');
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
    const st = getKv<{ lastResult: string; lastError: string }>('task:scan-libraries', null as any);
    assert.equal(st.lastResult, 'error');
    assert.ok(st.lastError.includes('ss-pass') && st.lastError.includes('not responding'), st.lastError);
    // Four files are looked up at once, each listing its folder and the library folder; after that nothing is asked.
    assert.ok(listings <= 8, `${listings} listings left waiting`);
    assert.equal(files('ss-pass').length, 12, 'nothing removed');
  } finally {
    restore();
    dropLib('ss-pass');
  }
});

test('a poll that found many changed folders on a share that stopped answering asks about one of them, not each in turn', async () => {
  const root = mkRoot('units');
  const tops = Array.from({ length: 30 }, (_, i) => path.join(root, `Film ${i} (${2000 + i})`));
  for (const t of tops) touch(path.join(t, `${path.basename(t)}.mkv`));
  addLib('ss-units', [root]);
  await scanLibrary('ss-units');
  // These are not real video, so each scan would probe all 30 again (30 ffprobe runs): the time below is the scope
  // check's, not ffprobe's (which took over 4 s on a loaded machine). Mark them probed, as real files would be.
  db.run("UPDATE media SET probed_at = '2026-01-01T00:00:00.000Z' WHERE path LIKE ?", `${root}%`);
  // Deciding whether each change is a folder (lstat) gets no answer; each call would hold a thread for good.
  let calls = 0;
  const restore = hangWhere(['lstat'], (_n, p) => tops.includes(p) && ++calls > 0);
  try {
    const t0 = Date.now();
    const r = await withTimings(200, () => within(scanLibrary('ss-units', { paths: tops }), 5000));
    assert.notEqual(r, 'still running');
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms (30 x the time limit before)`);
    assert.equal(calls, 1, 'one call left waiting');
    assert.equal(files('ss-units').length, 30, 'nothing removed');
  } finally {
    restore();
    dropLib('ss-units');
  }
});

test('once a lookup after the walk gets no answer, the files after it are not looked up', async () => {
  const root = mkRoot('later');
  for (let i = 0; i < 12; i++) touch(path.join(root, `Film ${i} (${2000 + i})`, `Film ${i} (${2000 + i}).mkv`));
  addLib('ss-later', [root]);
  await scanLibrary('ss-later');
  // The first film folder listed never answers; the others answer slowly but within the time limit, so the scan is
  // still working through them when that listing is given up on.
  const asked = new Set<string>();
  const orig = fs.promises.readdir;
  (fs.promises as any).readdir = function (p: any, ...rest: any[]) {
    if (!String(p).startsWith(root + path.sep) || rest[0]?.withFileTypes) return (orig as any).call(this, p, ...rest);
    asked.add(String(p));
    if (asked.size === 1) return new Promise(() => {});
    return new Promise((r) => setTimeout(r, 120)).then(() => (orig as any).call(this, p, ...rest));
  };
  try {
    const r = await withTimings(200, () => within(scanLibrary('ss-later'), 5000));
    assert.ok(r !== 'still running' && r.error?.includes('not responding'), JSON.stringify(r));
    await new Promise((res) => setTimeout(res, 1000)); // what the scan's other lookups would still do
    assert.ok(asked.size <= 8, `${asked.size} of 12 film folders listed`);
    assert.equal(files('ss-later').length, 12, 'nothing removed');
  } finally {
    (fs.promises as any).readdir = orig;
    dropLib('ss-later');
  }
});
