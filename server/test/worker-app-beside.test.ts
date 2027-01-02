// Vibe Worker and the program beside it, which knows what Windows does: battery and sleep, a film that keeps the computer awake, and the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { another, approves, asks, at, code, computer, helper, home, icon, itsId, MINUTE, quiet, ready, write } from './worker-app-page.ts';
import { newHome, program, VERSION } from './worker-app.ts';
import { sleep, until } from './film-fake.ts';
import { ask, filmJob, inLibrary, realFilm } from './film-jobs.ts';
type WorkerPage = import('../src/worker/workerPage.ts').WorkerPage;

const { config } = await import('../src/config.ts');
const { serverId } = await import('../src/services/settings.ts');
const { deleteWorker, listWorkers, workerOnline } = await import('../src/services/workers/registry.ts');
const { methodDeviceKey, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { makeTicket } = await import('../src/worker/pageKeys.ts');
const { recentLogLines } = await import('../src/util/log.ts');

/** The program beside a worker on Windows, as far as these tests need it: it says what a test writes into `says.txt`, and writes what it hears into `heard.txt`. */
const BESIDE = `
  const system = process.platform;
  // (Only whoever starts that program is to think that this is Windows.)
  Object.defineProperty(process, 'platform', { get: () => (/ Watch\\.start /.test(new Error().stack) ? 'win32' : system) });
  const begins = child.spawn;
  child.spawn = (file, args, o) => (/VibeWorkerTray/.test(file) ? begins(process.execPath, [path.join(__dirname, 'beside.cjs')], { ...o, cwd: __dirname }) : begins(file, args, o));
`;
const BESIDE_ITSELF = `
  const fs = require('node:fs');
  const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
  say({ type: 'hello', session: 0, sleepNotice: true, sleepAfterS: 1800 });
  let read = 0;
  setInterval(() => {
    const lines = fs.existsSync('says.txt') ? fs.readFileSync('says.txt', 'utf8').split('\\n').slice(0, -1) : [];
    for (const line of lines.slice(read)) process.stdout.write(line + '\\n');
    read = lines.length;
  }, 20);
  setInterval(() => fs.existsSync('silent') || say({ type: 'state', battery: fs.existsSync('battery'), awake: false, cpu: [], sessions: [], ends: fs.existsSync('ends') }), 200);
  process.stdin.on('data', (d) => fs.appendFileSync('heard.txt', d)).on('end', () => process.exit());
`;
async function beside(port = home.port, args: string[] = [], first = '') {
  const its = newHome();
  fs.writeFileSync(path.join(its.home, 'beside.cjs'), BESIDE_ITSELF);
  const pc = await helper(its, { first: BESIDE + first, port, args });
  const heard = () => (fs.existsSync(path.join(its.home, 'heard.txt')) ? fs.readFileSync(path.join(its.home, 'heard.txt'), 'utf8') : '');
  return { pc, heard, says: (type: string) => fs.appendFileSync(path.join(its.home, 'says.txt'), `${JSON.stringify({ type })}\n`) };
}

test('the computer runs on battery, goes to sleep and wakes up: the page and the server know, and nothing found meanwhile wakes the line', async () => {
  const { pc, heard, says } = await beside();
  const { full } = await pc.page.state() as { full: NonNullable<WorkerPage['full']> };
  assert.equal(full.sleepsAfterMin, 30);
  fs.writeFileSync(path.join(pc.its.home, 'battery'), '');
  await pc.page.is('the battery', (p) => p.status?.battery && p.full.hardware?.battery);
  fs.rmSync(path.join(pc.its.home, 'battery'));
  await pc.page.is('mains', (p) => !p.status?.battery);

  const id = itsId(pc);
  home.asked.length = 0;
  says('sleep');
  await until('Windows to be let go', () => heard().includes('done sleep'));
  assert.ok(!workerOnline(id));
  await sleep(2000);
  assert.deepEqual(home.asked.filter((what) => what === 'link'), []);
  says('wake');
  await ready(pc);

  // Its line ends, and the program beside it says nothing new meanwhile.
  fs.writeFileSync(path.join(pc.its.home, 'battery'), '');
  await pc.page.is('the battery', (p) => p.status?.battery);
  fs.writeFileSync(path.join(pc.its.home, 'silent'), '');
  deleteWorker(id);
  await pc.page.is('that it was removed', (p) => p.status?.link === 'removed');
  await pc.page.press('askAgain');
  await code(pc);
  assert.equal((await pc.page.state()).status!.battery, true);
});

test('its server is away and is looked for while the computer goes to sleep: what is found then opens no line before it is awake', async (t) => {
  const there = await another(t);
  const { pc, heard, says } = await beside(there.port);
  write(pc.its, 'found.json', []);
  await there.closes();
  await pc.page.is('that it is away', (p) => p.status?.link === 'away');
  // (It searches when it has been without its server for 30 s.)
  write(pc.its, 'ahead.json', MINUTE);
  const asked = () => fs.readFileSync(path.join(pc.its.home, 'asked.txt'), 'utf8').trim().split('\n');
  await until('it to search', () => asked().at(-1)!.includes(serverId()), 30_000);
  says('sleep');
  await until('Windows to be let go', () => heard().includes('done sleep'));
  home.asked.length = 0;
  write(pc.its, 'found.json', [{ id: serverId(), name: 'Vibe', version: config.version, port: home.port }]);
  const { length } = asked();
  await until('it to search again', () => asked().length > length + 1);
  await sleep(300);
  assert.deepEqual(home.asked.filter((what) => what === 'link'), []);
  says('wake');
  await ready(pc);
  assert.equal(pc.stored().paired!.at.url, `http://127.0.0.1:${home.port}`);
});

test('a film is converted here: the program beside it hears of its converter, and keeps the computer awake; what goes wrong meanwhile ends nothing', async (t) => {
  const { pc, heard } = await beside();
  const job = filmJob({ input: inLibrary(realFilm(60)) });
  t.after(() => job.stop());
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'garage', label: 'Garage PC', workerId: itsId(pc), physicalKey: `worker:${itsId(pc)}:cpu` }] });
  job.start(0);
  await ask(job, 0);
  assert.match(heard(), /^films \d+$/m);
  assert.match(heard(), /^awake 1$/m);
  fs.writeFileSync(path.join(pc.its.home, 'breaks'), '');
  await until('both to be in its log', () => /Uncaught exception/.test(pc.said()) && /Unhandled rejection/.test(pc.said()));
  await ask(job, 1);
  job.stop();
  await until('it to hear that this is over', () => /^films $/m.test(heard()));
  await ready(pc);
});

