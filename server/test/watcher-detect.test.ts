// Detect new files: polled network shares find new media within minutes and scan only what changed; a library folder
// that could not be watched at start-up (share offline, drive not mounted yet) is watched once it comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary, isScanning } = await import('../src/services/scanner.ts');
const { pollOnce, syncWatchers, watchInfo, watchTiming, _restartPolling } = await import('../src/services/watcher.ts');
const storage = await import('../src/services/storage/storage.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-wd-${tag}-`));
function touch(p: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
}
function addLib(id: string, type: string, roots: string[]) {
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', id, id, type, JSON.stringify(roots), '2026-01-01');
}
const files = (lib: string) =>
  db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? ORDER BY m.path', lib).map((r) => path.basename(r.path));
async function until(cond: () => boolean, ms = 10000) {
  for (const t0 = Date.now(); !cond() && Date.now() - t0 < ms;) await new Promise((r) => setTimeout(r, 25));
}
/** Wait for the scan a poll or watcher started on `lib` to finish. */
async function settle(lib: string) {
  await until(() => !isScanning(lib) && !!db.get('SELECT last_scan_at FROM libraries WHERE id = ?', lib)?.last_scan_at);
}
// Folder timestamps have whole-second resolution on some file systems: make each change visible to a poll.
const bump = (dir: string) => fs.utimesSync(dir, new Date(), new Date(Date.now() + 5000));

test('network shares are polled every 15 minutes unless set otherwise, and as often as every 5', () => {
  assert.equal(storage.getStorageSettings().pollIntervalMinutes, 15);
  assert.equal(storage.saveStorageSettings({ pollIntervalMinutes: 5 }).pollIntervalMinutes, 5);
  assert.equal(storage.saveStorageSettings({ pollIntervalMinutes: 1 }).pollIntervalMinutes, 5);
  assert.equal(storage.saveStorageSettings({ pollIntervalMinutes: 360 }).pollIntervalMinutes, 360, 'a saved choice is kept');
  storage.saveStorageSettings({ pollIntervalMinutes: 15 });
});

test('a poll that finds new media scans only the folders that changed', async () => {
  storage.saveStorageSettings({ watchMode: 'poll' });
    const root = mkRoot('poll');
    touch(path.join(root, 'Show A', 'Season 1', 'Show A S01E01.mkv'));
    touch(path.join(root, 'Show B', 'Show B S01E01.mkv'));
    touch(path.join(root, 'Show U', 'Show U S01E01.mkv'));
    addLib('wd-poll', 'shows', [root]);
    try {
      await scanLibrary('wd-poll');
      const showB = new Date('2026-01-01T00:00:00Z');
      fs.utimesSync(path.join(root, 'Show B'), showB, showB);
      assert.equal(await pollOnce(), 0, 'first signatures');
      assert.equal(await pollOnce(), 0, 'nothing changed');

      // A new episode deep inside a show, a new show, and a new file in Show B with its folder mtime preserved (SMB/NAS).
      touch(path.join(root, 'Show A', 'Season 1', 'Show A S01E02.mkv'));
      bump(path.join(root, 'Show A', 'Season 1'));
      touch(path.join(root, 'Show C', 'Show C S01E01.mkv'));
      bump(root);
      touch(path.join(root, 'Show B', 'Show B S01E02.mkv'));
      fs.utimesSync(path.join(root, 'Show B'), showB, showB);
      // Show U is untouched: make its existing file unreadable only in spirit by checking its mtime/file list stays intact.
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'wd-poll'");
      assert.equal(await pollOnce(), 1);
      await settle('wd-poll');
      assert.deepEqual(files('wd-poll'), ['Show A S01E01.mkv', 'Show A S01E02.mkv', 'Show B S01E01.mkv', 'Show B S01E02.mkv', 'Show C S01E01.mkv', 'Show U S01E01.mkv']);

      // A file straight into the library folder, and a removed show.
      touch(path.join(root, 'Loose S01E01.mkv'));
      fs.rmSync(path.join(root, 'Show C'), { recursive: true });
      bump(root);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'wd-poll'");
      assert.equal(await pollOnce(), 1);
      await settle('wd-poll');
      assert.deepEqual(files('wd-poll'), ['Loose S01E01.mkv', 'Show A S01E01.mkv', 'Show A S01E02.mkv', 'Show B S01E01.mkv', 'Show B S01E02.mkv', 'Show U S01E01.mkv']);
  } finally {
    storage.saveStorageSettings({ watchMode: 'auto' });
    db.run("DELETE FROM libraries WHERE id = 'wd-poll'");
  }
});

test('media added while the server was restarting is found by the first poll after it', async () => {
  storage.saveStorageSettings({ watchMode: 'poll' });
  const root = mkRoot('restart');
  touch(path.join(root, 'Show A', 'Show A S01E01.mkv'));
  addLib('wd-restart', 'shows', [root]);
  try {
    await scanLibrary('wd-restart');
    assert.equal(await pollOnce(), 0, 'first signatures');
    _restartPolling();
    touch(path.join(root, 'Show D', 'Show D S01E01.mkv'));
    bump(root);
    db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'wd-restart'");
    assert.equal(await pollOnce(), 1, 'the signatures from before the restart are compared');
    await settle('wd-restart');
    assert.deepEqual(files('wd-restart'), ['Show A S01E01.mkv', 'Show D S01E01.mkv']);

    // Signatures stored in another mode are not compared (those folders may not have been polled then): the first
    // poll takes new ones, and the next one finds changes again.
    const stored = getKv<{ mode: string; roots: Record<string, unknown> }>('watch:pollSignatures', { mode: '', roots: {} });
    assert.ok(stored.roots[`wd-restart|${root}`], 'kept in the settings table');
    setKv('watch:pollSignatures', { ...stored, mode: 'native' });
    _restartPolling();
    touch(path.join(root, 'Show E', 'Show E S01E01.mkv'));
    bump(root);
    assert.equal(await pollOnce(), 0, 'signatures from another mode are not compared');
    touch(path.join(root, 'Show F', 'Show F S01E01.mkv'));
    fs.utimesSync(root, new Date(), new Date(Date.now() + 10000));
    db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'wd-restart'");
    assert.equal(await pollOnce(), 1);
    await settle('wd-restart');
    // Show E was already there when this mode's signatures were taken: the scheduled scan finds it, not a poll.
    assert.deepEqual(files('wd-restart'), ['Show A S01E01.mkv', 'Show D S01E01.mkv', 'Show F S01E01.mkv']);
  } finally {
    storage.saveStorageSettings({ watchMode: 'auto' });
    db.run("DELETE FROM libraries WHERE id = 'wd-restart'");
  }
});

test('a library folder that was not there at start-up is watched once it appears, and what was added meanwhile is found', async () => {
  const saved = { ...watchTiming };
  watchTiming.settleMs = 20;
  watchTiming.retryMs = 0;
  const root = path.join(mkRoot('late'), 'Movies'); // not there yet (share offline, drive not mounted)
  addLib('wd-late', 'movies', [root]);
  try {
    syncWatchers();
    await until(() => !!watchInfo('wd-late').error);
    await new Promise((r) => setTimeout(r, 100)); // the first attempt finishes (the scheduler retries a minute later)
    assert.equal(watchInfo('wd-late').directories, 0);

    touch(path.join(root, 'Heat (1995)', 'Heat (1995).mkv')); // the folder comes back, with a film added while it was gone
    syncWatchers(); // the scheduler's next minute
    await until(() => watchInfo('wd-late').directories >= 2);
    assert.equal(watchInfo('wd-late').error, null);
    await until(() => files('wd-late').length === 1);
    assert.deepEqual(files('wd-late'), ['Heat (1995).mkv']);
    await settle('wd-late');

    touch(path.join(root, 'Alien (1979)', 'Alien (1979).mkv')); // and later additions are seen as they happen
    await until(() => files('wd-late').length === 2);
    assert.deepEqual(files('wd-late'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
  } finally {
    Object.assign(watchTiming, saved);
    db.run("DELETE FROM libraries WHERE id = 'wd-late'");
    syncWatchers();
  }
});
