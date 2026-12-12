// A poll takes a changed folder as indexed only once the scan it started says it read it. A share that drops between
// the poll and its scan, a file that could not be read, a share too slow at scan time or a restart part-way used to
// lose the change until the next full scheduled scan (hours away, or never with scheduled scans off).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary, isScanning, rootTiming } = await import('../src/services/scanner.ts');
const { pollOnce, _restartPolling } = await import('../src/services/watcher.ts');
const storage = await import('../src/services/storage/storage.ts');
const { getKv } = await import('../src/services/settings.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-dc-${tag}-`));
function touch(p: string) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
}
function addLib(id: string, root: string) {
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', id, id, 'movies', JSON.stringify([root]), '2026-01-01');
}
const files = (lib: string) =>
  db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? ORDER BY m.path', lib).map((r) => path.basename(r.path)).sort();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 10000) {
  for (const t0 = Date.now(); !cond() && Date.now() - t0 < ms;) await sleep(10);
}
const bump = (dir: string) => fs.utimesSync(dir, new Date(), new Date(Date.now() + 5000));
const eio = (p: string) => Object.assign(new Error(`EIO: i/o error, '${p}'`), { code: 'EIO' });
/** The signature stored for one folder of a polled library folder (what a restart starts from). */
const stored = (lib: string, root: string, unit: string) => getKv<{ roots: Record<string, Record<string, string>> }>('watch:pollSignatures', { roots: {} }).roots[`${lib}|${root}`]?.[unit];

type Fn = 'access' | 'readdir' | 'stat';
/** Wrap fs.promises.<name>: `how` may answer for a call (a promise), or return undefined to let it through. */
function wrap(name: Fn, how: (p: string, call: () => Promise<unknown>) => Promise<unknown> | undefined) {
  const orig = (fs.promises as any)[name];
  (fs.promises as any)[name] = function (p: any, ...rest: any[]) {
    const call = () => orig.call(this, p, ...rest);
    return how(String(p), call) ?? call();
  };
  return () => {
    (fs.promises as any)[name] = orig;
  };
}

/** A library in poll mode with one film and its first poll signatures; `fn` runs with it. */
async function polledLibrary(id: string, fn: (root: string) => Promise<void>) {
  storage.saveStorageSettings({ watchMode: 'poll' });
  const root = mkRoot(id);
  touch(path.join(root, 'Alpha (2001)', 'Alpha (2001).mkv'));
  addLib(id, root);
  try {
    await scanLibrary(id);
    assert.equal(await pollOnce(), 0, 'first signatures');
    await fn(root);
  } finally {
    storage.saveStorageSettings({ watchMode: 'auto' });
    // Not under a scan the last poll started: it would fail part-way (FOREIGN KEY).
    await until(() => !isScanning(id));
    db.run('DELETE FROM libraries WHERE id = ?', id);
  }
}

test('a share that drops between the poll and its scan: the next poll scans the change again', async () => {
  await polledLibrary('dc-drop', async (root) => {
    touch(path.join(root, 'Beta (2002)', 'Beta (2002).mkv'));
    bump(root);
    // The share drops right after the poll read the library folder: the scan finds it unreachable.
    let down = false;
    const restoreList = wrap('readdir', (p) => {
      if (p === root) down = true;
      return undefined;
    });
    const restoreAccess = wrap('access', (p) => (down && p === root ? Promise.reject(eio(p)) : undefined));
    try {
      assert.equal(await pollOnce(), 1);
      await until(() => !isScanning('dc-drop'));
    } finally {
      restoreList();
      restoreAccess();
    }
    assert.deepEqual(files('dc-drop'), ['Alpha (2001).mkv'], 'nothing read, nothing removed');
    assert.equal(await pollOnce(), 1, 'the share is back: scanned again');
    await until(() => files('dc-drop').length === 2);
    assert.deepEqual(files('dc-drop'), ['Alpha (2001).mkv', 'Beta (2002).mkv']);
    await until(() => !isScanning('dc-drop'));
    assert.equal(await pollOnce(), 0, 'and then taken as indexed');
  });
});

test('a new file the poll\'s scan could not read is scanned again by the next poll', async () => {
  await polledLibrary('dc-eio', async (root) => {
    const newFile = path.join(root, 'Gamma (2003)', 'Gamma (2003).mkv');
    touch(newFile);
    bump(root);
    let flaky = true;
    const restore = wrap('stat', (p) => (flaky && p === newFile ? Promise.reject(eio(p)) : undefined));
    try {
      assert.equal(await pollOnce(), 1);
      await until(() => !isScanning('dc-eio'));
      assert.deepEqual(files('dc-eio'), ['Alpha (2001).mkv']);
      flaky = false;
      assert.equal(await pollOnce(), 1);
      await until(() => files('dc-eio').length === 2);
      assert.deepEqual(files('dc-eio'), ['Alpha (2001).mkv', 'Gamma (2003).mkv']);
    } finally {
      restore();
    }
  });
});