const windows = process.platform === 'win32';
/** Code for `first`: where a program is asked for NVIDIA's cards there is one, which nothing here can use. (Windows has a card of its own, if only one for the screen.) */
function withCard({ home }: ReturnType<typeof newHome>): string {
  if (windows) return '';
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'nvidia-smi'), '#!/bin/sh\necho "GPU 0: NVIDIA GeForce RTX 3060 (UUID: GPU-1)"\n', { mode: 0o755 });
  return `process.env.PATH = ${JSON.stringify(bin)} + ':' + process.env.PATH;`;
}

// (Which card there is has to be known.)
if (!windows) test('as a tray app it tests no card before its icon has said whether somebody uses Remote Desktop', async () => {
  const its = newHome();
  const pc = await computer(its, { args: ['--tray'], first: withCard(its) });
  await asks(pc);
  await approves();
  const hardware = async () => (await pc.page.state()).full!.hardware!;
  await pc.page.is('the processor', (p) => p.full.hardware?.processor);
  await sleep(3000);
  const { test: before, cards: none } = await hardware();
  assert.deepEqual([before, none], ['running', []]);
  await icon(pc, { ...quiet, remote: true });
  await pc.page.is('the card', (p) => p.full.hardware?.cards.length);
  const { cards: [card], remote } = await hardware();
  assert.deepEqual([card!.name, card!.works, remote], ['NVIDIA GeForce RTX 3060', false, true]);
});

if (!windows) test('a card works only while somebody is signed in: who stays in the background has said so for good, also after a start', async () => {
  const its = newHome();
  let pc = await helper(its, { first: withCard(its) });
  /** The icon says that the card works in its session, as it is asked to. */
  const iconTries = async () => {
    for (let tries = 0; !(await icon(pc, quiet)).tryCards; tries++) {
      assert.ok(tries < 400, 'the icon is asked');
      await sleep(100);
    }
    const { methods, platform } = await pc.page.report();
    const { port, startId } = pc.where;
    const ticket = makeTicket(fs.readFileSync(path.join(pc.its.key, 'page.key')), { startId, port });
    const cards = [{ key: methodDeviceKey(methods.find((m) => m.hwAccel === 'nvenc')!, platform), name: 'NVIDIA GeForce RTX 3060', works: true, error: null }];
    assert.equal((await fetch(`http://127.0.0.1:${port}/local/cards`, { method: 'POST', headers: { 'x-vibe-worker': '1', 'x-vibe-ticket': ticket }, body: JSON.stringify({ cards }) })).status, 204);
    return pc.page.is('that it needs somebody signed in', (p) => p.full.hardware?.cardNeedsDesktop === 'NVIDIA GeForce RTX 3060');
  };
  const stays = (p: { full: NonNullable<WorkerPage['full']> }) => p.full.hardware!.cards.map((card) => card.stays);
  assert.deepEqual(stays(await iconTries()), [undefined]);
  // (Windows was told no: that is no answer to this.)
  await pc.page.press('mode', { mode: 'background' });
  assert.deepEqual(stays(await pc.page.is('the same', (p) => p.full.hardware)), [undefined]);
  await pc.page.press('mode', { mode: 'background', stays: true });
  await pc.page.is('that it stays', (p) => stays(p)[0]);
  pc = await pc.again();
  assert.deepEqual(stays(await iconTries()), [true]);
});

