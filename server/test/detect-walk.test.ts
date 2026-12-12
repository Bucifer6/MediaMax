// Reading library folders for polls: waiting on a slow share costs no CPU, one folder slow to list is waited for, a
// share that stops answering part-way is given up on (logged, not read again while its reads still wait, and with few
// reads left waiting), a folder that a hiccup kept from being read keeps its
// last signature instead of looking changed (one that can never be read does not freeze the rest of its folder), two
// libraries on one folder share a walk, and symlinked folders are read the way the scanner reads them (without a stat
// of every linked file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { folderSignatures, rootCheck } = await import('../src/services/storage/dirwatch.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const mkRoot = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `mm-dw-${tag}-`));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** `p`, or 'still running' when it has not settled after `ms`. */
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<'still running'>((r) => setTimeout(() => r('still running'), ms).unref())]);
const cpuMs = (since: NodeJS.CpuUsage) => {
  const c = process.cpuUsage(since);
  return (c.user + c.system) / 1000;
};
const eio = (p: string) => Object.assign(new Error(`EIO: i/o error, scandir '${p}'`), { code: 'EIO' });

type Answer = number | 'hang' | Error | undefined;
/** Make fs.promises.readdir wait `ms`, never answer ('hang'), or fail, for the folders `how` picks; returns the restore. */
function stubReaddir(how: (p: string) => Answer) {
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

function showsRoot(tag: string, n: number) {
  const root = mkRoot(tag);
  for (let i = 0; i < n; i++) fs.mkdirSync(path.join(root, `Show ${i}`, 'Season 1'), { recursive: true });
  return root;
}

test('waiting on a slow folder read costs no CPU, and the signatures are those of a plain walk', async () => {
  const root = showsRoot('cpu', 5);
  const plain = await folderSignatures(root);
  const restore = stubReaddir((p) => (p === path.join(root, 'Show 3') ? 1500 : undefined));
  try {
    const c0 = process.cpuUsage();
    const t0 = Date.now();
    const sigs = await folderSignatures(root);
    const took = Date.now() - t0;
    const cpu = cpuMs(c0);
    assert.ok(took >= 1400, `the slow read was waited for (${took} ms)`);
    assert.ok(cpu < 200, `${cpu.toFixed(0)} ms of CPU while waiting ${took} ms`);
    assert.deepEqual(sigs, plain);
  } finally {
    restore();
  }
});

test('a folder read that never returns: no CPU spent, the walk gives up, and the share is not read again until it answers', async () => {
  const root = showsRoot('hang', 4);
  const plain = await folderSignatures(root);
  const stuck = path.join(root, 'Show 2');
  const late: (() => void)[] = [];
  let hang = true;
  let reads = 0;
  const orig = fs.promises.readdir;
  (fs.promises as any).readdir = function (p: any, ...rest: any[]) {
    if (String(p).startsWith(root)) reads++;
    // A share that stops answering (an NFS hard mount): the read answers only once it is back.
    if (hang && String(p) === stuck) return new Promise((r) => late.push(() => r((orig as any).call(this, p, ...rest))));
    return (orig as any).call(this, p, ...rest);
  };
  const saved = { ...rootCheck };
  rootCheck.stallMs = 1500;
  const said = () => recentLogLines(2000).filter((l) => l.includes(`Polling ${root}:`));
  try {
    const t0 = Date.now();
    const pending = folderSignatures(root);
    await sleep(100);
    const c0 = process.cpuUsage();
    await sleep(1000);
    const cpu = cpuMs(c0);
    assert.ok(cpu < 100, `${cpu.toFixed(0)} ms of CPU over 1 s while a read waited`);
    assert.equal(await within(pending, 3000), null, 'given up: no signature, so nothing looks changed');
    assert.ok(Date.now() - t0 < 2500, `gave up after the time limit (${Date.now() - t0} ms)`);

    const before = reads;
    assert.equal(await folderSignatures(root), null, 'still waiting for its last read');
    assert.equal(reads, before, 'no new read is made on the share meanwhile');
    assert.equal(said().length, 1, 'giving up is logged, once');
    assert.match(said()[0], /\[WARN\].*no folder read answered for 2 s/);

    hang = false;
    for (const answer of late) answer();
    await sleep(50);
    assert.match(said()[1] ?? '', /answered again/, 'and so is its answering again');
    assert.deepEqual(await folderSignatures(root), plain, 'read again once it answered');
  } finally {
    (fs.promises as any).readdir = orig;
    Object.assign(rootCheck, saved);
  }
});

test('a share with one folder slower to list than the root check is still read, poll after poll', async () => {
  // A big flat folder on an rclone, WebDAV or debrid mount, SMB over a VPN, a NAS spinning its disks up: the share is
  // fine, one listing just takes long. Giving up on it at the root check's limit left the share never compared again.
  const root = showsRoot('slowlist', 4);
  const plain = await folderSignatures(root);
  const restore = stubReaddir((p) => (p === path.join(root, 'Show 1') ? 800 : undefined));
  const saved = { ...rootCheck };
  rootCheck.timeoutMs = 300;
  try {
    for (const poll of [1, 2]) assert.deepEqual(await folderSignatures(root), plain, `poll ${poll}`);
  } finally {
    restore();
    Object.assign(rootCheck, saved);
  }
});

test('a walk that stalls among folders of linked folders leaves few reads waiting, not a few per folder', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  // Each call left waiting on a share that stopped answering holds a libuv thread (64 in all) until it answers.
  const root = mkRoot('linkfan');
  const store = mkRoot('linkfanstore');
  for (let i = 0; i < 8; i++) {
    fs.mkdirSync(path.join(root, `Collection ${i}`));
    for (let j = 0; j < 10; j++) {
      fs.mkdirSync(path.join(store, `F${i}-${j}`));
      fs.symlinkSync(path.join(store, `F${i}-${j}`), path.join(root, `Collection ${i}`, `Film ${j}`));
    }
  }
  const orig = fs.promises.stat;
  let waiting = 0;
  // The share stops answering once the walk reaches the links: no look at one returns.
  (fs.promises as any).stat = function (p: any, ...rest: any[]) {
    if (!String(p).startsWith(root + path.sep) || !path.basename(String(p)).startsWith('Film ')) return (orig as any).call(this, p, ...rest);
    waiting++;
    return new Promise(() => {});
  };
  const saved = { ...rootCheck };
  rootCheck.stallMs = 300;
  try {
    assert.equal(await within(folderSignatures(root), 3000), null, 'given up');
    await sleep(100);
    assert.ok(waiting >= 1 && waiting <= 4, `${waiting} looks at links left waiting`);
  } finally {
    (fs.promises as any).stat = orig;
    Object.assign(rootCheck, saved);
  }
});

