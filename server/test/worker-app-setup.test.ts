// Vibe Worker from its first start to its server, and to another one: what somebody presses on its page, and what a server answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { admin, another, approves, asks, at, clock, code, computer, finds, helper, home, icon, itsId, MINUTE, quiet, ready, tab, theRequest, write } from './worker-app-page.ts';
import { newHome, program } from './worker-app.ts';
import { sleep, until } from './film-fake.ts';
import { ask, filmJob, inLibrary, realFilm } from './film-jobs.ts';
type Computer = import('./worker-app-page.ts').Computer;
type PageAction = import('../src/worker/workerPage.ts').PageAction;

const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { serverId } = await import('../src/services/settings.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { approve, decline, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { approvedComputers } = await import('../src/services/workers/computers.ts');
const { listWorkers, workerOnline } = await import('../src/services/workers/registry.ts');

/* ---------------------------------- the whole way ---------------------------------- */

test('from the first start to "Ready", by what the page itself can press, with the same code on both sides', async () => {
  const pc = await computer();
  const { page } = pc;
  const first = await page.state();
  assert.deepEqual([first.step, first.access, first.name.length > 0], ['welcome', 'full', true]);
  const found = await finds(pc);
  assert.deepEqual([found.name, found.url, found.problem], [getBranding().serverName, `http://127.0.0.1:${home.port}`, null]);
  await page.press('connect', { key: found.key });
  const shown = await code(pc);
  const { code: there, name, id } = await theRequest();
  assert.deepEqual([there, name], [shown, 'Garage PC']);
  const { step, status, serverName } = await page.state();
  assert.deepEqual([step, status, serverName], ['approval', null, getBranding().serverName]);

  approve(id, admin);
  const tests = await page.is('the test', at('hardware'));
  assert.deepEqual([tests.full.pairing, tests.full.server?.id], [null, serverId()]);
  const { full: { hardware } } = await page.is('the test to be over', (p) => p.full.hardware?.test === 'done', 80_000);
  assert.ok(hardware!.processor!.name, 'the processor has a name');
  await page.press('continue', { step: 'hardware' });
  await page.is('all set', at('done'));
  await page.press('continue', { step: 'done' });
  const last = await ready(pc);
  assert.deepEqual([last.name, last.full.search, last.full.server!.version], ['Garage PC', null, config.version]);
  assert.ok(workerOnline(itsId(pc)));

  await page.pause(true);
  assert.equal((await page.is('its pause', (p) => p.status?.paused)).status!.link, 'ok');
  await page.pause(false);
  await page.press('onlyWhenUnused', { on: true });
  await page.is('what was chosen', (p) => p.full.onlyWhenUnused);
  await page.press('mode', { mode: 'tray' });
  const waits = (p: { full: { mode: string; modeWaits?: string } }) => p.full.mode === 'background' && p.full.modeWaits === 'person';
  await page.is('that the other way waits', waits);
  assert.equal((await icon(pc, quiet)).switchTo, 'tray');

  // Whoever is to see to it may first have to sign in, and for that somebody can have started the computer again.
  const next = await pc.again();
  await next.page.is('that it still waits', waits);
  const { switchTo, choice } = await icon(next, quiet);
  assert.ok(switchTo === 'tray' && choice, 'the icon hears of it');
  await next.page.press('mode', { mode: 'background' });
  assert.equal((await (await next.again()).page.state()).full!.modeWaits, undefined);
});

test('another way to run that waits is taken back by a choice in setup, and not by an update', async (t) => {
  const pc = await computer();
  const waits = async (its: Computer) => [(await its.page.state()).full!.modeWaits, (await icon(its, quiet)).switchTo];
  /** As setup does it when somebody has chosen there (vibe-worker-setup.ps1). */
  const word = path.join(program, 'chosen.txt');
  const inSetup = () => fs.writeFileSync(word, crypto.randomUUID());
  t.after(() => fs.rmSync(word, { force: true }));
  // The first time, before anybody has seen the page.
  inSetup();
  await pc.page.press('mode', { mode: 'tray' });
  const updated = await pc.again();
  assert.deepEqual(await waits(updated), ['person', 'tray']);
  await updated.kill();
  inSetup();
  const next = await computer(pc.its);
  assert.deepEqual(await waits(next), [undefined, null]);
  assert.equal((await icon(next, quiet)).choice, null, 'there is nothing for the icon to do');
  // It can have been started again before setup is through.
  await next.page.press('mode', { mode: 'tray' });
  assert.deepEqual(await waits(next), ['person', 'tray']);
  inSetup();
  await next.page.is('that nothing waits', (p) => !p.full.modeWaits, 5000);
  assert.deepEqual(await waits(next), [undefined, null]);
  assert.deepEqual(await waits(await next.again()), [undefined, null]);
});

test('what was chosen is so after the next start: nothing waits any more', async () => {
  const pc = await helper();
  await pc.page.press('mode', { mode: 'tray' });
  await pc.kill();
  const tray = await computer(pc.its, { args: ['--tray'] });
  const { mode, modeWaits } = (await tray.page.state()).full!;
  assert.deepEqual([mode, modeWaits, (await icon(tray, quiet)).switchTo], ['tray', undefined, null]);
  await tray.kill();
  const back = await computer(pc.its);
  assert.deepEqual([(await back.page.state()).full!.mode, (await icon(back, quiet)).switchTo], ['background', null]);
});

test('ended and started again at each step: it goes on where it was', async () => {
  let pc = await computer();
  pc = await pc.again();
  assert.equal((await pc.page.state()).step, 'welcome');
  await finds(pc);
  pc = await pc.again();
  const { step, name } = await pc.page.state();
  assert.deepEqual([step, name], ['server', 'Garage PC']);
  await pc.page.press('connect', { key: (await pc.page.is('the server', (p) => p.full.search?.found[0])).full.search!.found[0]!.key });
  const before = await code(pc);

  // The server has taken the request back with the line. So nobody can approve it any more, and that is said.
  pc = await pc.again();
  const { full } = await pc.page.is('that it broke off', (p) => p.step === 'approval' && p.full.pairing?.ended);
  assert.deepEqual([full.pairing!.ended, full.server!.name], ['brokenOff', getBranding().serverName]);
  assert.equal(pc.stored().asked, null);
  await pc.page.press('askAgain');
  assert.notEqual(await code(pc), before);
  await approves();
  await pc.page.is('the test', at('hardware'));
  for (const [here, next] of [['hardware', 'done'], ['done', 'status']] as const) {
    pc = await pc.again();
    assert.equal((await pc.page.state()).step, here);
    await pc.page.press('continue', { step: here });
    await pc.page.press('continue', { step: here }); // (Pressed twice it doesn't lead past a step.)
    assert.equal((await pc.page.state()).step, next);
  }
  pc = await pc.again();
  await ready(pc);
});

/* ---------------------------------- the yes ---------------------------------- */

test('approved nine minutes later, and the computer goes off right after: it goes on at the hardware test, by itself', async (t) => {
  t.after(() => void (clock.ahead = 0));
  const pc = await computer();
  await asks(pc);
  clock.ahead += 9 * MINUTE;
  await approves();
  await until('it to know that', () => !!pc.stored().paired);
  write(pc.its, 'ahead.json', 24 * 60 * MINUTE);
  const next = await pc.again();
  const { full } = await next.page.is('its line, though nobody has pressed anything', (p) => p.step === 'hardware' && p.status?.link === 'ok');
  assert.equal(full.pairing, null);
});

test('the word that it was approved gets lost: with the computer, which asks at its next start, or with the line only', async () => {
  for (const how of ['ends', 'lost'] as const) {
    const pc = await computer();
    await asks(pc);
    write(pc.its, 'approved.json', how);
    await approves();
    if (how === 'ends') await pc.exitCode();
    fs.rmSync(path.join(pc.its.home, 'approved.json'));
    if (how === 'ends') {
      assert.equal(pc.stored().paired ?? null, null, 'it doesn\'t know yet');
      write(pc.its, 'ahead.json', 9 * MINUTE);
    }
    const { page, stored } = how === 'ends' ? await pc.again() : pc;
    await page.is(`its line (${how})`, (p) => p.step === 'hardware' && p.status?.link === 'ok');
    const { paired, asked } = stored();
    assert.deepEqual([paired?.id, asked], [serverId(), null]);
  }
});

test('nobody has approved it while it was off, and its time is over: it says that it broke off, and asks nobody', async () => {
  const pc = await computer();
  await asks(pc);
  await pc.kill();
  write(pc.its, 'ahead.json', 11 * MINUTE);
  home.asked.length = 0;
  const { page } = await computer(pc.its);
  const { full } = await page.is('that it broke off', at('approval'));
  assert.deepEqual([full.pairing, full.server!.id], [{ code: null, ended: 'brokenOff', againInMs: null }, serverId()]);
  await sleep(1500);
  assert.deepEqual(home.asked.filter((what) => what === 'link'), []);
});

test('the server isn\'t there while it is tried: that goes on until the ten minutes are over', async (t) => {
  const there = await another(t);
  const pc = await computer();
  write(pc.its, 'found.json', [{ id: serverId(), name: 'Vibe', version: config.version, port: there.port }]);
  await pc.page.press('name', { name: 'Garage PC' });
  const { full } = await pc.page.is('that server', (p) => p.full.search?.found.find(({ url }) => url.endsWith(`:${there.port}`)));
  await pc.page.press('connect', { key: full.search!.found.find(({ url }) => url.endsWith(`:${there.port}`))!.key });
  await code(pc);
  await there.closes();
  await pc.page.is('the code to be gone', (p) => !p.full.pairing?.code);
  await sleep(1500);
  assert.deepEqual((await pc.page.state()).full!.pairing, { code: null, ended: null, againInMs: null });
  write(pc.its, 'ahead.json', 11 * MINUTE);
  await pc.page.is('that it broke off', (p) => p.step === 'approval' && p.full.pairing?.ended === 'brokenOff');
  assert.equal(pc.stored().asked, null);
});

test('declined: no line begins, and "Back" leads to the servers', async () => {
  const pc = await computer();
  await asks(pc);
  home.asked.length = 0;
  decline((await theRequest()).id);
  await pc.page.is('the answer', (p) => p.full.pairing?.ended === 'declined');
  await sleep(1500);
  assert.deepEqual(home.asked.filter((what) => what === 'link'), []);
  await pc.page.press('stop');
  const { step, full } = await pc.page.is('the servers', (p) => p.full.search?.found.length);
  assert.deepEqual([step, full.pairing], ['server', null]);
  await pc.page.press('connect', { key: full.search!.found[0]!.key });
  await code(pc);
  await pc.page.press('stop');
  assert.equal((await pc.page.state()).step, 'server');
  await until('the request to be taken back', () => !waiting().length);
  assert.equal(pc.stored().asked, null);
});

test('"Back" while nothing can be stored: the request is taken back all the same, and no line begins for what is still written down', async (t) => {
  const pc = await computer();
  await asks(pc);
  const db = new DatabaseSync(path.join(pc.its.settings, 'worker.db'), { timeout: 5000 });
  t.after(() => db.close());
  db.exec("CREATE TRIGGER full BEFORE UPDATE ON settings WHEN NEW.key = 'workerServer' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  home.asked.length = 0;
  await pc.page.press('stop');
  assert.equal((await pc.page.state()).step, 'server');
  await until('the request to be taken back', () => !waiting().length);
  await sleep(1500);
  assert.ok(pc.stored().asked, 'it is still there');
  assert.deepEqual(home.asked.filter((what) => what === 'link'), []);
  assert.match(pc.said(), /can't be taken off what is stored: .*full/);
});

test('refused before there is a code: the page has a word for it', async (t) => {
  t.after(() => setMayAsk(true));
  const pc = await computer();
  const { key } = await finds(pc);
  setMayAsk(false);
  await pc.page.press('connect', { key });
  const { full } = await pc.page.is('why', (p) => p.full.pairing?.ended);
  assert.deepEqual(full.pairing, { code: null, ended: 'off', againInMs: null });
  assert.equal(full.server!.key, key);
});

/* ---------------------------------- two tabs, and another server ---------------------------------- */

test('two tabs at once: one press is one press', async () => {
  const pc = await computer();
  const other = await tab(pc.its, pc.where);
  await Promise.all([pc.page.press('name', { name: 'Garage PC' }), other.press('name', { name: 'Garage PC' })]);
  const { key } = (await other.is('a server', (p) => p.full.search?.found[0])).full.search!.found[0]!;
  /** Pressed in both at once, and once more in the one that still shows how it was: the server is asked once. */
  const asksOnce = async (what: PageAction, body?: object) => {
    home.asked.length = 0;
    await Promise.all([pc.page.press(what, body), other.press(what, body)]);
    const shown = await code(pc);
    await other.press(what, body);
    await sleep(500);
    assert.deepEqual([await code({ ...pc, page: other }), await code(pc)], [shown, shown], what);
    assert.deepEqual(home.asked.filter((is) => is === 'pair'), ['pair'], what);
  };
  await asksOnce('connect', { key });
  decline((await theRequest()).id);
  await other.is('the answer', (p) => p.full.pairing?.ended === 'declined');
  await asksOnce('askAgain');
  home.asked.length = 0;
  await Promise.all([pc.page.press('stop'), other.press('stop')]);
  assert.deepEqual([(await pc.page.state()).step, (await other.state()).step], ['server', 'server']);
  await until('the request to be taken back', () => !waiting().length);
  await sleep(500);
  assert.deepEqual(home.asked.filter((is) => is === 'pair' || is === 'link'), []);
  await asksOnce('connect', { key });
  await approves();
  await Promise.all([pc.page, other].map((page) => page.is('the test', at('hardware'))));
  await Promise.all([pc.page.press('continue', { step: 'hardware' }), other.press('continue', { step: 'hardware' })]);
  assert.equal((await other.state()).step, 'done');
  // Somebody who may only look sees how it goes on, and nothing that would tell him more.
  const looks = await other.state(null);
  assert.deepEqual([looks.step, looks.full, looks.access], ['done', null, 'view']);
});

test('"Change server": the first one has forgotten it, and it looks for another one under its old name', async () => {
  const pc = await helper();
  const id = itsId(pc);
  await pc.page.press('forget');
  const { full, name } = await pc.page.is('the servers', (p) => p.step === 'server' && p.full.search?.found.length);
  assert.deepEqual([approvedComputers().some((c) => c.id === id), pc.stored().paired, name], [false, null, 'Garage PC']);
  assert.equal(full.hardware, null);
  assert.equal((await pc.page.is('that the server has heard it', (p) => p.full.leaveHeard !== undefined)).full.leaveHeard, true);
  // The same server again, from the beginning.
  await pc.page.press('connect', { key: full.search!.found[0]!.key });
  await code(pc);
  await approves();
  await pc.page.is('the test', (p) => p.step === 'hardware' && p.status?.link === 'ok');
});

/* ---------------------------------- the icon ---------------------------------- */

test('the icon says how the computer is used and hears how it is, and before a sleep the goodbye is out, the converter lives and the line comes back by itself', async (t) => {
  // It notes which converters it starts.
  const pc = await helper(newHome(), { first: `
    const starts = child.spawn;
    child.spawn = (file, args, ...more) => {
      const p = starts(file, args, ...more);
      if (args?.some?.((a) => a.startsWith('http://127.0.0.1:'))) fs.appendFileSync(path.join(__dirname, 'converters.txt'), p.pid + '\\n');
      return p;
    };
  ` });
  const id = itsId(pc);
  assert.deepEqual(await icon(pc, quiet), { state: 'ready', films: 0, serverName: getBranding().serverName, paused: false, onlyWhenUnused: false, message: null, switchTo: null, choice: null, tryCards: false });
  await pc.page.press('onlyWhenUnused', { on: true });
  await pc.page.press('mode', { mode: 'tray' });
  const { state, onlyWhenUnused, switchTo, choice } = await icon(pc, { ...quiet, idleMs: 100 });
  assert.deepEqual([state, onlyWhenUnused, switchTo], ['inUse', true, 'tray']);
  // Windows was told no, and the same is chosen again before the icon says its next word.
  for (const mode of ['background', 'tray']) await pc.page.press('mode', { mode });
  const again = await icon(pc, quiet);
  assert.equal(again.switchTo, 'tray');
  assert.ok(choice && again.choice && again.choice !== choice, 'it is another choice');
  assert.equal((await icon(pc, quiet)).choice, again.choice, 'for as long as nobody chooses anew');
  assert.equal((await icon(pc, { ...quiet, idleMs: 'x' })).state, 'inUse', 'what is no report counts for nothing, and is answered all the same');
  await pc.page.press('onlyWhenUnused', { on: false });
  assert.equal((await icon(pc, quiet)).state, 'ready');

  const job = filmJob({ input: inLibrary(realFilm(600)) });
  t.after(() => job.stop());
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'garage', label: 'Garage PC', workerId: id, physicalKey: `worker:${id}:cpu` }] });
  job.start(0);
  await ask(job, 0);
  const converters = fs.readFileSync(path.join(pc.its.home, 'converters.txt'), 'utf8').trim().split('\n').map(Number);
  assert.equal(converters.length, 1);

  const began = performance.now();
  await icon(pc, { ...quiet, going: 'sleep' });
  assert.ok(!workerOnline(id), 'the answer comes when the goodbye is out');
  assert.equal(listWorkers().find((w) => w.id === id)?.gone?.why, 'sleep');
  // (What becomes of it once the line is back is for the server to say, which has given the film to another machine.)
  while (performance.now() - began < 15_000) {
    process.kill(converters[0]!, 0); // (Throws when that one is gone.)
    assert.ok(!workerOnline(id));
    await sleep(200);
  }
  await until('its line, by itself', () => workerOnline(id), 40_000);
  const passed = performance.now() - began;
  assert.ok(passed > 19_000 && passed < 30_000, `after ${Math.round(passed)} ms`);
});

