// Polling network shares: each share is handled as soon as it has been read (a slow or stalled share holds up only
// itself), a hiccup while reading is not taken for a change while a folder nobody may read does not hide the rest,
// a share not polled for a while keeps its signatures, two libraries on one folder are both polled, new films behind a
// symlinked folder are found, and a file still being copied when it was scanned is scanned again once it is done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { scanLibrary, isScanning } = await import('../src/services/scanner.ts');
const { pollOnce, watchTiming } = await import('../src/services/watcher.ts');
const { rootCheck } = await import('../src/services/storage/dirwatch.ts');
const mountsMod = await import('../src/services/storage/mounts.ts');
const storage = await import('../src/services/storage/storage.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-dp-${tag}-`));
function touch(p: string, body = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
function addLib(id: string, roots: string[], type = 'movies') {
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', id, id, type, JSON.stringify(roots), '2026-01-01');
}
const dropLib = (id: string) => db.run('DELETE FROM libraries WHERE id = ?', id);
const files = (lib: string) =>
  db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? ORDER BY m.path', lib).map((r) => path.basename(r.path)).sort();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 10000) {
  for (const t0 = Date.now(); !cond() && Date.now() - t0 < ms;) await sleep(10);
}
/** Wait for the scan a poll started on `lib` to finish. */
async function settle(lib: string) {
  await until(() => !isScanning(lib) && !!db.get('SELECT last_scan_at FROM libraries WHERE id = ?', lib)?.last_scan_at);
}
// Folder timestamps have whole-second resolution on some file systems: make each change visible to a poll.
const bump = (dir: string) => fs.utimesSync(dir, new Date(), new Date(Date.now() + 5000));
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<'still running'>((r) => setTimeout(() => r('still running'), ms).unref())]);
/** How many scans of `lib` started since `t0` (from the log). */
const scansSince = (lib: string, t0: number) =>
  recentLogLines(2000).filter((l) => l.includes(`Scanning library "${lib}"`) && Date.parse(l.slice(0, 24)) >= t0).length;

/** Make fs.promises.readdir wait `ms` (or never answer: 'hang') for the folders `how` picks; returns the restore. */
function stubReaddir(how: (p: string) => number | 'hang' | Error | undefined) {
  const orig = fs.promises.readdir;
  (fs.promises as any).readdir = function (p: any, ...rest: any[]) {
    const a = how(String(p));
    if (a === 'hang') return new Promise(() => {});
    if (a instanceof Error) return Promise.reject(a);
    if (a) return new Promise((r) => setTimeout(r, a)).then(() => (orig as any).call(this, p, ...rest));
    return (orig as any).call(this, p, ...rest);
  };
  return () => {
    (fs.promises as any).readdir = orig;
  };
}

async function inPollMode(fn: () => Promise<void>) {
  storage.saveStorageSettings({ watchMode: 'poll' });
  try {
    await fn();
  } finally {
    storage.saveStorageSettings({ watchMode: 'auto' });
  }
}

test('a slow share does not hold up the scan of a change on another', async () => {
  const fast = mkRoot('fast');
  const slow = mkRoot('slow');
  touch(path.join(fast, 'A (2001)', 'A (2001).mkv'));
  for (let i = 0; i < 4; i++) touch(path.join(slow, `S${i} (2000)`, `S${i} (2000).mkv`));
  addLib('dp-fast', [fast]);
  addLib('dp-slow', [slow]);
  let slowMs = 0;
  const restore = stubReaddir((p) => (slowMs && p.startsWith(slow + path.sep) ? slowMs : undefined));
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-fast');
      await scanLibrary('dp-slow');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(path.join(fast, 'B (2002)', 'B (2002).mkv'));
      bump(fast);
      slowMs = 2000; // each folder on the slow share takes 2 s to list
      const t0 = Date.now();
      const done = pollOnce();
      await until(() => isScanning('dp-fast') || files('dp-fast').length === 2, 5000);
      const startedAfter = Date.now() - t0;
      assert.ok(startedAfter < 500, `the fast share's scan started ${startedAfter} ms after the poll`);
      assert.equal(await done, 1);
      await settle('dp-fast');
      assert.deepEqual(files('dp-fast'), ['A (2001).mkv', 'B (2002).mkv']);
    });
  } finally {
    restore();
    dropLib('dp-fast');
    dropLib('dp-slow');
  }
});