test('as a tray app it knows what its icon has said before the pairing, and says goodbye and ends when its input ends, however the icon has gone', async () => {
  const its = newHome();
  // (Its icon speaks only once here, and without that word its card would wait for the test.)
  const pc = await helper(its, { args: ['--tray'], first: withCard(its) });
  const id = itsId(pc);
  pc.endInput();
  assert.equal(await pc.exitCode(), 0, pc.said());
  assert.equal(listWorkers().find((w) => w.id === id)?.gone?.why, 'stop', 'its server has heard why');
});

/** For `first`: the task of Windows that updates. It fetches what it is asked for, and then its setup program fails. All that it was started with is in `tasks.txt`. */
const TASK_THAT_FAILS = (settings: string) => `
  const { execFile } = child;
  child.execFile = (file, args, o, done) => {
    if (!/schtasks/.test(file)) return execFile(file, args, o, done);
    if (args[0] === '/Query') return void setImmediate(done, args[2] === 'Vibe Worker updater' ? null : new Error('There is no such task.'), '', '');
    const asked = fs.readFileSync(path.join(${JSON.stringify(settings)}, 'update-request.json'), 'utf8');
    const { version, step } = JSON.parse(asked);
    fs.appendFileSync(path.join(__dirname, 'tasks.txt'), args.join(' ') + ' ' + asked + '\\n');
    const ok = step === 'fetch';
    const updates = path.join(path.dirname(process.execPath), 'updates');
    fs.mkdirSync(updates, { recursive: true });
    fs.writeFileSync(path.join(updates, 'result.json'), JSON.stringify({ ok, version, step, reason: ok ? null : 'setup', message: 'It ended with 7.', at: new Date().toISOString(), installed: ${JSON.stringify(VERSION)} }));
    setImmediate(done, null, '', '');
  };
`;
test('its server comes back with a newer version and asks for it: that one is fetched, the worker says goodbye for it, and when nothing comes of it it helps on and says so', async (t) => {
  const its = newHome();
  const pc = await helper(its, { first: TASK_THAT_FAILS(its.settings) });
  const id = itsId(pc);
  const before = config.version;
  const later = VERSION.replace(/\d+$/, (n) => String(Number(n) + 1));
  t.after(async () => {
    config.version = before;
    await pc.kill();
    fs.rmSync(path.join(program, 'updates'), { recursive: true, force: true });
  });
  const tasks = () => (fs.existsSync(path.join(its.home, 'tasks.txt')) ? fs.readFileSync(path.join(its.home, 'tasks.txt'), 'utf8') : '');
  const asked = (step: string) => `/Run /TN Vibe Worker updater ${JSON.stringify({ version: later, step })}\n`;
  home.say({ type: 'update', version: later, install: true });
  await sleep(300);
  assert.equal(tasks(), '', 'what its server is not is not taken');
  home.cut();
  config.version = later;
  await until('it to be away', () => !workerOnline(id));
  const inAdmin = () => listWorkers().find((w) => w.id === id)!;
  await until('Admin to say so', () => inAdmin().update === 'running');
  await until('it to say goodbye', () => inAdmin().gone?.why === 'update');
  await until('it to be back', () => workerOnline(id), 20_000);
  assert.equal(tasks().replace(/,"id":"[0-9a-f]{32}"/g, ''), asked('fetch') + asked('install'));
  const { status } = await ready(pc);
  assert.deepEqual(status!.update, { to: later, waits: null, failed: true });
  assert.equal((await icon(pc, quiet)).message, 'update');
  await until('Admin to say so', () => inAdmin().update === 'failed');
  assert.ok(recentLogLines(2000).some((l) => l.includes(`could not be updated to ${later}: It ended with 7.`)));
});

test('a computer without the task that updates doesn\'t say that it can, so its server asks it for nothing', async (t) => {
  const pc = await helper(newHome());
  const id = itsId(pc);
  const before = config.version;
  t.after(() => void (config.version = before));
  config.version = VERSION.replace(/\d+$/, (n) => String(Number(n) + 1));
  assert.deepEqual([workerOnline(id), listWorkers().find((w) => w.id === id)!.update], [true, undefined]);
});