test('a share hiccup while reading: no signature when the folder itself cannot be listed, the last one for a folder in it', async () => {
  const root = showsRoot('eio', 3);
  const prev = (await folderSignatures(root))!;
  assert.equal(prev.size, 4, 'the folder itself and its three shows');

  let restore = stubReaddir((p) => (p === root ? eio(p) : undefined));
  try {
    assert.equal(await folderSignatures(root, { prev }), null);
  } finally {
    restore();
  }

  // A new episode in Show 1, whose listing fails this time: Show 1 keeps its last signature, the others are read.
  const show1 = path.join(root, 'Show 1');
  fs.writeFileSync(path.join(show1, 'Season 1', 'Show 1 S01E01.mkv'), 'x');
  fs.writeFileSync(path.join(root, 'Show 0', 'Season 1', 'Show 0 S01E01.mkv'), 'x');
  restore = stubReaddir((p) => (p === path.join(show1, 'Season 1') ? eio(p) : undefined));
  try {
    const sigs = (await folderSignatures(root, { prev }))!;
    assert.deepEqual([...sigs.keys()].sort(), [...prev.keys()].sort());
    assert.equal(sigs.get(show1), prev.get(show1), 'kept as it was');
    assert.notEqual(sigs.get(path.join(root, 'Show 0')), prev.get(path.join(root, 'Show 0')), 'a readable change is still seen');
    assert.equal((await folderSignatures(root))!.has(show1), false, 'with nothing to keep, a hiccup leaves it out until it can be read');
  } finally {
    restore();
  }
  assert.notEqual((await folderSignatures(root, { prev }))!.get(show1), prev.get(show1), 'its change shows once it can be read');
});

