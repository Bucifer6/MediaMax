// Vibe Worker when what it has asked of a server ends without a yes: what the page says, and what goes to the server that it has.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { another, approves, at, code, computer, helper, ready, theRequest, write, type Computer } from './worker-app-page.ts';
import { newHome } from './worker-app.ts';
import { sleep, until } from './film-fake.ts';
import { json, pretends, saysWhoItIs } from './worker-computer.ts';
type WorkerPage = import('../src/worker/workerPage.ts').WorkerPage;

const { config } = await import('../src/config.ts');
const { serverId } = await import('../src/services/settings.ts');
const { decline } = await import('../src/services/workers/asking.ts');
const { saveApproved } = await import('../src/services/workers/computers.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');

/** What it waits for half a minute for comes soon: the next try, and the search for its server. */
const SOON = 'const later = setTimeout; globalThis.setTimeout = (f, ms, ...more) => later(f, ms > 25_000 && ms <= 30_000 ? 300 : ms, ...more);';

/** What the server says to a computer that asks, and when: to its `ask` itself, or once it has shown a code. Then what the page says of it. */
const ENDS: Record<string, { to: 'ask' | 'open'; says?: object; closes?: number; page: string }> = {
  declined: { to: 'open', says: { type: 'declined' }, page: 'declined' },
  expired: { to: 'open', says: { type: 'expired' }, page: 'expired' },
  off: { to: 'open', says: { type: 'off' }, page: 'off' },
  refused: { to: 'ask', says: { type: 'refused', why: 'too_many_waiting', retryAfter: 30 }, page: 'full' },
  'refused, for something about it': { to: 'ask', says: { type: 'refused', why: 'proxied' }, page: 'proxied' },
  'broken off': { to: 'ask', closes: 1011, page: 'brokenOff' },
  'broken off while it can be approved': { to: 'open', closes: 1011, page: 'brokenOff' },
  'another version': { to: 'ask', closes: 4011, page: 'serverTooOld' },
  'another address': { to: 'ask', says: {}, page: 'elsewhere' },
};
const says = (word: string) => ({ step, full }: WorkerPage) => step === 'approval' && (full!.pairing?.ended === word || full!.server?.problem === word);

/** A server with this server's name and id, or with others, and with a key of its own, which knows no computer. What it was asked is in `heard`. */
async function setUpAnew(t: TestContext, { to, says: last, closes: code, page }: (typeof ENDS)[string], on = 0, { id, name } = { id: serverId(), name: 'Vibe' }) {
  const keys = newKeys();
  const heard: string[] = [];
  let over = () => {};
  const port: number = await pretends({ after: (f: () => void) => t.after((over = f)) } as unknown as TestContext, (_req, res) => json(res, 200, { id, name, version: config.version, setupRequired: false }), (ws, tell) => ws.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as { type: 'link' | 'ask' | 'open'; key: string; nonce: string };
    heard.push(m.type);
    if (m.type === 'link') return tell(saysWhoItIs(m, { id, keys, address: `127.0.0.1:${port}`, state: 'unknown' }));
    if (m.type === 'open') tell({ type: 'waiting', forMs: 600_000 });
    if (m.type !== to) return tell({ type: 'offer', v: 1, id, name, key: keys.publicKey, nonce: crypto.randomBytes(32).toString('base64url'), address: `127.0.0.1:${port}` });
    if (page === 'elsewhere') return tell({ type: 'offer', v: 1, id, name, key: keys.publicKey, nonce: crypto.randomBytes(32).toString('base64url'), address: '192.168.1.20:8484' });
    if (last) tell(last);
    if (code) ws.close(code);
  }), on);
  return { port, heard, closes: () => over() };
}

/** Its server has another key for a while, and the computer asks that one. It isn't let in, and that stands on its page. */
async function asksInVain(t: TestContext, pc: Computer, there: Awaited<ReturnType<typeof another>>, how: string) {
  const end = ENDS[how]!;
  await there.closes();
  const posing = await setUpAnew(t, end, there.port);
  await pc.page.is('that it has another key', (p) => p.status?.link === 'posing');
  await pc.page.press('askAgain');
  await pc.page.is(how, says(end.page));
  // Its own server is tried again, and until that is there the last word stays.
  const { length } = posing.heard;
  await until(`its line (${how})`, () => posing.heard.slice(length).filter((what) => what === 'link').length > 1, 20_000);
  assert.ok(says(end.page)(await pc.page.state()), how);
  return posing;
}

