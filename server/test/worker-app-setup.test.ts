// Vibe Worker from its first start to "Ready": the real program, pressed through its own page as a browser does it, and a real server here that it helps. Its search is made
// up, for a computer has only one network, and what its hardware can do is found out by the real FFmpeg, but for how fast that is.
import { after, afterEach, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
type WorkerPage = import('../src/worker/workerPage.ts').WorkerPage;
type PageAction = import('../src/worker/workerPage.ts').PageAction;
type PairedServer = import('../src/worker/identity.ts').PairedServer;
type AskedServer = import('../src/worker/identity.ts').AskedServer;

process.env.VIBE_PAIR_THIS_COMPUTER = '1'; // both are on this computer
const { buildApp } = await import('../src/app.ts');
const { createUser } = await import('../src/services/auth.ts');
const { getBranding } = await import('../src/services/branding.ts');
const { config } = await import('../src/config.ts');
const { serverId, setKv } = await import('../src/services/settings.ts');
const { approve, decline, joinLimits, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { approvedComputers, saveApproved, serverKeys } = await import('../src/services/workers/computers.ts');
const { gateLimits } = await import('../src/services/workers/gate.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');
const { deleteWorker, workerOnline } = await import('../src/services/workers/registry.ts');
const { makeTicket } = await import('../src/worker/pageKeys.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { sleep, until } = await import('./film-fake.ts');
const { ask, filmJob, inLibrary, realFilm } = await import('./film-jobs.ts');
const { ffmpeg, newHome, program, start } = await import('./worker-app.ts');
const { goBetween } = await import('./worker-callers.ts');
const { json, pretends } = await import('./worker-computer.ts');
type Home = import('./worker-app.ts').Home;

const MINUTE = 60_000;

/* ---------------------------------- the server ---------------------------------- */

/** The server's clock is so much ahead. */
let ahead = 0;
const now = performance.now.bind(performance);
mock.method(performance, 'now', () => now() + ahead);

/** This server at one more port. All that it is asked for there is noted. */
async function another(t?: TestContext) {
  const one = await buildApp();
  const asked: string[] = [];
  const note = (req: { url?: string }) => void asked.push(req.url!.replace(/^.*\//, ''));
  one.server.prependListener('request', note).prependListener('upgrade', note);
  await one.listen({ port: 0, host: '127.0.0.1' });
  t?.after(() => one.close());
  return { port: (one.server.address() as AddressInfo).port, asked, closes: () => one.close(), lines: () => one.websocketServer.clients.size, cut: () => one.websocketServer.clients.forEach((ws) => ws.terminate()) };
}
const home = await another();
setMayAsk(true);
const admin = await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
Object.assign(joinLimits, { begunPerAddress: 1000, begun: 1000, begunUnknownPlace: 1000 });
gateLimits.lines = 1000;
after(home.closes);

const theRequest = async () => {
  await until('somebody to ask', () => waiting().length === 1);
  return waiting()[0]!;
};

/* ---------------------------------- the computer ---------------------------------- */

/**
 * Runs before the program does. `found.json` in its home says which servers answer its search; `ahead.json` how much its clock is ahead; `approved.json` what happens when the
 * server says that it is approved, before the program can read that: it `ends` hard, or the word is `lost` with the line; with `breaks` something goes wrong in it that
 * nobody expects. A test of the speed says at once that it can't be measured. (What the search asks is in `asked.txt`.)
 */
const FIRST = `
  const { EventEmitter } = require('node:events');
  const [fs, os, net, path, dgram, child] = ['fs', 'os', 'net', 'path', 'dgram', 'child_process'].map((name) => require('node:' + name));
  const read = (name, or) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
    } catch {
      return or;
    }
  };
  const clock = Date.now;
  let ahead = 0;
  const look = () => void (ahead = read('ahead.json', 0));
  look();
  setInterval(look, 50).unref();
  const breaks = setInterval(() => {
    if (!fs.existsSync(path.join(__dirname, 'breaks'))) return;
    clearInterval(breaks);
    void Promise.reject(new Error('nobody waits for this'));
    throw new Error('something broke');
  }, 50).unref();
  Date.now = () => clock() + ahead;

  const { networkInterfaces } = os;
  os.networkInterfaces = () => ({ ...networkInterfaces(), athome: [{ address: '192.168.77.5', netmask: '255.255.255.0', family: 'IPv4', internal: false, mac: '', cidr: null }] });
  dgram.createSocket = () => {
    const socket = new EventEmitter();
    return Object.assign(socket, {
      unref: () => socket, close: () => {}, setBroadcast: () => {},
      bind: (_port, _address, done) => setImmediate(done),
      send: (question, _port, _to, done) => {
        fs.appendFileSync(path.join(__dirname, 'asked.txt'), String(question).trim() + '\\n');
        for (const server of read('found.json', [])) setImmediate(() => socket.emit('message', Buffer.from(JSON.stringify({ vibe: 'here', v: 1, ...server })), { address: '127.0.0.1', port: 8484 }));
        done();
      },
    });
  };

  const { push } = net.Socket.prototype;
  net.Socket.prototype.push = function (piece, ...more) {
    const what = piece?.includes('"approved"') && read('approved.json', null);
    if (what === 'ends') process.kill(process.pid, 'SIGKILL');
    if (what !== 'lost') return push.call(this, piece, ...more);
    this.destroy();
    return false;
  };

  const { spawn } = child;
  child.spawn = (file, args, ...more) => (args?.includes?.('-benchmark') ? spawn(process.execPath, ['-e', 'process.exit(1)'], ...more) : spawn(file, args, ...more));
`;

/** What its database has under this key. (One that was ended hard is put in order when it is opened next, and nobody can read meanwhile.) */
function row({ settings }: Home, key: string): unknown {
  const db = new DatabaseSync(path.join(settings, 'worker.db'), { readOnly: true, timeout: 5000 });
  try {
    const { value } = (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) ?? { value: 'null' }) as { value: string };
    return JSON.parse(value);
  } finally {
    db.close();
  }
}
const write = ({ home }: Home, name: string, what: unknown) => fs.writeFileSync(path.join(home, name), JSON.stringify(what));

/** Its page in a tab, once somebody has opened that with the key. */
async function tab(its: Home, { port, startId }: { port: number; startId: string }) {
  const origin = `http://127.0.0.1:${port}`;
  const ask = (at: string, headers: Record<string, string>, body?: object) =>
    fetch(`${origin}/local/${at}`, { headers: { ...headers, ...(body && { origin }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  const clock = path.join(its.home, 'ahead.json');
  const ticket = makeTicket(fs.readFileSync(path.join(its.key, 'page.key')), { startId, port, at: Date.now() + (fs.existsSync(clock) ? Number(fs.readFileSync(clock, 'utf8')) : 0) });
  const { secret } = (await (await ask('open', {}, { ticket })).json()) as { secret: string };
  const page = {
    state: async (secretOf: string | null = secret) => (await (await ask('state', secretOf === null ? {} : { 'x-vibe-tab': secretOf })).json()) as WorkerPage,
    press: async (what: PageAction, body: object = {}) => assert.equal((await ask(`do/${what}`, { 'x-vibe-tab': secret }, body)).status, 204, what),
    pause: async (on: boolean) => assert.equal((await ask('pause', {}, { on })).status, 204),
    /** The page, once it is like that. */
    is: async (what: string, ok: (p: WorkerPage & { full: NonNullable<WorkerPage['full']> }) => unknown, ms = 40_000) => {
      let last: WorkerPage | null = null;
      for (const begun = Date.now(); Date.now() - begun < ms; await sleep(50)) {
        last = await page.state();
        if (ok(last as Parameters<typeof ok>[0])) return last as Parameters<typeof ok>[0];
      }
      return assert.fail(`Waited ${ms} ms: ${what}. The page says ${JSON.stringify(last)}`);
    },
  };
  return page;
}

/** The program on this computer, and its page in a tab. `first`: more that runs before it. */
async function computer(its: Home = newHome(), { first = '', port = home.port } = {}) {
  write(its, 'found.json', [{ id: serverId(), name: getBranding().serverName, version: config.version, port }]);
  fs.writeFileSync(path.join(its.settings, 'test.json'), '{ "thisComputer": true }');
  const at = path.join(its.page, 'page.json');
  fs.rmSync(at, { force: true });
  const p = start(its, [], { first: FIRST + first });
  await until(() => `its page: ${p.said()}`, () => fs.existsSync(at) && fs.readFileSync(at, 'utf8').endsWith('}'), 30_000);
  const where = JSON.parse(fs.readFileSync(at, 'utf8')) as { port: number; startId: string };
  const page = await tab(its, where);
  const pc = {
    its, page, where, said: p.said, exitCode: p.exitCode,
    /** It is ended hard, as by a power cut, and started again. */
    again: async () => {
      await p.kill();
      return computer(its, { first, port });
    },
    kill: p.kill,
    /** What is stored there of its server. */
    stored: () => (row(its, 'workerServer') ?? {}) as { paired?: PairedServer | null; asked?: AskedServer | null },
    /** Its key at its server, by which that knows it. */
    key: () => (row(its, 'workerIdentity') as { publicKey: string }).publicKey,
  };
  running.add(pc);
  return pc;
}
type Computer = Awaited<ReturnType<typeof computer>>;
const running = new Set<{ kill(): Promise<void> }>();
afterEach(async () => {
  for (const { kill } of running) await kill();
  running.clear();
  saveApproved([]);
  await until('all lines to be gone', () => home.lines() === 0 && !waiting().length);
});

const isReady = ({ step, status: s }: WorkerPage) => step === 'status' && s?.link === 'ok' && !s.testing && !s.broken && !s.paused;
const ready = ({ page }: Computer) => page.is('Ready', isReady);
const at = (step: WorkerPage['step']) => (p: WorkerPage) => p.step === step;

/** From the start to where it asks a server that it has found. */
async function finds({ page }: Computer) {
  await page.press('name', { name: 'Garage PC' });
  const { full } = await page.is('a server', (p) => p.full.search?.found[0]);
  return full.search!.found[0]!;
}
/** It has asked, and both sides show a code. */
async function asks(pc: Computer) {
  await pc.page.press('connect', { key: (await finds(pc)).key });
  return code(pc);
}
async function code({ page }: Computer) {
  const { full } = await page.is('a code', (p) => p.full.pairing?.code);
  return full.pairing!.code!;
}
const approves = async () => approve((await theRequest()).id, admin);
/** A computer that this server knows and that is through with its setup. */
async function helper(...o: Parameters<typeof computer>) {
  const pc = await computer(...o);
  await asks(pc);
  await approves();
  await pc.page.is('the test', at('hardware'));
  await pc.page.press('continue', { step: 'hardware' });
  await pc.page.press('continue', { step: 'done' });
  await ready(pc);
  return pc;
}
const setsKeys = (keys: ReturnType<typeof newKeys>) => setKv('workerServerKey', { format: 1, ...keys });
const itsId = (pc: Computer) => approvedComputers().find(({ publicKey }) => publicKey === pc.key())!.id;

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
  await page.is('what was chosen, before it is so', (p) => p.full.mode === 'tray');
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
  t.after(() => void (ahead = 0));
  const pc = await computer();
  await asks(pc);
  ahead += 9 * MINUTE;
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
  await page.press('askAgain');
  await until('it to be asked again', () => heard.length === 2);
  await page.is('that it is still another one', (p) => p.full.server?.problem === 'another');
  assert.deepEqual([heard, waiting(), pc.stored().asked], [['ask', 'ask'], [], null]);

  const next = await another(t);
  await page.press('address', { text: `127.0.0.1:${next.port}` });
  await code(pc);
  await approves();
  await ready(pc);
  const { id, at: where } = pc.stored().paired!;
  assert.deepEqual([id, where], [serverId(), { url: `http://127.0.0.1:${next.port}`, found: false }]);
});

test('another computer has the same pairing: paired anew it is another one', async () => {
  const first = await helper();
  const id = itsId(first);
  const copy = newHome();
  await first.kill();
  for (const folder of ['settings', 'page'] as const) fs.cpSync(first.its[folder], copy[folder], { recursive: true });
  const [one, two] = [await computer(first.its), await computer(copy)];
  await ready(one);
  // (For its first 20 s that could be its own old line, after a power cut.)
  await sleep(300);
  write(copy, 'ahead.json', 30_000);
  await two.page.is('that there are two', (p) => p.status?.link === 'twice');
  await two.page.press('askAgain');
  await code(two);
  await approves();
  await ready(two);
  await ready(one);
  assert.notEqual(itsId(two), id);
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
  for (const passed of [0, 13]) {
    write(its, 'ahead.json', (passed + 4) * MINUTE);
    await pc.page.is('that there is no figure', testIs('unfinished'));
    write(its, 'ahead.json', (passed + 14) * MINUTE);
    await pc.page.is('that it is tried again', testIs('running'));
  }
  await sleep(2000);
  assert.match(pc.said(), /This computer went down while it was being tested/);
  assert.equal(wholeTests(pc), before);
  await pc.page.press('test');
  await pc.page.is('the test that somebody wants', testIs('done'), 80_000);
  assert.equal(wholeTests(pc), before + 1);
});

/* ---------------------------------- what is missing ---------------------------------- */

/** Its minutes last a tenth of a second. */
const QUICK = 'const every = setInterval; globalThis.setInterval = (f, ms, ...more) => every(f, ms === 60_000 ? 100 : ms, ...more);';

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
  // The same server again, from the beginning.
  await pc.page.press('connect', { key: full.search!.found[0]!.key });
  await code(pc);
  await approves();
  await pc.page.is('the test', (p) => p.step === 'hardware' && p.status?.link === 'ok');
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

/* ---------------------------------- the program beside it ---------------------------------- */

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
  setInterval(() => say({ type: 'state', battery: fs.existsSync('battery'), awake: false, cpu: [], sessions: [] }), 200);
  process.stdin.on('data', (d) => fs.appendFileSync('heard.txt', d)).on('end', () => process.exit());
`;
async function beside(port = home.port) {
  const its = newHome();
  fs.writeFileSync(path.join(its.home, 'beside.cjs'), BESIDE_ITSELF);
  const pc = await helper(its, { first: BESIDE, port });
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