test('a share that stops answering part-way does not stop the polling of the others', async () => {
  const fast = mkRoot('fast2');
  const hung = mkRoot('hung');
  touch(path.join(fast, 'A (2001)', 'A (2001).mkv'));
  touch(path.join(hung, 'H (2000)', 'H (2000).mkv'));
  addLib('dp-fast2', [fast]);
  addLib('dp-hung', [hung]);
  let hang = false;
  let hungReads = 0;
  const restore = stubReaddir((p) => {
    if (!p.startsWith(hung)) return undefined;
    hungReads++;
    // The share answers its access check; a folder in it never answers (an NFS hard mount, a stalled SMB session).
    return hang && p !== hung ? 'hang' : undefined;
  });
  const saved = rootCheck.timeoutMs;
  rootCheck.timeoutMs = 300;
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-fast2');
      await scanLibrary('dp-hung');
      assert.equal(await pollOnce(), 0, 'first signatures');
      hang = true;
      touch(path.join(fast, 'B (2002)', 'B (2002).mkv'));
      bump(fast);
      assert.equal(await within(pollOnce(), 3000), 1, 'the poll ends, and found the change on the other share');
      await settle('dp-fast2');
      assert.deepEqual(files('dp-fast2'), ['A (2001).mkv', 'B (2002).mkv']);

      const reads = hungReads;
      touch(path.join(fast, 'C (2003)', 'C (2003).mkv'));
      bump(fast);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-fast2'");
      assert.equal(await within(pollOnce(), 3000), 1, 'the next poll still reads the other share');
      assert.equal(hungReads, reads, 'and leaves the stalled share alone while its read still waits');
      await settle('dp-fast2');
      assert.deepEqual(files('dp-fast2'), ['A (2001).mkv', 'B (2002).mkv', 'C (2003).mkv']);
      assert.deepEqual(files('dp-hung'), ['H (2000).mkv']);
    });
  } finally {
    restore();
    rootCheck.timeoutMs = saved;
    dropLib('dp-fast2');
    dropLib('dp-hung');
  }
});

test('a folder that cannot be listed during a poll is not taken for a change; its change is found once it can be', async () => {
  const root = mkRoot('hiccup');
  touch(path.join(root, 'Show A', 'Show A S01E01.mkv'));
  touch(path.join(root, 'Show B', 'Show B S01E01.mkv'));
  db.run('INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, ?)', 'dp-hiccup', 'dp-hiccup', 'shows', JSON.stringify([root]), '2026-01-01');
  const eio = (p: string) => Object.assign(new Error(`EIO: i/o error, scandir '${p}'`), { code: 'EIO' });
  let failing: string | null = null;
  const restore = stubReaddir((p) => (p === failing ? eio(p) : undefined));
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-hiccup');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(path.join(root, 'Show B', 'Show B S01E02.mkv'));
      bump(path.join(root, 'Show B'));
      failing = path.join(root, 'Show B');
      assert.equal(await pollOnce(), 0, 'Show B could not be listed: nothing is scanned during the hiccup');
      failing = root;
      assert.equal(await pollOnce(), 0, 'nor when the library folder itself cannot be listed');
      assert.equal(isScanning('dp-hiccup'), false);
      failing = null;
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-hiccup'");
      assert.equal(await pollOnce(), 1, 'the share is back: the change is found');
      await settle('dp-hiccup');
      assert.deepEqual(files('dp-hiccup'), ['Show A S01E01.mkv', 'Show B S01E01.mkv', 'Show B S01E02.mkv']);
    });
  } finally {
    restore();
    dropLib('dp-hiccup');
  }
});

test('a show holding a folder nobody may read: a new episode next to it, and a new show holding one, are found by a poll', async () => {
  const root = mkRoot('locked');
  touch(path.join(root, 'Old Show', 'Season 1', 'Old Show S01E01.mkv'));
  fs.mkdirSync(path.join(root, 'Old Show', 'Extras'));
  addLib('dp-locked', [root], 'shows');
  // Made by another user with mode 0700 (a container running as root), or a Windows ACL on an SMB share.
  const eacces = (p: string) => Object.assign(new Error(`EACCES: permission denied, scandir '${p}'`), { code: 'EACCES' });
  const restore = stubReaddir((p) => (path.basename(p) === 'Extras' ? eacces(p) : undefined));
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-locked');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(path.join(root, 'Old Show', 'Season 1', 'Old Show S01E02.mkv'));
      bump(path.join(root, 'Old Show', 'Season 1'));
      touch(path.join(root, 'New Show', 'Season 1', 'New Show S01E01.mkv'));
      fs.mkdirSync(path.join(root, 'New Show', 'Extras'));
      bump(root);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-locked'");
      assert.equal(await pollOnce(), 1);
      await settle('dp-locked');
      assert.deepEqual(files('dp-locked'), ['New Show S01E01.mkv', 'Old Show S01E01.mkv', 'Old Show S01E02.mkv']);
    });
  } finally {
    restore();
    dropLib('dp-locked');
  }
});