test('the icon says that the computer is being shut down: the worker stays away until that is done, and comes back by itself when nothing comes of it', async () => {
  // (Its two times are shorter here: 2 s for a sleep, 7 s for a shutdown.)
  const pc = await helper(newHome(), { first: 'const later = setTimeout; globalThis.setTimeout = Object.assign((f, ms, ...more) => later(f, ms === 120_000 ? 7000 : ms === 20_000 ? 2000 : ms, ...more), later);' });
  const id = itsId(pc);
  const began = performance.now();
  await icon(pc, { ...quiet, going: 'shutdown' });
  assert.equal(listWorkers().find((w) => w.id === id)?.gone?.why, 'sleep', 'Admin says what it says of a sleep');
  // (Another account's icon can say it in other words.)
  await icon(pc, { ...quiet, going: 'sleep' });
  await until('its line, by itself', () => workerOnline(id), 20_000);
  const passed = performance.now() - began;
  assert.ok(passed > 6500 && passed < 12_000, `after ${Math.round(passed)} ms`);
});

/* ---------------------------------- the account ---------------------------------- */

// (Cards of its own can only be put into a Linux.)
if (process.platform !== 'win32') test('setup has given it another account: its graphics cards are tested anew, by itself', async (t) => {
  // Where a program is asked for NVIDIA's cards there is one, which nothing here can use.
  const its = newHome();
  const bin = path.join(its.home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'nvidia-smi'), '#!/bin/sh\necho "GPU 0: NVIDIA GeForce RTX 3060 (UUID: GPU-1)"\n', { mode: 0o755 });
  const { PATH } = process.env;
  t.after(() => void (process.env.PATH = PATH));
  process.env.PATH = `${bin}:${PATH}`;
  let pc = await helper(its);
  const isTested = () => /run in another way since the last hardware test: .*NVIDIA GeForce RTX 3060/.test(pc.said());
  await pc.page.is('its card, which fails', (p) => p.full.hardware?.test === 'done' && p.full.hardware.cards.some((c) => c.name.includes('RTX 3060') && !c.works), 80_000);
  assert.ok(!isTested());
  await pc.kill();
  const db = new DatabaseSync(path.join(its.settings, 'worker.db'));
  const { changes } = db.prepare("UPDATE settings SET value = ? WHERE key = 'hardwareTestedAs'").run(JSON.stringify('LOCAL SERVICE'));
  db.close();
  assert.equal(changes, 1, 'it knows as whom it has tested them');
  pc = await pc.again();
  await until('the test', isTested, 40_000);
  await ready(pc);
  pc = await pc.again();
  await ready(pc);
  await sleep(1000);
  assert.ok(!isTested(), 'once');
});

/* ---------------------------------- the search ---------------------------------- */

test('it searches for the page while somebody looks, and quietly for a day after that, until it has a server', async () => {
  const pc = await computer(newHome(), { first: 'const later = setTimeout; globalThis.setTimeout = (f, ms, ...more) => later(f, ms === 60_000 ? 300 : ms, ...more);' });
  const asked = () => fs.readFileSync(path.join(pc.its.home, 'asked.txt'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { name?: string; id?: string });
  await finds(pc);
  assert.equal(asked().at(-1)!.name, 'Garage PC');
  // Nobody looks any more. (With the page open it asks every 3 s, and here every 300 ms without.)
  await until('it to ask as without a page', () => {
    const { length } = asked();
    return length > 12;
  }, 25_000);
  write(pc.its, 'ahead.json', 25 * 60 * MINUTE);
  await sleep(1500);
  const { length } = asked();
  await sleep(1500);
  assert.equal(asked().length, length, 'a day later it is quiet');
  const page = await tab(pc.its, pc.where);
  assert.ok(await page.is('the server again', (p) => p.full.search?.found.length));
});
