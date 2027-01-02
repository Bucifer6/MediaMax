// Vibe Worker when its speed can't be measured now, and when a part of it is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { another, approves, code, computer, finds, FIRST, helper, home, itsId, MINUTE, QUICK, ready, running, write, type Computer } from './worker-app-page.ts';
import { ffmpeg, newHome, program, start } from './worker-app.ts';
import { sleep, until } from './film-fake.ts';
type WorkerPage = import('../src/worker/workerPage.ts').WorkerPage;

const { approvedComputers } = await import('../src/services/workers/computers.ts');
const { getBranding } = await import('../src/services/branding.ts');
const { workerOnline } = await import('../src/services/workers/registry.ts');

/* ---------------------------------- its speed can't be measured now ---------------------------------- */

/** How often all its hardware was tested. */
const wholeTests = (pc: Computer) => pc.said().match(/Hardware detection: .* recommend /g)?.length ?? 0;
const testIs = (is: string) => (p: WorkerPage) => p.full?.hardware?.test === is;

test('paused before its speed is known: its hardware isn\'t tested again and again, and the speed comes as soon as it goes on', async () => {
  const pc = await computer();
  const { key } = await finds(pc);
  await pc.page.pause(true);
  await pc.page.press('connect', { key });
  await code(pc);
  await approves();
  await until('the test of its devices', () => wholeTests(pc) > 0, 80_000);
  const before = wholeTests(pc);
  write(pc.its, 'ahead.json', 14 * MINUTE);
  await sleep(5000);
  assert.equal(wholeTests(pc), before);
  const { test: is, againInMs } = (await pc.page.state()).full!.hardware!;
  assert.deepEqual([is, againInMs], ['unfinished', null], 'nobody knows when');
  await pc.page.pause(false);
  await pc.page.is('the test to be over', testIs('done'), 20_000);
  assert.equal(wholeTests(pc), before);
});

test('it went down once while its processor was tested: that isn\'t tested again by itself, nor is everything else for want of it', async () => {
  const its = newHome();
  fs.writeFileSync(path.join(its.settings, 'speed-test-cpu.json'), JSON.stringify({ device: 'cpu', label: 'CPU', name: null, driver: null, model: null }));
  const pc = await helper(its);
  const before = wholeTests(pc);
  for (const passed of [4, 14, 27]) {
    write(its, 'ahead.json', passed * MINUTE);
    await pc.page.is('that there is no figure', testIs('unfinished'));
    await sleep(1500);
    const { test: is, againInMs } = (await pc.page.state()).full!.hardware!;
    assert.deepEqual([is, againInMs], ['unfinished', null], `nothing is tested, and that isn't said, after ${passed} minutes`);
  }
  assert.match(pc.said(), /This computer went down while it was being tested/);
  assert.equal(wholeTests(pc), before);
  await pc.page.press('test');
  await pc.page.is('the test that somebody wants', testIs('done'), 80_000);
  assert.equal(wholeTests(pc), before + 1);
});

/* ---------------------------------- what is missing ---------------------------------- */

test('FFmpeg is taken away: nothing goes to the server until it is back', async () => {
  const pc = await helper(newHome(), { first: QUICK });
  const id = itsId(pc);
  const aside = path.join(program, 'aside');
  fs.renameSync(ffmpeg, aside);
  try {
    const { status, full } = await pc.page.is('that it is broken', (p) => p.status?.broken === 'ffmpeg' && p.status.link === 'away');
    assert.deepEqual([status!.films, full.hardware!.test], [0, 'broken']);
    await until('its line to be gone', () => !workerOnline(id));
    home.asked.length = 0;
    await sleep(1500);
    assert.deepEqual(home.asked, []);
  } finally {
    fs.renameSync(aside, ffmpeg);
  }
  await ready(pc);
});

test('"Change server" while nothing goes to the server: it hears of it all the same, and when it isn\'t there the log says who has to be told', async (t) => {
  const there = await another(t);
  const [near, far] = [await helper(newHome(), { first: QUICK }), await helper(newHome(), { first: QUICK, port: there.port })];
  const [left, stays] = [itsId(near), itsId(far)];
  const aside = path.join(program, 'aside');
  fs.renameSync(ffmpeg, aside);
  try {
    for (const { page } of [near, far]) await page.is('that it is broken', (p) => p.status?.broken === 'ffmpeg' && p.status.link === 'away');
    await there.closes();
    for (const pc of [near, far]) {
      await pc.page.press('forget');
      await pc.page.is('the servers', (p) => p.step === 'server', 8000);
      assert.equal(pc.stored().paired, null);
    }
    const heard = await Promise.all([near, far].map(({ page }) => page.is('whether the server has heard it', (p) => p.full.leaveHeard !== undefined)));
    assert.deepEqual(heard.map(({ full }) => [full.leaveHeard, full.left]), [[true, undefined], [false, getBranding().serverName]]);
  } finally {
    fs.renameSync(aside, ffmpeg);
  }
  assert.deepEqual([left, stays].map((id) => approvedComputers().some((c) => c.id === id)), [false, true]);
  assert.match(far.said(), /could not be told that this computer leaves it.* has to remove it there/);
  assert.doesNotMatch(near.said(), /could not be told/);
});

test('without the folder of its page, or without its key, it helps all the same, and the page comes when that is there', async (t) => {
  const pc = await helper();
  // (Asked now: whoever reads its database just when it starts again after a hard end can keep it from opening that.)
  const id = itsId(pc);
  await pc.kill();
  const [pages, aside] = ['pages', 'pages aside'].map((name) => path.join(program, name));
  fs.renameSync(pages, aside);
  t.after(() => fs.existsSync(aside) && fs.renameSync(aside, pages));
  fs.rmSync(path.join(pc.its.page, 'page.json'));
  const p = start(pc.its, [], { first: FIRST + QUICK });
  running.add(p);
  await until(() => `its line: ${p.said()}`, () => workerOnline(id), 30_000);
  assert.match(p.said(), /its page can't be shown: .*pages/i);
  const key = path.join(pc.its.key, 'page.key');
  const secret = fs.readFileSync(key);
  fs.writeFileSync(key, '');
  fs.renameSync(aside, pages);
  await until('that its key is no key', () => /page\.key/.test(p.said()));
  assert.ok(!fs.existsSync(path.join(pc.its.page, 'page.json')));
  fs.writeFileSync(key, secret);
  await until('its page', () => fs.existsSync(path.join(pc.its.page, 'page.json')));
});
