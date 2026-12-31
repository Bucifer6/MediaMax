import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { builtPage, bundle, withVersion } from '../../scripts/lib/sea.mjs';
import { DB_FILE, LEGACY_DB_FILES } from '../src/config.ts';
import { until } from './film-fake.ts';
import { entryOf, ffmpeg, modules, newHome, program, start, VERSION, type Home } from './worker-app.ts';

/* Vibe Worker can only be a worker, whatever it is started with: on a PC with a Vibe server it leaves that one's folder, database and port alone. */

/** Everything that is in a folder: its folders, and its files with what is in them. */
const contents = (folder: string) =>
  fs.readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort().map((name) => {
    const file = path.join(folder, name);
    return fs.statSync(file).isDirectory() ? `${name}/` : `${name} ${crypto.hash('sha256', fs.readFileSync(file))}`;
  });

/** The data folder of a Vibe server on that PC. */
function serversFolder({ home }: Home) {
  const folder = path.join(home, 'a server');
  fs.mkdirSync(folder);
  const db = new DatabaseSync(path.join(folder, DB_FILE));
  db.exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT); INSERT INTO kv VALUES ('mine', '1')");
  db.close();
  return folder;
}

/** Somebody listens at this port of this computer. */
const listens = (port: number) => new Promise<boolean>((resolve) => {
  const s = net.connect(port, '127.0.0.1');
  s.on('connect', () => resolve(true)).on('error', () => resolve(false)).on('close', () => s.destroy());
  s.on('connect', () => s.destroy());
});
async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  assert.ok(await listens(port), 'a port that is listened at is seen');
  server.close();
  await once(server, 'close');
  return port;
}

/** What a server on the same PC may have set for the whole computer. */
const serversSettings = (folder: string, ports: number[]) => ({ VIBE_DATA: folder, Vibe_Db: path.join(folder, DB_FILE), VIBE_PORT: `${ports[0]}`, PORT: `${ports[1]}`, VIBE_FFMPEG: path.join(folder, 'another-ffmpeg') });

test('whatever it is started with, it is a worker, in folders of its own', async (t) => {
  for (const args of [[], ['serve'], ['--vibe-child=beat-this'], ['worker', '--server', 'http://127.0.0.1:1', '--key', 'vw_x', '--data', 'HERE']]) {
    await t.test(args.join(' ') || 'nothing', async () => {
      const home = newHome();
      const folder = serversFolder(home);
      const ports = [await freePort(), await freePort()];
      const [before, usual] = [contents(folder), await listens(8484)];
      const worker = start(home, args.map((a) => a.replace('HERE', folder)), { env: serversSettings(folder, ports) });
      await worker.isUp();
      assert.deepEqual(contents(folder), before, "the server's folder is as it was");
      assert.deepEqual([await listens(8484), await listens(ports[0]), await listens(ports[1])], [usual, false, false], "it listens at none of the server's ports");
      const its = fs.readdirSync(home.settings);
      assert.ok(its.includes('worker.db') && !its.includes(DB_FILE), `its database is worker.db: ${its}`);
      // (What it says is in its log a moment later.)
      await until('its log lies in the page folder', () => fs.readFileSync(path.join(home.logs, 'vibe.log'), 'utf8').includes(`Vibe Worker ${VERSION}`));
      assert.ok(!its.includes('logs'), 'and only there');
      assert.ok(!worker.said().includes('is missing'), 'its FFmpeg is the one beside it');
      await worker.kill();
      assert.deepEqual(contents(folder), before, "the server's folder is as it was, also at its end");
    });
  }
});

test("control: the server's own program does go there", async () => {
  const home = newHome();
  const folder = serversFolder(home);
  const goesThere = async (entry: string, args: string[], env: Record<string, string>) => {
    const file = path.join(home.home, 'other.cjs');
    await bundle(file, { entry: entryOf(entry), version: VERSION });
    const before = contents(folder);
    const other = start(home, args, { file, env });
    await other.exitCode();
    assert.ok(contents(folder).length > before.length, `${entry} ${args}: ${other.said()}`);
    for (const made of ['assets', 'cache', 'logs', 'transcodes']) fs.rmSync(path.join(folder, made), { recursive: true });
  };
  await goesThere('worker/main.ts', [], { VIBE_DATA: folder });
  // (Without a server's address it ends again at once.)
  await goesThere('index.ts', ['worker', '--data', folder], {});
});