test('a folder that can never be read (no permission, a link loop) does not freeze the rest of its show', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  const root = mkRoot('locked');
  const old = path.join(root, 'Old Show');
  fs.mkdirSync(path.join(old, 'Season 1'), { recursive: true });
  fs.mkdirSync(path.join(old, 'Extras'));
  // Two links to each other: ELOOP every time.
  fs.symlinkSync(path.join(old, 'Loop B'), path.join(old, 'Loop A'));
  fs.symlinkSync(path.join(old, 'Loop A'), path.join(old, 'Loop B'));
  // Made by another user with mode 0700 (a container running as root), or a Windows ACL on an SMB share.
  const eacces = (p: string) => Object.assign(new Error(`EACCES: permission denied, scandir '${p}'`), { code: 'EACCES' });
  const restore = stubReaddir((p) => (path.basename(p) === 'Extras' ? eacces(p) : undefined));
  let last: Map<string, string>;
  try {
    const first = (await folderSignatures(root))!;
    assert.ok(first.has(old), 'the show has a signature');
    assert.deepEqual(await folderSignatures(root, { prev: first }), first, 'the same every time');
    fs.writeFileSync(path.join(old, 'Season 1', 'Old Show S01E02.mkv'), 'x');
    last = (await folderSignatures(root, { prev: first }))!;
    assert.notEqual(last.get(old), first.get(old), 'a new episode next to the folder shows');
    const show = path.join(root, 'New Show');
    fs.mkdirSync(path.join(show, 'Season 1'), { recursive: true });
    fs.mkdirSync(path.join(show, 'Extras'));
    assert.ok((await folderSignatures(root, { prev: last }))!.has(show), 'a new show holding one is found');
  } finally {
    restore();
  }
  assert.notEqual((await folderSignatures(root, { prev: last }))!.get(old), last.get(old), 'it shows as a change once it can be read');
});

test('two callers asking for one folder at once share one walk, each with its own last signatures', async () => {
  const root = showsRoot('shared', 3);
  const plain = (await folderSignatures(root))!;
  const season = path.join(root, 'Show 1', 'Season 1');
  let rootReads = 0;
  const restore = stubReaddir((p) => {
    if (p === root) rootReads++;
    return p === root ? 200 : p === season ? eio(p) : undefined;
  });
  try {
    // Two libraries on one folder (Photos and Home videos on a camera folder): a poll asks for both at once.
    const show1 = path.join(root, 'Show 1');
    const [a, b] = await Promise.all([
      folderSignatures(root, { prev: new Map([...plain, [show1, 'a']]) }),
      folderSignatures(root, { prev: new Map([...plain, [show1, 'b']]) }),
    ]);
    assert.equal(rootReads, 1, 'one walk');
    assert.equal(a?.get(show1), 'a');
    assert.equal(b?.get(show1), 'b');
    assert.equal(a?.get(path.join(root, 'Show 2')), plain.get(path.join(root, 'Show 2')));
    assert.equal(b?.get(path.join(root, 'Show 2')), plain.get(path.join(root, 'Show 2')));
  } finally {
    restore();
  }
});

