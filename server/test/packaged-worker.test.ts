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
import { bundle, withVersion } from '../../scripts/lib/sea.mjs';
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

test("a worker by command keeps its log in its own folder, also when the server's is set for the whole computer", async () => {
  const home = newHome();
  const file = path.join(home.home, 'vibe.cjs');
  await bundle(file, { entry: entryOf('index.ts'), version: VERSION });
  for (const prefix of ['VIBE', 'KINORA', 'MEDIAMAX']) {
    const [its, servers] = ['its own', "the server's logs"].map((name) => path.join(home.home, `${prefix} ${name}`));
    // (Without a server's address it ends again at once.)
    const worker = start(home, ['worker', '--data', its], { file, env: { [`${prefix}_LOG_DIR`]: servers } });
    await worker.exitCode();
    assert.deepEqual([fs.existsSync(path.join(its, 'logs')), fs.existsSync(servers)], [true, false], `${prefix}: ${worker.said()}`);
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

test('a folder that it cannot write is refused', async () => {
  // Another account than root's: root may write everywhere.
  const root = process.getuid?.() === 0;
  for (const which of ['settings', 'page'] as const) {
    const home = newHome();
    if (process.platform === 'win32') execFileSync('icacls', [home[which], '/deny', '*S-1-1-0:(WD)']);
    else fs.chmodSync(home[which], 0o555);
    if (root) for (const folder of [home.settings, home.page, home.logs].filter((f) => f !== home[which])) fs.chownSync(folder, 65534, 65534);
    const worker = start(home, [], { asNobody: root });
    try {
      assert.equal(await worker.exitCode(), 4, worker.said());
      assert.ok(worker.said().includes(home[which]), worker.said());
    } finally {
      await worker.kill();
      // It can be written again, or only root could remove what is in it.
      if (process.platform === 'win32') execFileSync('icacls', [home[which], '/remove:d', '*S-1-1-0']);
      else fs.chmodSync(home[which], 0o755);
    }
  }
  const home = newHome();
  fs.rmSync(home.settings, { recursive: true });
  fs.writeFileSync(home.settings, 'a file in its place');
  assert.equal(await start(home).exitCode(), 4);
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
  const cards = start(home, ['--test-cards', path.join(home.home, 'cards.json')], {
    env: { TMPDIR: temp, TEMP: temp, TMP: temp },
    first: "process.on('exit', () => console.log('at its end: ' + process.env.MEDIAMAX_DATA + (require('node:fs').existsSync(process.env.MEDIAMAX_DATA) ? ' is there' : ' is gone')));",
  });
  assert.notEqual(await cards.exitCode(), 5, 'it needs nothing of the one that runs');
  assert.ok(cards.said().includes(`at its end: ${temp}`) && cards.said().includes(' is there'), `it had a folder there: ${cards.said()}`);
  assert.deepEqual(contents(temp), [], 'and that is gone');
  assert.deepEqual(contents(home.settings), before);
  await worker.kill();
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

test('the version is put where the program looks it up, or nothing is packed', async () => {
  assert.equal(withVersion("export const config = {\r\n  version: '1.0.68',\r\n  port: 1,\r\n};", '1.0.70'), "export const config = {\r\n  version: '1.0.70',\r\n  port: 1,\r\n};");
  assert.throws(() => withVersion('export const config = { port: 1 };', '1.0.70'), /version/);
  const file = path.join(newHome().home, 'no-version.cjs');
  await assert.rejects(bundle(file, { entry: entryOf('threadpool.ts'), version: '1.0.70' }), /version/, 'a program that never says its version');
});
