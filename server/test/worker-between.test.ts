// Somebody between a server and a computer that is to help it, with a real server and the real programs of that computer: when it asks to join, and at every later line.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
type ServerAddress = import('../src/worker/main.ts').ServerAddress;

process.env.VIBE_PAIR_THIS_COMPUTER = '1'; // both are on this computer
const { buildApp } = await import('../src/app.ts');
const { createUser } = await import('../src/services/auth.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { serverId } = await import('../src/services/settings.ts');
const { approve, joinLimits, setMayAsk, waiting } = await import('../src/services/workers/asking.ts');
const { computerWithKey, serverKeys } = await import('../src/services/workers/computers.ts');
const { newKeys, openSays, promiseOf, signed } = await import('../src/services/workers/proof.ts');
const { until } = await import('./film-fake.ts');
const { ask, filmJob, inLibrary, sourceFile } = await import('./film-jobs.ts');
const { goBetween, lineTo, runsIn } = await import('./worker-callers.ts');
const { computer, computers, json, pretends, saysWhoItIs } = await import('./worker-computer.ts');
type Computer = import('./worker-computer.ts').Computer;

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
const admin = await createUser({ username: 'lets-computers-in', password: 'pw-123456', isAdmin: true });
setMayAsk(true);
joinLimits.begunPerAddress = 50; // (all of these tests come from one)
afterEach(async () => {
  for (const c of computers) c.tell({ stop: true });
  await until('all lines to be gone', () => app.websocketServer.clients.size === 0 && !waiting().length);
});
after(() => app.close());

const found = (to: number): ServerAddress => ({ url: `http://127.0.0.1:${to}`, found: true });
const typed = (to: number, more: { agreed?: true } = {}): ServerAddress => ({ url: `http://127.0.0.1:${to}`, found: false, ...more });
/** It asks there, a person compares the codes, and an administrator approves. Answers the server as it is stored now. */
async function joins(pc: Computer, to: ServerAddress) {
  pc.asks(to);
  assert.equal((await pc.hears('waiting')).code, waiting()[0].code);
  approve(waiting()[0].id, admin);
  return (await pc.hears('approved')).stored.paired!;
}
/** It begins to help the server that it knows, at this address. */
async function helpsAt(pc: Computer, at: ServerAddress) {
  await pc.stored({ keeps: { ...(await pc.stored()).paired!, at } });
  await pc.helps();
}
async function ends(pc: Computer) {
  pc.tell({ stop: true });
  await pc.is('left');
}

test('somebody passes everything on, before a server in a container, which can\'t see that: the computer finds out by the address, and only a person can agree to it', async () => {
  runsIn.container = true;
  const there = await goBetween(port);
  const other = { says: `127.0.0.1:${port}`, dialled: `127.0.0.1:${there}` };
  const pc = await computer();
  for (const to of [found(there), typed(there)]) {
    pc.asks(to);
    const { says, dialled } = await pc.hears('otherAddress');
    assert.deepEqual({ says, dialled }, other);
  }

  // Approved without anybody in between, then one is there.
  await joins(pc, typed(port));
  for (const to of [found(there), typed(there)]) {
    await helpsAt(pc, to);
    assert.deepEqual(await pc.is('refused', 'otherAddress'), { state: 'refused', why: 'otherAddress', says: other.says });
    await ends(pc);
  }

  // Such an address is one that a person knows: a port of the container's host.
  const { at } = await joins(pc, typed(there, { agreed: true }));
  assert.deepEqual(at, typed(there, { agreed: true }));
  await pc.helps();
  await pc.is('connected');
  const { id } = computerWithKey((await pc.stored()).key)!;
  const job = filmJob({ input: inLibrary(sourceFile()) });
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'garage', label: 'Garage PC', workerId: id, physicalKey: `worker:${id}:cpu` }] });
  job.start(0);
  for (const part of [0, 1]) await ask(job, part);
  job.stop();
});

test('somebody passes everything on, before a server that isn\'t in a container: that one refuses, whatever a person has agreed to', async () => {
  const there = await goBetween(port);
  const pc = await computer();
  pc.asks(typed(there, { agreed: true }));
  assert.equal((await pc.hears('refused')).why, 'proxied');

  await joins(pc, found(port));
  let code = 0;
  const lines = (ws: { on(what: 'close', heard: (code: number) => void): void }) => {
    const close = (ws as unknown as { close: (code: number) => void }).close.bind(ws);
    (ws as unknown as { close: (code: number, why: string) => void }).close = (c) => close((code = c));
  };
  app.websocketServer.on('connection', lines);
  await helpsAt(pc, typed(there, { agreed: true }));
  await pc.is('refused', 'proxied');
  app.websocketServer.off('connection', lines);
  assert.equal(code, 4010);
});

test('somebody with keys of his own: the two codes differ, and later the computer finds another server there', async (t) => {
  const keys = newKeys();
  const older = (_req: unknown, res: Parameters<typeof json>[0]) => json(res, 404, { error: 'not_found' });
  const heard: string[] = [];
  const its: number = await pretends(t, older, (ws, says) => ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    heard.push(m.type);
    if (m.type === 'ask') says({ type: 'offer', v: 1, id: serverId(), name: 'Home', version: '1.0.69', key: keys.publicKey, nonce: newKeys().publicKey, address: `127.0.0.1:${its}` });
    if (m.type === 'open') says({ type: 'waiting', forMs: 60_000 });
    if (m.type === 'link') says(saysWhoItIs(m, { id: serverId(), keys, address: `127.0.0.1:${its}` }));
  }));
  // He asks the server himself meanwhile, under the same name.
  const nonce = Buffer.from(newKeys().publicKey, 'base64url');
  const line = await lineTo(port, '/api/v1/workers/pair');
  line.say({ type: 'ask', v: 1, name: 'Garage PC', host: 'garage', version: '1.0.69', platform: 'linux', arch: 'x64', port: line.own, key: keys.publicKey, promise: promiseOf(Buffer.from(keys.publicKey, 'base64url'), nonce).toString('base64url') });
  await until('the offer', () => line.heard.length === 1);
  const [offer] = line.heard;
  const talk = { serverId: offer.id, server: Buffer.from(offer.key, 'base64url'), worker: Buffer.from(keys.publicKey, 'base64url'), workerNonce: nonce, serverNonce: Buffer.from(offer.nonce, 'base64url'), address: offer.address };
  line.say({ type: 'open', nonce: nonce.toString('base64url'), proof: signed(openSays(talk), keys.privateKey) });
  await until('the request', () => waiting().length === 1);

  const pc = await computer();
  pc.asks(found(its));
  const { code } = await pc.hears('waiting');
  assert.match(code, /^\d{6}$/);
  assert.notEqual(code, waiting()[0].code);
  await pc.stored({ stop: true });
  line.ws.terminate();
  await until('his request to be gone', () => !waiting().length);

  const paired = await joins(pc, found(port));
  assert.equal(paired.key, serverKeys().publicKey);
  heard.length = 0;
  await helpsAt(pc, found(its));
  await pc.is('refused', 'changed');
  assert.deepEqual([heard, (await pc.stored()).paired], [['link'], { ...paired, at: found(its) }]);
});