test("a worker by command keeps log, database and films in its own folder, also when the server's places are set for the whole computer", async () => {
  const home = newHome();
  const file = path.join(home.home, 'vibe.cjs');
  await bundle(file, { entry: entryOf('index.ts'), version: VERSION });
  for (const prefix of ['VIBE', 'KINORA', 'MEDIAMAX']) {
    const [its, servers] = ['its own', "the server's logs"].map((name) => path.join(home.home, `${prefix} ${name}`));
    // (Without a server's address it ends again at once.)
    const places = { [`${prefix}_LOG_DIR`]: servers, [`${prefix}_DB`]: path.join(servers, DB_FILE), [`${prefix}_TRANSCODE_DIR`]: path.join(servers, 'films') };
    const worker = start(home, ['worker', '--data', its], { file, env: places });
    await worker.exitCode();
    const own = ['logs', DB_FILE, 'transcodes'].map((name) => fs.existsSync(path.join(its, name)));
    assert.deepEqual([own, fs.existsSync(servers)], [[true, true, true], false], `${prefix}: ${worker.said()}`);
  }
});

test('it says how it runs, and more of itself when test.json asks for that', async () => {
  const home = newHome();
  fs.writeFileSync(path.join(home.settings, 'test.json'), 'null');
  const plain = start(home);
  await plain.isUp();
  assert.match(plain.said(), /in the background/);
  assert.doesNotMatch(plain.said(), /\[DEBUG\]/);
  await plain.kill();
  fs.writeFileSync(path.join(home.settings, 'test.json'), '{ "debug": true }');
  const tray = start(home, ['--more', '--tray']);
  await until('it says more', () => /\[DEBUG\]/.test(tray.said()), 30_000);
  await tray.isUp();
  assert.match(tray.said(), /in the tray/);
  await tray.kill();
});

test('as a tray app it ends when its input ends, and leaves its folder to the next one; in the background nothing holds an input', async () => {
  const home = newHome();
  const background = start(home);
  await background.isUp();
  await background.kill();
  const tray = start(home, ['--tray']);
  await tray.isUp();
  const second = start(home, ['--tray']);
  assert.equal(await second.exitCode(), 5, 'the first one still runs, for its input is open');
  tray.endInput();
  assert.equal(await tray.exitCode(), 0, tray.said());
  // (On Windows it misses the program beside it, which isn't in this folder.)
  const wrong = tray.said().split('\n').filter((line) => /\[(ERROR|WARN)\]/.test(line) && !line.includes("VibeWorkerTray.exe isn't running"));
  assert.deepEqual(wrong, []);
  const next = start(home, ['--tray']);
  await next.isUp();
  next.endInput();
  assert.equal(await next.exitCode(), 0, next.said());
});

test('a test.json that it cannot read is said, and one of PowerShell is read', async () => {
  const home = newHome();
  const file = path.join(home.settings, 'test.json');
  // (Its -Encoding utf8 puts a byte order mark first.)
  fs.writeFileSync(file, '\uFEFF{ "debug": true }');
  const marked = start(home);
  await marked.isUp();
  assert.match(marked.said(), /\[DEBUG\]/);
  assert.ok(!marked.said().includes('test.json'), marked.said());
  await marked.kill();
  const says = async (what: string) => {
    const worker = start(home);
    await worker.isUp();
    assert.ok(worker.said().includes(file), `${what}: ${worker.said()}`);
    await worker.kill();
  };
  fs.writeFileSync(file, '{ "debug": true ');
  await says('one that ends in the middle');
  fs.rmSync(file);
  fs.mkdirSync(file);
  await says('a folder in its place');
  fs.rmdirSync(file);
  const none = start(home);
  await none.isUp();
  assert.ok(!none.said().includes('test.json'), 'that there is none is as it should be');
  await none.kill();
});

test("a folder with a server's database is refused", async () => {
  for (const name of [DB_FILE, ...LEGACY_DB_FILES]) {
    const home = newHome();
    fs.writeFileSync(path.join(home.settings, name), 'films');
    const before = contents(home.home);
    const worker = start(home);
    assert.equal(await worker.exitCode(), 4, worker.said());
    assert.match(worker.said(), /server/);
    assert.deepEqual(contents(home.home), before, 'nothing in it was changed');
  }
});

// Another account than root's, which may write everywhere, and on Windows none that writes with the privileges to back up and restore.
const root = process.getuid?.() === 0;
const asNobody = root || process.platform === 'win32';
/** Gives folders to the account that has no rights. */
const giveAway = (...folders: string[]) => folders.forEach((folder) => root && fs.chownSync(folder, 65534, 65534));
/** Nothing can be made in a folder any more. */
const shut = (folder: string) => (process.platform === 'win32' ? void execFileSync('icacls', [folder, '/deny', '*S-1-1-0:(WD,AD)']) : fs.chmodSync(folder, 0o555));
/** Files and folders can be written again, or they couldn't be removed at the end. */
function reopen(file: string) {
  if (process.platform === 'win32') execFileSync('icacls', [file, '/remove:d', '*S-1-1-0']);
  fs.chmodSync(file, 0o755);
}