/** For `first`: Windows doesn't say whether that task is there before there is a file `answers`. What the task is started with is in `tasks.txt`, and nothing comes of it. */
const TASK_NOT_HEARD_OF_AT_FIRST = `
  const { execFile } = child;
  child.execFile = (file, args, o, done) => {
    if (!/schtasks/.test(file)) return execFile(file, args, o, done);
    if (args[0] === '/Run') fs.appendFileSync(path.join(__dirname, 'tasks.txt'), args.join(' ') + '\\n');
    else fs.appendFileSync(path.join(__dirname, 'queries.txt'), args.join(' ') + '\\n');
    if (args[0] === '/Query' && fs.existsSync(path.join(__dirname, 'hangs'))) return;
    setImmediate(done, args[0] === '/Run' || fs.existsSync(path.join(__dirname, 'answers')) ? null : new Error('Access is denied.'), '', '');
  };
`;
test('Windows can\'t say at first whether the task that updates is there: it is asked again when the line ends, and the next one says that this computer can', async (t) => {
  const its = newHome();
  const pc = await helper(its, { first: TASK_NOT_HEARD_OF_AT_FIRST });
  const id = itsId(pc);
  const before = config.version;
  t.after(async () => {
    config.version = before;
    await pc.kill();
  });
  const read = (file: string) => (fs.existsSync(path.join(its.home, file)) ? fs.readFileSync(path.join(its.home, file), 'utf8') : '');
  const inAdmin = () => listWorkers().find((w) => w.id === id)!;
  assert.match(read('queries.txt'), /^\/Query \/TN Vibe Worker updater$/m, 'it was asked, and gave no answer');
  config.version = VERSION.replace(/\d+$/, (n) => String(Number(n) + 1));
  assert.deepEqual([workerOnline(id), inAdmin().update], [true, undefined]);
  fs.writeFileSync(path.join(its.home, 'answers'), '');
  home.cut();
  await until('Admin to say that it comes to the newer version', () => inAdmin().update === 'running');
  await until('the task to be started', () => read('tasks.txt') === '/Run /TN Vibe Worker updater\n');
  // What is known stays known.
  const queries = read('queries.txt');
  home.cut();
  await until('it to be away', () => !workerOnline(id));
  await until('it to be back', () => workerOnline(id));
  assert.equal(read('queries.txt'), queries);
});

test('Windows doesn\'t answer any more whether the task that updates is there: a new line isn\'t held up by that', async () => {
  const its = newHome();
  const pc = await helper(its, { first: TASK_NOT_HEARD_OF_AT_FIRST });
  const queries = () => fs.readFileSync(path.join(its.home, 'queries.txt'), 'utf8').trim().split('\n').length;
  fs.writeFileSync(path.join(its.home, 'hangs'), '');
  const before = queries();
  deleteWorker(itsId(pc));
  await pc.page.is('that it was removed', (p) => p.status?.link === 'removed');
  await pc.page.press('askAgain');
  await code(pc);
  await approves();
  await ready(pc);
  assert.ok(queries() > before, 'it was asked again');
});

test('Windows shuts down, or setup wants the program to end: it says goodbye first', async () => {
  const { pc, heard, says } = await beside();
  const id = itsId(pc);
  says('shutdown');
  await until('Windows to be let go', () => heard().includes('done shutdown'));
  assert.ok(!workerOnline(id));
  fs.rmSync(path.join(pc.its.home, 'says.txt'));
  const next = await pc.again();
  await ready(next);
  says('quit');
  assert.equal(await next.exitCode(), 0, next.said());
  assert.ok(!workerOnline(id));
});

test('a shutdown that somebody has cancelled: a while after that is over the program helps again by itself', async () => {
  // (Its half minute is over sooner.)
  const { pc, heard, says } = await beside(home.port, ['--tray'], 'const later = setTimeout; globalThis.setTimeout = Object.assign((f, ms, ...more) => later(f, ms === 30_000 ? 1000 : ms, ...more), later);');
  const id = itsId(pc);
  const ends = path.join(pc.its.home, 'ends');
  fs.writeFileSync(ends, '');
  says('shutdown');
  await until('Windows to be let go', () => heard().includes('done shutdown'));
  await sleep(3000);
  assert.ok(!workerOnline(id), 'it stays away for as long as Windows shuts down');
  fs.rmSync(ends);
  await until('its line', () => workerOnline(id));
  await ready(pc);
});

test('Windows shuts down, and the icon of a tray app goes with it: the program ends once its goodbye is out', async () => {
  for (const waits of [true, false]) {
    const { pc, heard, says } = await beside(home.port, ['--tray']);
    const id = itsId(pc);
    says('shutdown');
    if (waits) await until('Windows to be let go', () => heard().includes('done shutdown'));
    pc.endInput();
    assert.equal(await pc.exitCode(), 0, pc.said());
    assert.ok(listWorkers().find((w) => w.id === id)?.gone?.why, 'its server has heard it');
  }
});