for (const [where, moves] of [['where it was', false], ['at another address', true]] as const) {
  test(`it has asked in vain, and the server that it has is back ${where}: it is ready again, and nobody has pressed anything`, { timeout: 240_000 }, async (t) => {
    let there = await another(t);
    let pc = await helper(newHome(), { first: SOON, port: there.port });
    for (const how of Object.keys(ENDS)) {
      // (A computer may have five codes in ten minutes, and this is the way to have more.)
      pc = await pc.again();
      write(pc.its, 'found.json', [{ id: serverId(), name: 'Vibe', version: config.version, port: there.port }]);
      await ready(pc);
      const { paired } = pc.stored();
      const posing = await asksInVain(t, pc, there, how);
      posing.closes();
      there = await another(t, moves ? 0 : there.port);
      write(pc.its, 'found.json', [{ id: serverId(), name: 'Vibe', version: config.version, port: there.port }]);
      const { full } = await ready(pc);
      assert.deepEqual([full.pairing, full.server!.url], [null, `http://127.0.0.1:${there.port}`], how);
      assert.deepEqual(pc.stored(), { format: 1, asked: null, paired: { ...paired, at: { ...paired!.at, url: `http://127.0.0.1:${there.port}` } } }, how);
      assert.ok(!there.asked.includes('pair'), how);
    }
  });
}

test('it has asked in vain and has no server yet: that stays until somebody presses, and no line goes anywhere', { timeout: 120_000 }, async (t) => {
  let pc = await computer(newHome(), { first: SOON });
  await pc.page.press('name', { name: 'Garage PC' });
  for (const [how, end] of Object.entries(ENDS)) {
    const server = await setUpAnew(t, end);
    pc = await pc.again();
    write(pc.its, 'found.json', [{ id: serverId(), name: 'Vibe', version: config.version, port: server.port }]);
    const { full } = await pc.page.is('the server', (p) => p.full.search?.found.find(({ url }) => url.endsWith(`:${server.port}`)));
    await pc.page.press('connect', { key: full.search!.found.find(({ url }) => url.endsWith(`:${server.port}`))!.key });
    await pc.page.is(how, says(end.page));
    server.heard.length = 0;
    await sleep(1000);
    assert.ok(says(end.page)(await pc.page.state()), how);
    assert.deepEqual([server.heard, pc.stored().paired ?? null, pc.stored().asked ?? null], [[], null, null], how);
    await pc.page.press('stop');
    assert.equal((await pc.page.state()).step, 'server', how);
    server.closes();
  }
});

/* ---------------------------------- where it asks again ---------------------------------- */

/** It leaves its server, and is paired with it once more by an address that somebody types. */
async function pairsByHand(pc: Computer, port: number) {
  await pc.page.press('forget');
  await pc.page.is('the step of the server', at('server'));
  write(pc.its, 'found.json', []);
  await pc.page.press('address', { text: `127.0.0.1:${port}` });
  const { full } = await pc.page.is('the server that was typed', (p) => p.full.server);
  await pc.page.press('connect', { key: full.server!.key });
  await code(pc);
  await approves();
  await pc.page.is('the test', at('hardware'));
  await pc.page.press('continue', { step: 'hardware' });
  await pc.page.press('continue', { step: 'done' });
  await ready(pc);
  assert.equal(pc.stored().paired!.at.found, false);
}

