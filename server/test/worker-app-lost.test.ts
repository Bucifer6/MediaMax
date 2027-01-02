// Vibe Worker when its server doesn't know it any more, when another computer has its pairing, and when its server is somewhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { another, approves, at, code, computer, helper, home, itsId, ready, theRequest, write } from './worker-app-page.ts';
import { newHome } from './worker-app.ts';
import { sleep, until } from './film-fake.ts';
import { goBetween } from './worker-callers.ts';
import { json, pretends } from './worker-computer.ts';

const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { serverId, setKv } = await import('../src/services/settings.ts');
const { decline, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { saveApproved, serverKeys } = await import('../src/services/workers/computers.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');
const { deleteWorker } = await import('../src/services/workers/registry.ts');

const setsKeys = (keys: ReturnType<typeof newKeys>) => setKv('workerServerKey', { format: 1, ...keys });

/* ---------------------------------- its server doesn't know it any more ---------------------------------- */

test('removed, not recognised, or another key at the server: it asks again, and one yes makes it ready; after a no everything is as it was', async (t) => {
  let pc = await helper();
  const keys = serverKeys();
  const cases = {
    removed: () => void deleteWorker(itsId(pc)),
    unknown: () => {
      saveApproved([]);
      home.cut();
    },
    posing: () => {
      setsKeys(newKeys());
      home.cut();
    },
  };
  t.after(() => setsKeys(keys));
  for (const [link, comes] of Object.entries(cases)) {
    // (A computer may have five codes in ten minutes, and this is the way to have more.)
    pc = await pc.again();
    await ready(pc);
    comes();
    await pc.page.is(link, (p) => p.step === 'status' && p.status?.link === link);
    assert.match(pc.said(), /presses "Ask again"/, 'the log says it as well');
    const before = pc.stored().paired;
    await pc.page.press('askAgain');
    await code(pc);
    assert.deepEqual(pc.stored().paired, before, 'until there is a yes');
    decline((await theRequest()).id);
    await pc.page.is('the answer', (p) => p.full.pairing?.ended === 'declined');
    assert.deepEqual(pc.stored().paired, before);
    await pc.page.press('stop');
    await pc.page.is(`${link}, by its own line`, (p) => p.step === 'status' && p.status?.link === link);
    await pc.page.press('askAgain');
    await code(pc);
    await approves();
    await ready(pc);
    assert.equal(pc.stored().paired!.key, serverKeys().publicKey);
  }
});

test('an address typed while it asks its server anew: only that server is asked there, and another one is said to be another', async (t) => {
  const pc = await helper();
  const { page } = pc;
  deleteWorker(itsId(pc));
  await page.is('that it was removed', (p) => p.status?.link === 'removed');
  await page.press('askAgain');
  await code(pc);
  decline((await theRequest()).id);
  await page.is('the answer', (p) => p.full.pairing?.ended === 'declined');

  const asked: string[] = [];
  const info = (id: string) => (req: { url?: string }, res: Parameters<typeof json>[0]) => {
    asked.push(req.url!.replace(/^.*\//, ''));
    json(res, 200, { id, name: 'Holiday house', version: config.version, setupRequired: false });
  };
  const stranger = await pretends(t, info('another'));
  await page.press('address', { text: `127.0.0.1:${stranger}` });
  const { step, serverName, full } = await page.is('what is wrong with it', (p) => p.full.typed?.problem);
  assert.deepEqual([step, serverName, full.typed!.problem, full.pairing!.ended], ['approval', getBranding().serverName, 'another', 'declined']);
  assert.ok(asked.length && !asked.includes('pair'), String(asked));

  // This one says so only on the line, and is no more believed when it is asked again.
  const heard: string[] = [];
  const changes: number = await pretends(t, info(serverId()), (ws, says) => ws.on('message', (raw) => {
    const { type } = JSON.parse(String(raw)) as { type: string };
    heard.push(type);
    if (type === 'ask') says({ type: 'offer', v: 1, id: 'another', name: 'Holiday house', key: newKeys().publicKey, nonce: crypto.randomBytes(32).toString('base64url'), address: `127.0.0.1:${changes}` });
  }));
  await page.press('address', { text: `127.0.0.1:${changes}` });
  await page.is('that it is another one', (p) => p.full.server?.problem === 'another');
  await page.press('address', { text: `127.0.0.1:${changes}` });
  await until('it to be asked again', () => heard.length === 2);
  await page.is('that it is still another one', (p) => p.full.server?.problem === 'another');
  assert.deepEqual([heard, waiting(), pc.stored().asked], [['ask', 'ask'], [], null]);

  // "Ask again" goes to its own server, which has refused its line, and not to that one.
  await page.is('that it was removed', (p) => p.status?.link === 'removed');
  await page.press('askAgain');
  await code(pc);
  decline((await theRequest()).id);
  await page.is('the answer', (p) => p.full.pairing?.ended === 'declined');
  assert.deepEqual(heard, ['ask', 'ask']);

  const next = await another(t);
  await page.press('address', { text: `127.0.0.1:${next.port}` });
  await code(pc);
  await approves();
  await ready(pc);
  const { id, at: where } = pc.stored().paired!;
  assert.deepEqual([id, where], [serverId(), { url: `http://127.0.0.1:${next.port}`, found: false }]);
});

test('another computer has the same pairing: it is another one from its yes on, also when that comes while it is off, and until then it is the one that it was', async (t) => {
  t.after(() => setMayAsk(true));
  const first = await helper();
  const id = itsId(first);
  const copy = newHome();
  await first.kill();
  for (const folder of ['settings', 'page'] as const) fs.cpSync(first.its[folder], copy[folder], { recursive: true });
  const [one, two] = [await computer(first.its), await computer(copy)];
  await ready(one);
  const old = one.key();
  let ahead = 0;
  const isTwice = async () => {
    // (For its first 20 s that could be its own old line, after a power cut.)
    await sleep(300);
    write(copy, 'ahead.json', (ahead += 30_000));
    await two.page.is('that there are two', (p) => p.status?.link === 'twice');
    assert.equal(two.key(), old);
  };
  await isTwice();

  // The server doesn't let it ask.
  setMayAsk(false);
  await two.page.press('askAgain');
  await two.page.is('why', (p) => p.full.pairing?.ended === 'off');
  await two.page.press('stop');
  await isTwice();
  setMayAsk(true);

  // A no, also when it asks once more from there.
  const seen = new Set([old]);
  for (const asked of [1, 2]) {
    await two.page.press('askAgain');
    await code(two);
    const { id: request, publicKey } = await theRequest();
    seen.add(publicKey);
    assert.equal(seen.size, 1 + asked, 'it asks as another computer each time');
    assert.equal(two.key(), old);
    decline(request);
    await two.page.is('the answer', (p) => p.full.pairing?.ended === 'declined');
  }
  await two.page.press('stop');
  await isTwice();

  // The yes comes just when it goes off.
  await two.page.press('askAgain');
  await code(two);
  write(copy, 'approved.json', 'ends');
  const { publicKey } = await theRequest();
  await approves();
  await two.exitCode();
  fs.rmSync(path.join(copy.home, 'approved.json'));
  assert.deepEqual([two.key(), two.stored().paired!.id], [old, serverId()], 'it doesn\'t know yet');
  const again = await two.again();
  await ready(again);
  await ready(one);
  assert.deepEqual([again.key(), again.stored().asked, one.key()], [publicKey, null, old]);
  assert.notEqual(itsId(again), id);
  assert.equal(itsId(one), id);
});

/* ---------------------------------- its server is somewhere else ---------------------------------- */

test('a server at a new address, which somebody types: it is still paired, and no new yes is needed', async (t) => {
  const there = await another(t);
  const pc = await computer();
  const { page } = pc;
  write(pc.its, 'found.json', []);
  await page.press('name', { name: 'Garage PC' });
  await page.press('address', { text: 'not an address!' });
  await page.is('what is wrong with it', (p) => p.full.typed?.problem === 'badAddress');
  await page.press('address', { text: `127.0.0.1:${there.port}` });
  const { full } = await page.is('that server', (p) => p.full.server);
  assert.deepEqual([full.typed, full.server!.id], [null, serverId()]);
  await page.press('connect', { key: full.server!.key });
  await code(pc);
  await approves();
  await page.is('the test', at('hardware'));
  await page.press('continue', { step: 'hardware' });
  await page.press('continue', { step: 'done' });
  await ready(pc);

  await there.closes();
  await page.is('that it is away', (p) => p.status?.link === 'away');
  const stranger = await pretends(t, (_req, res) => json(res, 200, { id: 'another', name: 'Holiday house', version: config.version, setupRequired: false }));
  await page.press('address', { text: `127.0.0.1:${stranger}` });
  await page.is('that this is another one', (p) => p.full.typed?.problem === 'another');
  const next = await another(t);
  await page.press('address', { text: `127.0.0.1:${next.port}` });
  const { full: { typed, confirm } } = await ready(pc);
  assert.deepEqual([typed, confirm, waiting()], [null, null, []]);
  assert.deepEqual(pc.stored().paired!.at, { url: `http://127.0.0.1:${next.port}`, found: false });
  assert.deepEqual(next.asked.filter((what) => what === 'pair'), []);
});

test('an address at which something fails that nobody expects: the page says that nothing was found, and asks no longer', async () => {
  const pc = await computer(newHome(), { first: "const { lookup } = dgram && require('node:dns'); require('node:dns').lookup = (name, ...o) => { if (name === 'nas') throw new Error('not now'); return lookup(name, ...o); };" });
  await pc.page.press('name', { name: 'Garage PC' });
  await pc.page.press('address', { text: 'nas' });
  const { full } = await pc.page.is('that it found nothing', (p) => p.full.typed?.problem, 5000);
  assert.deepEqual([full.typed, full.server], [{ text: 'nas', problem: 'nothing' }, null]);
  await until('the log to say so', () => /not now/.test(pc.said()));
});

test('a server behind something that passes everything on: whoever has typed its address is asked, once for each address', async () => {
  const pc = await computer();
  const { page } = pc;
  write(pc.its, 'found.json', []);
  process.env.KUBERNETES_SERVICE_HOST = '10.96.0.1';
  const [first, second] = [await goBetween(home.port), await goBetween(home.port)];
  await page.press('name', { name: 'Garage PC' });
  await page.press('address', { text: `127.0.0.1:${first}` });
  const { full } = await page.is('that server', (p) => p.full.server);
  await page.press('connect', { key: full.server!.key });
  const seen = `127.0.0.1:${home.port}`;
  assert.deepEqual((await page.is('the question', (p) => p.full.confirm)).full.confirm, { typed: `127.0.0.1:${first}`, seen });
  await page.press('stop');
  assert.equal((await page.state()).step, 'server');
  await page.press('address', { text: `127.0.0.1:${first}` });
  await page.press('connect', { key: (await page.is('that server', (p) => p.full.server)).full.server!.key });
  await page.is('the question', (p) => p.full.confirm);
  await page.press('goOn');
  await code(pc);
  await approves();
  await page.is('its line', (p) => p.step === 'hardware' && p.status?.link === 'ok');

  await page.press('address', { text: `127.0.0.1:${second}` });
  // (It has a line. The new address is tried when that is gone.)
  home.cut();
  assert.deepEqual((await page.is('the question', (p) => p.full.confirm)).full.confirm, { typed: `127.0.0.1:${second}`, seen });
  await page.press('goOn');
  await until('the new address to be stored', () => pc.stored().paired!.at.url.endsWith(`:${second}`));
  await page.is('its line', (p) => p.status?.link === 'ok' && !p.full.confirm);
});