test('two libraries on one folder (Photos and Home videos) are both polled: a new video is found', async () => {
  const root = mkRoot('camera');
  touch(path.join(root, '2026-01', 'IMG_0001.jpg'));
  touch(path.join(root, '2026-01', 'VID_0001.mp4'));
  addLib('dp-photos', [root], 'photos');
  addLib('dp-videos', [root], 'videos');
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-photos');
      await scanLibrary('dp-videos');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(path.join(root, '2026-02', 'VID_0002.mp4'));
      bump(root);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id IN ('dp-photos', 'dp-videos')");
      assert.equal(await pollOnce(), 2, 'both libraries saw the change');
      await settle('dp-photos');
      await settle('dp-videos');
      assert.deepEqual(files('dp-videos'), ['VID_0001.mp4', 'VID_0002.mp4']);
      assert.deepEqual(files('dp-photos'), ['IMG_0001.jpg']);
    });
  } finally {
    dropLib('dp-photos');
    dropLib('dp-videos');
  }
});

test('a share not polled for a while (taken for a local folder) keeps its signatures: what changed meanwhile is found', async () => {
  const share = mkRoot('share');
  const other = mkRoot('other');
  touch(path.join(share, 'A (2001)', 'A (2001).mkv'));
  touch(path.join(other, 'O (2000)', 'O (2000).mkv'));
  addLib('dp-share', [share]);
  addLib('dp-other', [other]);
  const entry = (mountPoint: string, fsType: string) => ({ id: 9000 + mountPoint.length, parent: 1, dev: '0:99', root: '/', mountPoint, fsType, source: '//nas/x' });
  const system = mountsMod.mounts();
  try {
    await scanLibrary('dp-share');
    await scanLibrary('dp-other');
    // Auto mode polls network shares only.
    mountsMod._setMounts([...system, entry(share, 'cifs'), entry(other, 'cifs')]);
    assert.equal(await pollOnce(), 0, 'first signatures');
    // The share is not mounted yet when the server starts (its folder looks local): it is not polled meanwhile.
    mountsMod._setMounts([...system, entry(other, 'cifs')]);
    touch(path.join(share, 'B (2002)', 'B (2002).mkv'));
    bump(share);
    assert.equal(await pollOnce(), 0, 'only the other share is polled');
    mountsMod._setMounts([...system, entry(share, 'cifs'), entry(other, 'cifs')]);
    db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-share'");
    assert.equal(await pollOnce(), 1, 'compared with the signatures from before');
    await settle('dp-share');
    assert.deepEqual(files('dp-share'), ['A (2001).mkv', 'B (2002).mkv']);
  } finally {
    mountsMod._setMounts(null);
    dropLib('dp-share');
    dropLib('dp-other');
  }
});

test('a film added inside a symlinked folder is found by a poll', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  const root = mkRoot('sym');
  const target = mkRoot('symtarget');
  touch(path.join(target, 'Heat (1995)', 'Heat (1995).mkv'));
  fs.symlinkSync(target, path.join(root, 'More films'));
  fs.symlinkSync(root, path.join(root, 'Loop')); // a link back up the tree: not walked again
  addLib('dp-sym', [root]);
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-sym');
      assert.deepEqual(files('dp-sym'), ['Heat (1995).mkv']);
      assert.equal(await pollOnce(), 0, 'first signatures');
      assert.equal(await pollOnce(), 0, 'the same every time');
      touch(path.join(target, 'Alien (1979)', 'Alien (1979).mkv'));
      bump(target);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-sym'");
      assert.equal(await pollOnce(), 1);
      await settle('dp-sym');
      assert.deepEqual(files('dp-sym'), ['Alien (1979).mkv', 'Heat (1995).mkv']);
    });
  } finally {
    dropLib('dp-sym');
  }
});