test('its server has moved and doesn\'t know it any more: "Ask again" goes to where it was refused', { timeout: 120_000 }, async (t) => {
  for (const how of ['found', 'typed', 'asked in vain before', 'paired by a typed address, and declined before']) {
    const old = await another(t);
    const pc = await helper(newHome(), { first: SOON, port: old.port });
    const byHand = how.startsWith('paired by a typed address');
    if (byHand) await pairsByHand(pc, old.port);
    const posing = how.endsWith(' before') ? await asksInVain(t, pc, old, byHand ? 'declined' : 'broken off') : null;
    posing?.closes();
    await old.closes();
    saveApproved([]);
    const there = await another(t);
    if (how === 'typed') {
      write(pc.its, 'found.json', []);
      await pc.page.press('address', { text: `127.0.0.1:${there.port}` });
    } else write(pc.its, 'found.json', [{ id: serverId(), name: 'Vibe', version: config.version, port: there.port }]);
    if (posing) await until('it to be refused there', () => there.asked.includes('link'), 20_000);
    else await pc.page.is('that it isn\'t known there', (p) => p.status?.link === 'unknown');
    await sleep(200);
    await pc.page.press('askAgain');
    await code(pc);
    assert.deepEqual(there.asked.filter((what) => what === 'pair'), ['pair'], how);
    await approves();
    await ready(pc);
    assert.equal(pc.stored().paired!.at.url, `http://127.0.0.1:${there.port}`, how);
    await pc.kill();
    saveApproved([]);
  }
});

test('the line has tried a typed address before "Ask again" asks there: without a yes the next press goes there as well, though another server is at the old address', { timeout: 120_000 }, async (t) => {
  for (const how of ['declined', 'started again meanwhile', 'started again, and the version before had written it down']) {
    const old = await another(t);
    let pc = await helper(newHome(), { first: SOON, port: old.port });
    await old.closes();
    saveApproved([]);
    const there = await another(t);
    write(pc.its, 'found.json', []);
    await pc.page.press('address', { text: `127.0.0.1:${there.port}` });
    await pc.page.is('that it isn\'t known there', (p) => p.status?.link === 'unknown');
    await pc.page.press('askAgain');
    await code(pc);
    const posing = await setUpAnew(t, { to: 'open', page: '' }, old.port);
    if (how === 'declined') decline((await theRequest()).id);
    else {
      await pc.kill();
      if (how.endsWith('written it down')) {
        // That one only knew where it was and that no search had found it.
        const db = new DatabaseSync(path.join(pc.its.settings, 'worker.db'));
        db.exec("UPDATE settings SET value = json_remove(value, '$.asked.at.typed') WHERE key = 'workerServer'");
        db.close();
      }
      pc = await computer(pc.its, { first: SOON, port: old.port });
    }
    await pc.page.is(how, says(how === 'declined' ? 'declined' : 'brokenOff'));
    await until('it to be refused at the old address', () => posing.heard.includes('link'), 20_000);
    await sleep(200);
    await pc.page.press('askAgain');
    await code(pc);
    const typed = !how.endsWith('written it down');
    assert.deepEqual([there.asked.filter((what) => what === 'pair').length, posing.heard.includes('ask')], typed ? [2, false] : [1, true], how);
    if (typed) {
      await approves();
      await ready(pc);
      // (That it was typed says nothing any more once it is the address of its server.)
      assert.deepEqual(pc.stored().paired!.at, { url: `http://127.0.0.1:${there.port}`, found: false }, how);
    }
    await pc.kill();
    posing.closes();
    saveApproved([]);
  }
});

/* ---------------------------------- whom it has asked ---------------------------------- */

test('another server answers where its own was: beside the code stands the name of the one that has the request, and which one was there before', { timeout: 60_000 }, async (t) => {
  const there = await another(t);
  const pc = await helper(newHome(), { first: SOON, port: there.port });
  const { paired } = pc.stored();
  await there.closes();
  const other = await setUpAnew(t, { to: 'open', page: '' }, there.port, { id: 'holiday', name: 'Holiday house' });
  const before = await pc.page.is('that it has another key', (p) => p.status?.link === 'posing');
  assert.equal(before.serverName, paired!.name);
  await pc.page.press('askAgain');
  await code(pc);
  const { serverName, full } = await pc.page.state();
  assert.deepEqual([serverName, full!.server!.name, full!.server!.id, full!.pairing!.insteadOf], ['Holiday house', 'Holiday house', 'holiday', paired!.name]);
  assert.equal(full!.server!.url, `http://127.0.0.1:${there.port}`);
  await pc.page.press('stop');
  const after = await pc.page.state();
  assert.deepEqual([after.serverName, after.full!.pairing, pc.stored().paired], [paired!.name, null, paired]);
  assert.ok(other.heard.includes('open'));
});