test('a folder that it cannot write is refused', async () => {
  for (const which of ['settings', 'page'] as const) {
    const home = newHome();
    shut(home[which]);
    giveAway(...[home.settings, home.page, home.logs].filter((f) => f !== home[which]));
    const worker = start(home, [], { asNobody });
    try {
      assert.equal(await worker.exitCode(), 4, worker.said());
      assert.ok(worker.said().includes(home[which]), worker.said());
    } finally {
      await worker.kill();
      reopen(home[which]);
    }
  }
  const home = newHome();
  fs.rmSync(home.settings, { recursive: true });
  fs.writeFileSync(home.settings, 'a file in its place');
  assert.equal(await start(home).exitCode(), 4);
});

test('so is one that it can write, when it cannot use what is in there already', async () => {
  const refused = async (what: string, make: (home: Home) => string) => {
    const home = newHome();
    const file = make(home);
    giveAway(home.settings, home.page, home.logs);
    const worker = start(home, [], { asNobody });
    try {
      assert.equal(await worker.exitCode(), 4, `${what}: ${worker.said()}`);
      assert.match(worker.said(), /^Vibe Worker can't use .+\r?\n$/, `${what}: one sentence and nothing else`);
      assert.ok(worker.said().includes(home.settings), worker.said());
    } finally {
      reopen(file);
    }
  };
  const inSettings = (name: string, make: (file: string) => void) => (home: Home) => {
    const file = path.join(home.settings, name);
    make(file);
    return file;
  };
  const readOnly = (file: string) => {
    fs.writeFileSync(file, '');
    fs.chmodSync(file, 0o444);
  };
  await refused('a lock that cannot be opened', inSettings('running.db', (file) => fs.mkdirSync(file)));
  await refused('a lock that can only be read', inSettings('running.db', readOnly));
  await refused('a database that cannot be opened', inSettings('worker.db', (file) => fs.mkdirSync(file)));
  await refused('a database that can only be read', inSettings('worker.db', readOnly));
  await refused('a folder in it that is closed', inSettings('cache', (folder) => {
    fs.mkdirSync(folder);
    shut(folder);
  }));
});

test('any other fault of a database is seen as it is', async () => {
  for (const name of ['running.db', 'worker.db']) {
    const home = newHome();
    fs.writeFileSync(path.join(home.settings, name), 'no database at all '.repeat(100));
    const worker = start(home);
    assert.equal(await worker.exitCode(), 1, worker.said());
    assert.match(worker.said(), /file is not a database/, name);
  }
});

test('it runs once on a computer, and again after a hard end', async () => {
  const home = newHome();
  const first = start(home);
  await first.isUp();
  const second = start(home);
  assert.equal(await second.exitCode(), 5, second.said());
  const third = start(home);
  assert.equal(await third.exitCode(), 5, 'the first one still runs');
  await first.kill();
  const next = start(home);
  await next.isUp();
  await next.kill();
});

test('a test of the cards has a folder of its own, which goes at the end', async () => {
  const home = newHome();
  const worker = start(home);
  await worker.isUp();
  const temp = path.join(home.home, 'temp');
  fs.mkdirSync(temp);
  const before = contents(home.settings);
  const file = path.join(home.home, 'cards.json');
  const cards = start(home, ['--test-cards', file], {
    env: { TMPDIR: temp, TEMP: temp, TMP: temp },
    // (Whoever waits for the file reads it as soon as it is there: so it comes whole, by another name.)
    first: `const fs = require('node:fs'); const { renameSync } = fs;
      fs.renameSync = (from, to) => { if (to === ${JSON.stringify(file)}) console.log('there before: ' + fs.existsSync(to) + ', whole: ' + !!JSON.parse(fs.readFileSync(from, 'utf8'))); return renameSync(from, to); };
      process.on('exit', () => console.log('at its end: ' + process.env.MEDIAMAX_DATA + (fs.existsSync(process.env.MEDIAMAX_DATA) ? ' is there' : ' is gone')));`,
  });
  assert.equal(await cards.exitCode(), 0, `it needs nothing of the one that runs: ${cards.said()}`);
  assert.ok(cards.said().includes('there before: false, whole: true'), cards.said());
  const { cards: tried } = JSON.parse(fs.readFileSync(file, 'utf8')) as { cards: Record<string, unknown>[] };
  // (Which cards there are is this computer's.)
  for (const card of tried) assert.deepEqual([Object.keys(card), typeof card.key, typeof card.name, typeof card.works], [['key', 'name', 'works', 'error'], 'string', 'string', 'boolean']);
  assert.deepEqual(fs.readdirSync(home.home).filter((name) => name.startsWith('cards')), ['cards.json'], 'and nothing else is left beside it');
  assert.ok(cards.said().includes(`at its end: ${temp}`) && cards.said().includes(' is there'), `it had a folder there: ${cards.said()}`);
  assert.deepEqual(contents(temp), [], 'and that is gone');
  // (The one that runs marks there itself what it reads.)
  const stored = (all: string[]) => all.filter((file) => !file.startsWith('worker.db-shm '));
  assert.deepEqual(stored(contents(home.settings)), stored(before));
  await worker.kill();
});

test('a test of the cards ends with code 0 when a card fails, and with 1 when it cannot say what has come of it', { skip: process.platform === 'win32' && 'cards of its own can only be put into a Linux' }, async () => {
  const home = newHome();
  // Where a program is asked for NVIDIA's cards there is one, which nothing here can use.
  const bin = path.join(home.home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'nvidia-smi'), '#!/bin/sh\necho "GPU 0: NVIDIA GeForce RTX 3060 (UUID: GPU-1)"\n', { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}` };
  const file = path.join(home.home, 'cards.json');
  const cards = start(home, ['--test-cards', file], { env });
  assert.equal(await cards.exitCode(), 0, cards.said());
  const its = (JSON.parse(fs.readFileSync(file, 'utf8')) as { cards: { name: string; works: boolean; error: string }[] }).cards.find((c) => c.name === 'NVIDIA GeForce RTX 3060')!;
  assert.equal(its.works, false);
  assert.ok(its.error);
  const lost = start(home, ['--test-cards', path.join(home.home, 'not', 'there.json')], { env });
  assert.equal(await lost.exitCode(), 1, lost.said());
});

test('it notices within a minute that its FFmpeg is gone, and that it is back', async () => {
  const home = newHome();
  const aside = path.join(program, 'aside');
  fs.renameSync(ffmpeg, aside);
  try {
    // (Its minute lasts a tenth of a second here.)
    const worker = start(home, [], { first: 'const every = setInterval; globalThis.setInterval = (f, ms, ...more) => every(f, ms === 60_000 ? 100 : ms, ...more);' });
    const gone = () => worker.said().split(`A part of Vibe Worker is missing (${path.basename(ffmpeg)}). A virus scanner may have removed it. Run the setup program again.`).length - 1;
    await until('it says so', () => gone() === 1, 30_000);
    fs.renameSync(aside, ffmpeg);
    await until('it is back', () => /is there again/.test(worker.said()));
    fs.renameSync(ffmpeg, aside);
    await until('it says so once more', () => gone() === 2);
    await worker.kill();
  } finally {
    if (fs.existsSync(aside)) fs.renameSync(aside, ffmpeg);
  }
});

test('nothing of the server that could serve is in the program', () => {
  const its = modules.filter((m) => m.startsWith('server/src/')).map((m) => m.slice('server/src/'.length));
  for (const m of ['worker-entry.ts', 'worker/packaged.ts', 'worker/app.ts', 'worker/main.ts', 'config.ts']) assert.ok(its.includes(m), `${m} is in it`);
  assert.deepEqual(its.filter((m) => m.startsWith('routes/') || ['app.ts', 'index.ts', 'sea-entry.ts', 'bootstrap-restore.ts'].includes(m)), []);
});

test('the page of the program is there, or nothing is packed', () => {
  const folder = path.join(newHome().home, 'dist');
  assert.throws(() => builtPage(folder), /has no index\.html: run `npm run build` first$/);
  fs.mkdirSync(path.join(folder, 'assets'), { recursive: true });
  assert.throws(() => builtPage(folder), /has no index\.html/, 'a build that has ended halfway');
  fs.writeFileSync(path.join(folder, 'index.html'), '<div id="root"></div>');
  assert.equal(builtPage(folder), folder);
});

test('the version is put where the program looks it up, or nothing is packed', async () => {
  assert.equal(withVersion("export const config = {\r\n  version: '1.0.68',\r\n  port: 1,\r\n};", '1.0.70'), "export const config = {\r\n  version: '1.0.70',\r\n  port: 1,\r\n};");
  assert.throws(() => withVersion('export const config = { port: 1 };', '1.0.70'), /version/);
  const file = path.join(newHome().home, 'no-version.cjs');
  await assert.rejects(bundle(file, { entry: entryOf('threadpool.ts'), version: '1.0.70' }), /version/, 'a program that never says its version');
});