test('a file still being copied when a poll scanned it is scanned again once, when the copy is done, then left alone', async () => {
  const root = mkRoot('copy');
  touch(path.join(root, 'Alpha (2001)', 'Alpha (2001).mkv'));
  addLib('dp-copy', [root]);
  const saved = { ...watchTiming };
  watchTiming.settleMs = 300;
  const f = path.join(root, 'Epsilon (2005)', 'Epsilon (2005).mkv');
  const size = () => db.get<{ size: number }>('SELECT size FROM media WHERE path = ?', f)?.size;
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-copy');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(f, 'partial');
      bump(root);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-copy'");
      assert.equal(await pollOnce(), 1);
      await settle('dp-copy');
      assert.equal(size(), 7, 'the poll caught the copy part-way');
      // The copy goes on for five looks (a growing file changes no folder signature), then finishes.
      const t0 = Date.now();
      const writer = setInterval(() => fs.appendFileSync(f, 'x'.repeat(10000)), 50);
      await sleep(5 * watchTiming.settleMs);
      clearInterval(writer);
      const full = fs.statSync(f).size;
      await until(() => size() === full, 5000);
      assert.equal(size(), full, 'scanned again without another poll');
      await until(() => !isScanning('dp-copy'));
      await sleep(4 * watchTiming.settleMs);
      assert.equal(scansSince('dp-copy', t0), 1, 'once, when the copy was done: not at every look while it went on');
    });
  } finally {
    Object.assign(watchTiming, saved);
    dropLib('dp-copy');
  }
});

test('a share that goes away while a copied file is followed is scanned once, not at every look for an hour', async () => {
  const root = mkRoot('gone');
  touch(path.join(root, 'Alpha (2001)', 'Alpha (2001).mkv'));
  addLib('dp-gone', [root]);
  const saved = { ...watchTiming };
  watchTiming.settleMs = 100;
  const away = `${root}-away`;
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-gone');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(path.join(root, 'Beta (2002)', 'Beta (2002).mkv'), 'partial');
      bump(root);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-gone'");
      assert.equal(await pollOnce(), 1);
      await settle('dp-gone');
      // The share drops (a USB disk unplugged, a NAS turned off) while the new file is followed. A scan keeps what a
      // missing library folder held, so the file looked changed at every look.
      const t0 = Date.now();
      fs.renameSync(root, away);
      await sleep(10 * watchTiming.settleMs);
      await until(() => !isScanning('dp-gone'));
      assert.ok(scansSince('dp-gone', t0) <= 1, `${scansSince('dp-gone', t0)} scans in ${10 * watchTiming.settleMs} ms`);
    });
  } finally {
    if (fs.existsSync(away)) fs.renameSync(away, root);
    Object.assign(watchTiming, saved);
    dropLib('dp-gone');
  }
});

test('a copied file whose follow-up look gets no answer in time is looked at again, and scanned once the copy is done', async () => {
  const root = mkRoot('noanswer');
  touch(path.join(root, 'Alpha (2001)', 'Alpha (2001).mkv'));
  addLib('dp-noanswer', [root]);
  const saved = { ...watchTiming };
  const savedLimit = rootCheck.timeoutMs;
  watchTiming.settleMs = 200;
  const f = path.join(root, 'Beta (2002)', 'Beta (2002).mkv');
  const size = () => db.get<{ size: number }>('SELECT size FROM media WHERE path = ?', f)?.size;
  const orig = fs.promises.stat;
  let slow = false;
  // The share is slow to answer the follow-up look once (longer than the time limit).
  (fs.promises as any).stat = function (p: any, ...rest: any[]) {
    const call = () => (orig as any).call(this, p, ...rest);
    if (!slow || String(p) !== f) return call();
    slow = false;
    return sleep(1000).then(call);
  };
  try {
    await inPollMode(async () => {
      await scanLibrary('dp-noanswer');
      assert.equal(await pollOnce(), 0, 'first signatures');
      touch(f, 'partial');
      bump(root);
      db.run("UPDATE libraries SET last_scan_at = NULL WHERE id = 'dp-noanswer'");
      assert.equal(await pollOnce(), 1);
      await settle('dp-noanswer');
      assert.equal(size(), 7, 'the poll caught the copy part-way');
      rootCheck.timeoutMs = 100;
      slow = true;
      fs.appendFileSync(f, 'x'.repeat(100000)); // the copy finishes: no folder signature changes
      await until(() => size() === 100007, 5000);
      assert.equal(size(), 100007, 'not given up on after the look that got no answer');
    });
  } finally {
    (fs.promises as any).stat = orig;
    rootCheck.timeoutMs = savedLimit;
    Object.assign(watchTiming, saved);
    dropLib('dp-noanswer');
  }
});