/** Count the fs.promises.stat calls, optionally making those `slow` picks take `ms`; returns the count and the restore. */
function spyStat(slow?: (p: string) => boolean, ms = 0) {
  const orig = fs.promises.stat;
  const seen = { n: 0 };
  (fs.promises as any).stat = function (p: any, ...rest: any[]) {
    seen.n++;
    const call = () => (orig as any).call(this, p, ...rest);
    return slow?.(String(p)) ? sleep(ms).then(call) : call();
  };
  return { seen, restore: () => void ((fs.promises as any).stat = orig) };
}

test('links named like media files are not asked where they lead: a library of them costs no stat per file', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  // Debrid / rclone libraries: folders of links to the files on a mount.
  const root = mkRoot('linkfiles');
  const store = mkRoot('linkstore');
  for (let s = 0; s < 3; s++) {
    const d = path.join(root, `Show ${s}`, 'Season 1');
    fs.mkdirSync(d, { recursive: true });
    for (let e = 1; e <= 50; e++) {
      const real = path.join(store, `s${s}e${e}.mkv`);
      fs.writeFileSync(real, 'x');
      fs.symlinkSync(real, path.join(d, `Show ${s} S01E${String(e).padStart(2, '0')}.mkv`));
    }
  }
  const { seen, restore } = spyStat();
  try {
    assert.equal((await folderSignatures(root))?.size, 4);
    assert.ok(seen.n <= 7, `${seen.n} stats for 7 folders holding 150 linked episodes`);
  } finally {
    restore();
  }
});

test('a folder of many linked folders on a slow mount is read: each answer counts, not only whole folders', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  const root = mkRoot('slowlinks');
  const store = mkRoot('slowstore');
  for (let i = 0; i < 60; i++) {
    fs.mkdirSync(path.join(store, `Film ${i} (2000)`));
    fs.symlinkSync(path.join(store, `Film ${i} (2000)`), path.join(root, `Film ${i} (2000)`));
  }
  // Each look at a link takes 40 ms (a FUSE mount): 2.4 s for all of them one after another, more than the time limit.
  const { restore } = spyStat((p) => p.startsWith(root + path.sep), 40);
  const saved = { ...rootCheck };
  rootCheck.stallMs = 1000;
  try {
    const sigs = await folderSignatures(root);
    assert.ok(sigs, 'not taken for a share that stopped answering: the links kept answering');
    assert.equal(sigs.size, 61);
  } finally {
    restore();
    Object.assign(rootCheck, saved);
  }
});

test('folders behind a symlink are read under the link\'s name, and links back into the tree are not followed', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, async () => {
  const root = mkRoot('sym');
  const other = mkRoot('symtarget');
  fs.mkdirSync(path.join(root, 'Real (2000)'));
  fs.mkdirSync(path.join(other, 'Heat (1995)'));
  fs.symlinkSync(other, path.join(root, 'More films'));
  fs.symlinkSync(root, path.join(root, 'Loop')); // back to the library folder
  fs.symlinkSync(other, path.join(other, 'Heat (1995)', 'Again')); // back to the linked folder
  fs.symlinkSync(path.join(root, 'Real (2000)'), path.join(other, 'Elsewhere')); // into the tree: read there already

  const sigs = (await folderSignatures(root))!;
  const linked = path.join(root, 'More films');
  assert.deepEqual([...sigs.keys()].sort(), [root, linked, path.join(root, 'Real (2000)')].sort());
  assert.deepEqual(await folderSignatures(root), sigs, 'the same every time');

  fs.mkdirSync(path.join(other, 'Alien (1979)'));
  const next = (await folderSignatures(root))!;
  assert.notEqual(next.get(linked), sigs.get(linked), 'a film added behind the link changes the link\'s folder');
  assert.equal(next.get(root), sigs.get(root));
  assert.equal(next.get(path.join(root, 'Real (2000)')), sigs.get(path.join(root, 'Real (2000)')));
});