test('a share too slow to answer the poll\'s scan in time: the next poll scans the change again', async () => {
  const saved = rootTiming.timeoutMs;
  rootTiming.timeoutMs = 100;
  try {
    await polledLibrary('dc-slow', async (root) => {
      touch(path.join(root, 'Delta (2004)', 'Delta (2004).mkv'));
      bump(root);
      let slow = false;
      const restoreList = wrap('readdir', (p) => {
        if (p === root) slow = true;
        return undefined;
      });
      const restoreAccess = wrap('access', (p, call) => (slow && p === root ? sleep(400).then(call) : undefined));
      try {
        assert.equal(await pollOnce(), 1);
        await until(() => !isScanning('dc-slow'));
      } finally {
        restoreList();
        restoreAccess();
      }
      assert.deepEqual(files('dc-slow'), ['Alpha (2001).mkv']);
      await sleep(400); // the slow check answers
      assert.equal(await pollOnce(), 1);
      await until(() => files('dc-slow').length === 2);
      assert.deepEqual(files('dc-slow'), ['Alpha (2001).mkv', 'Delta (2004).mkv']);
    });
  } finally {
    rootTiming.timeoutMs = saved;
  }
});

test('a folder that can never be read is scanned by three polls, then left to scheduled scans', async () => {
  await polledLibrary('dc-bad', async (root) => {
    const bad = path.join(root, 'Bad (2005)', 'Bad (2005).mkv');
    touch(bad);
    bump(root);
    const restore = wrap('stat', (p) => (p === bad ? Promise.reject(eio(p)) : undefined));
    try {
      const polls: number[] = [];
      for (let i = 0; i < 4; i++) {
        polls.push(await pollOnce());
        await until(() => !isScanning('dc-bad'));
      }
      assert.deepEqual(polls, [1, 1, 1, 0]);
      const warned = recentLogLines(500).map(String).filter((l) => l.includes(path.join(root, 'Bad (2005)')) && l.includes('scans in a row'));
      assert.equal(warned.length, 1, 'said once');
    } finally {
      restore();
    }
  });
});

test('a restart while the poll\'s scan runs: the change is scanned again after it', async () => {
  await polledLibrary('dc-restart', async (root) => {
    const unit = path.join(root, 'Eta (2006)');
    touch(path.join(unit, 'Eta (2006).mkv'));
    bump(root);
    const restore = wrap('stat', (p, call) => (p.startsWith(unit + path.sep) ? sleep(300).then(call) : undefined));
    try {
      assert.equal(await pollOnce(), 1);
      assert.equal(isScanning('dc-restart'), true);
      assert.equal(stored('dc-restart', root, unit), '', 'kept as not yet indexed while the scan runs');
      _restartPolling(); // the server restarts (an update): the scan it started is lost
      await until(() => !isScanning('dc-restart'));
    } finally {
      restore();
    }
    assert.equal(stored('dc-restart', root, unit), '', 'a scan from before the restart confirms nothing');
    assert.equal(await pollOnce(), 1, 'the first poll after the restart scans it again');
  });
});

test('a poll while the scan of a change still runs does not ask for it again; a change made meanwhile is found after', async () => {
  await polledLibrary('dc-busy', async (root) => {
    const unit = path.join(root, 'Theta (2007)');
    touch(path.join(unit, 'Theta (2007).mkv'));
    bump(root);
    const restore = wrap('stat', (p, call) => (p.startsWith(unit + path.sep) ? sleep(300).then(call) : undefined));
    try {
      assert.equal(await pollOnce(), 1);
      touch(path.join(unit, 'Theta (2007) - Part 2.mkv'));
      bump(unit);
      assert.equal(await pollOnce(), 0, 'its scan is still running');
      await until(() => !isScanning('dc-busy'));
    } finally {
      restore();
    }
    assert.equal(await pollOnce(), 1, 'what changed while it ran is scanned now');
    await until(() => files('dc-busy').length === 3);
    assert.deepEqual(files('dc-busy'), ['Alpha (2001).mkv', 'Theta (2007) - Part 2.mkv', 'Theta (2007).mkv']);
  });
});
