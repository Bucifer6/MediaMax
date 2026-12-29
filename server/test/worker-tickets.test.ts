// What a worker gets only at the address that its line comes from: tickets for one request (workers/tickets.ts), and the film and the uploads
// of its runs. The lines are real ones. They and the requests come from this computer, and X-Forwarded-For stands for where they come from.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { getNetwork, saveNetwork } = await import('../src/services/network.ts');
const { lineTiming } = await import('../src/services/workers/line.ts');
const reg = await import('../src/services/workers/registry.ts');
const { throughRelay } = await import('../src/services/workers/protocol.ts');
const { giveTicket, takeTicket } = await import('../src/services/workers/tickets.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { Relay, relayTiming } = await import('../src/worker/relay.ts');
const { cleanup, inLibrary, sourceFile } = await import('./film-jobs.ts');
const { REMOVE, sleep, until } = await import('./film-fake.ts');

const [HOME, OTHER] = ['192.168.1.5', '192.168.1.6'];
const NOT_NOW = '503 not_now';

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const server = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
after(() => app.close());

/** What a worker says besides the usual. Null for its port: it doesn't say that. */
interface Says { oneAddress?: true; port?: null }
/**
 * A line from this address, once the server has let it in; null: nobody says where it comes from. `at`: whom the worker connects to. `hello`: what it says
 * besides the usual.
 */
async function lineFrom(address: string | null, hello: { key: string; runs?: string[] } & Says, at = server) {
  const ws = new WebSocket(`${at.replace('http', 'ws')}/api/v1/workers/connect`, { headers: address === null ? {} : { 'x-forwarded-for': address } });
  cleanup.push(() => ws.terminate());
  const heard: any[] = [];
  ws.on('message', (m) => void heard.push(JSON.parse(String(m))));
  const [{ socket }] = await once(ws, 'upgrade');
  if (ws.readyState !== WebSocket.OPEN) await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: server, runs: [], port: socket.localPort, ...hello }));
  await until('the welcome', () => heard.length > 0);
  return { ws, heard };
}
/** A proxy on this computer that says nothing about whom it stands for. Answers its address. */
async function silentProxy(): Promise<string> {
  const proxy = net.createServer((client) => {
    const line = net.connect((app.server.address() as AddressInfo).port, '127.0.0.1');
    for (const [one, other] of [[client, line], [line, client]]) one.pipe(other).on('error', () => {}).on('close', () => one.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => void proxy.close());
  return `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
}

/** What the server says to a request from this address: its status, with its own word when it refuses. null: nobody says where it comes from. */
async function ask(url: string, address: string | null, { headers, ...o }: RequestInit = {}) {
  const answer = await fetch(url, { ...o, headers: { ...headers, ...(address === null ? {} : { 'x-forwarded-for': address }), ...(o.body && { 'content-type': 'application/octet-stream' }) } });
  const text = await answer.text();
  return answer.ok ? answer.status : `${answer.status} ${JSON.parse(text).error}`;
}

let computers = 0;
/** A computer whose worker is connected from this address. `keeps`: it says that all it asks for its runs comes from there. `at`: whom it connects to. */
async function computer(address: string | null, keeps: Says = { oneAddress: true }, at?: string) {
  const { worker: { id }, key } = reg.createWorker(`Garage PC ${++computers}`);
  cleanup.push(() => reg.deleteWorker(id));
  const line = await lineFrom(address, { key, ...keeps }, at);
  /** It has a new line, from this address. */
  const returns = (from: string, runs: string[] = []) => lineFrom(from, { key, ...keeps, runs });

  /** A film's run there, with what the converter asks the server for. */
  const film = async () => {
    const input = inLibrary(sourceFile());
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-one-address-'));
    cleanup.push(() => fs.rmSync(outDir, REMOVE));
    const run = reg.startRemoteJob(id, `film-${id}`, ['-i', input, '-hls_segment_filename', path.join(outDir, 'seg%d.ts'), path.join(outDir, 'ff.m3u8')], {
      input, outDir, film: { complete: () => false, has: () => false, tooLate: () => null, nameFor: (file) => file, arrived: () => {} },
    });
    const start = () => line.heard.find((m) => m.type === 'job.start' && m.jobId === run.jobId);
    await until('the run to be there', () => !!start());
    const args: string[] = start().args;
    const part = (n: number) => args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(n));
    return {
      input, run, args,
      read: (from: string | null) => ask(args[args.indexOf('-i') + 1], from),
      put: (n: number, from: string | null) => ask(part(n), from, { method: 'PUT', body: 'a part' }),
      remove: (n: number, from: string | null) => ask(part(n), from, { method: 'DELETE' }),
      /** What the server has of it. */
      made: () => fs.readdirSync(outDir).sort(),
    };
  };
  return { id, line, returns, film };
}

/* -------------------------------- tickets ------------------------------- */

test('a ticket is good once, for what it was given for, and from the address of its computer\'s line', async () => {
  const { id } = await computer(HOME);
  const ticket = giveTicket(id, 'network');
  for (const odd of [undefined, null, 5, '', [ticket], `${ticket}x`, ticket.slice(1)]) assert.equal(takeTicket(odd, 'network', HOME), null, JSON.stringify(odd));
  assert.equal(takeTicket(ticket, 'report' as 'network', HOME), null, 'for something else');
  assert.equal(takeTicket(ticket, 'network', OTHER), null, 'from another address');
  // (What somebody else has tried with it takes nothing from its computer.)
  assert.equal(takeTicket(ticket, 'network', `::ffff:${HOME}`), id);
  assert.equal(takeTicket(ticket, 'network', HOME), null, 'a second time');
});

test('a ticket is good for 30 s', async (t) => {
  const { id } = await computer(HOME);
  const tickets = [giveTicket(id, 'network'), giveTicket(id, 'network')];
  const now = performance.now();
  const clock = t.mock.method(performance, 'now', () => now + 29_000);
  assert.equal(takeTicket(tickets[0], 'network', HOME), id);
  clock.mock.mockImplementation(() => now + 31_000);
  assert.equal(takeTicket(tickets[1], 'network', HOME), null);
});

test('a ticket is gone with the line that it was given on', async () => {
  const w = await computer(HOME);
  /** One of two that are given on its present line. The other one shows that they are good there. */
  const given = () => {
    const [used, kept] = [giveTicket(w.id, 'network'), giveTicket(w.id, 'network')];
    assert.equal(takeTicket(used, 'network', HOME), w.id);
    return kept;
  };
  let ticket = given();
  const second = await w.returns(HOME);
  assert.equal(takeTicket(ticket, 'network', HOME), null, 'there is another line');

  ticket = given();
  second.ws.terminate();
  await until('the line to be gone', () => !reg.workerOnline(w.id));
  assert.equal(takeTicket(ticket, 'network', HOME), null, 'it has broken');

  const third = await w.returns(HOME);
  ticket = given();
  third.ws.send(JSON.stringify({ type: 'goodbye' }));
  await until('the goodbye', () => !reg.workerOnline(w.id));
  assert.equal(takeTicket(ticket, 'network', HOME), null, 'its worker has said goodbye');

  await w.returns(HOME);
  ticket = given();
  reg.deleteWorker(w.id);
  assert.equal(takeTicket(ticket, 'network', HOME), null, 'the computer was removed');
});

test('four tickets are open for each computer at most: with the fifth the oldest is gone', async () => {
  const [one, another] = [await computer(HOME), await computer(HOME)];
  const theirs = giveTicket(another.id, 'network');
  const tickets = Array.from({ length: 5 }, () => giveTicket(one.id, 'network'));
  assert.deepEqual(tickets.map((ticket) => takeTicket(ticket, 'network', HOME)), [null, one.id, one.id, one.id, one.id]);
  assert.equal(takeTicket(theirs, 'network', HOME), another.id);
});

/* --------------------------------- runs --------------------------------- */

test('at home a run\'s film and uploads are only for the address of its worker: any other hears "not now", and the run hears nothing of it', async () => {
  const { run, input, read, put, remove, made } = await (await computer(HOME)).film();
  assert.deepEqual([await put(0, HOME), await read(OTHER), await put(1, OTHER), await remove(0, OTHER)], [200, NOT_NOW, NOT_NOW, NOT_NOW]);
  assert.deepEqual([run.exited, run.sourceLost, made()], [false, false, ['seg0.ts']]);
  assert.deepEqual([await read(HOME), await put(1, HOME), await remove(0, HOME)], [200, 200, 200]);
  assert.deepEqual([run.sourceLost, made()], [false, ['seg1.ts']]);
  // A film that really can't be read is another matter.
  fs.rmSync(input);
  assert.equal(await read(OTHER), NOT_NOW);
  assert.equal(run.sourceLost, false);
  assert.equal(await read(HOME), '404 not_found');
  assert.equal(run.sourceLost, true);
});

test('an IPv4 address in the form of an IPv6 one is the same address', async () => {
  const mapped = `::ffff:${HOME}`;
  for (const [line, request] of [[mapped, HOME], [HOME, mapped]]) {
    const { read, put } = await (await computer(line)).film();
    assert.deepEqual([await read(request), await put(0, request), await read(OTHER)], [200, 200, NOT_NOW], `a line from ${line}`);
  }
});

test('a proxy also says the port, another one for each connection, or writes an IPv6 form in capitals: only the address counts', async () => {
  for (const line of [`${HOME}:50001`, `::ffff:${HOME}:50001`, `::FFFF:${HOME}`, HOME]) {
    const { id, film } = await computer(line);
    const { read, put, remove } = await film();
    assert.deepEqual([await read(`${HOME}:50002`), await put(0, `${HOME}:50003`), await remove(0, `::FFFF:${HOME}`), await read(HOME)], [200, 200, 200, 200], `a line from ${line}`);
    assert.deepEqual([await read(`${OTHER}:50001`), await put(1, OTHER)], [NOT_NOW, NOT_NOW], `a line from ${line}`);
    assert.equal(takeTicket(giveTicket(id, 'network'), 'network', `${HOME}:50004`), id);
  }
});

test('the first request of a run that is refused leaves a line in the log, with the computer\'s name and both addresses, and nothing that would let anybody in', async () => {
  const w = await computer(HOME);
  const name = reg.workerName(w.id);
  const lines = () => recentLogLines(5000).filter((l) => l.includes(name) && l.includes(OTHER));
  const first = await w.film();
  assert.deepEqual([await first.read(HOME), lines()], [200, []]);
  assert.deepEqual([await first.read(OTHER), await first.put(0, `${OTHER}:50001`), await first.remove(0, OTHER), await first.read(OTHER)], [NOT_NOW, NOT_NOW, NOT_NOW, NOT_NOW]);
  assert.equal(lines().length, 1);
  assert.match(lines()[0], new RegExp(`\\[WARN\\] workers: Worker ${name} is connected from 192\\.168\\.1\\.5, .* 192\\.168\\.1\\.6\\b`));
  // Its film goes on in another run.
  const second = await w.film();
  assert.deepEqual([await second.put(0, HOME), await second.put(1, OTHER), await second.read(OTHER)], [200, NOT_NOW, NOT_NOW]);
  assert.equal(lines().length, 2);
  const secrets = [first, second].map(({ args }) => new URL(args[args.indexOf('-i') + 1]).pathname.split('/').at(-1)!);
  for (const secret of [...secrets, '/api/', server]) assert.ok(secret.length > 4 && !lines().some((l) => l.includes(secret)), secret);
});

test('a line that is gone: its address stays the one for its runs until the worker is back, from wherever that is', async () => {
  const w = await computer(HOME);
  const { run, read, put, made } = await w.film();
  w.line.ws.terminate();
  await until('the line to be gone', () => run.away === 'line');
  assert.deepEqual([await read(HOME), await put(0, HOME), await read(OTHER), await put(1, OTHER)], [200, 200, NOT_NOW, NOT_NOW]);
  const { heard } = await w.returns(OTHER, [run.jobId]);
  assert.deepEqual(heard[0].runs, [{ jobId: run.jobId, do: 'keep' }]);
  assert.deepEqual([await read(OTHER), await put(1, OTHER), await read(HOME), await put(2, HOME)], [200, 200, NOT_NOW, NOT_NOW]);
  assert.deepEqual([run.exited, run.sourceLost, made()], [false, false, ['seg0.ts', 'seg1.ts']]);
});

test('over the internet one computer can have several addresses: a run and a ticket are taken from any, until its worker is at home', async () => {
  const w = await computer('203.0.113.9');
  const { run, read, put } = await w.film();
  assert.deepEqual([await read('203.0.113.10'), await put(0, '203.0.113.10')], [200, 200]);
  assert.equal(takeTicket(giveTicket(w.id, 'network'), 'network', '203.0.113.10'), w.id);
  await w.returns(HOME, [run.jobId]);
  assert.deepEqual([await read('203.0.113.10'), await put(1, '203.0.113.10'), await read(HOME)], [NOT_NOW, NOT_NOW, 200]);
});

test('a worker that doesn\'t say that it keeps to one address: as ever, also at home', async () => {
  const w = await computer(HOME, {});
  const { read, put, remove } = await w.film();
  assert.deepEqual([await read(OTHER), await put(0, OTHER), await remove(0, OTHER)], [200, 200, 200]);
  assert.equal(takeTicket(giveTicket(w.id, 'network'), 'network', OTHER), w.id);
});

test('a proxy names the worker for its requests, but nobody for its line (a separate location for WebSockets): what comes through that proxy can be the worker, at home and over the internet', async (t) => {
  const usual = { ...lineTiming };
  t.after(() => void Object.assign(lineTiming, usual));
  Object.assign(lineTiming, { ms: 100, maxBytes: 100_000 });
  const w = await computer(null, undefined, await silentProxy());
  const { run, read, put, remove, made } = await w.film();
  for (const [n, from] of [HOME, '203.0.113.9'].entries()) {
    assert.deepEqual([await read(from), await put(n, from), await put(5, from), await remove(5, from)], [200, 200, 200, 200], from);
    // The test of its line.
    assert.equal(await ask(`${server}/api/v1/workers/line`, from, { headers: { 'x-worker-ticket': giveTicket(w.id, 'network') } }), 200, from);
  }
  assert.deepEqual([run.exited, run.sourceLost, made()], [false, false, ['seg0.ts', 'seg1.ts']]);
  // Whatever comes to this server in another way isn't the worker.
  assert.deepEqual([reg.fromItsLine(w.id, HOME, '127.0.0.1'), reg.fromItsLine(w.id, HOME, HOME), reg.fromItsLine(w.id, HOME, '10.0.0.7')], [true, false, false]);
  // It is back, and the proxy names it for its line as well by now.
  await w.returns(HOME, [run.jobId]);
  assert.deepEqual([await read(HOME), await read(OTHER)], [200, NOT_NOW]);
});

for (const [what, line, its] of [
  ['a proxy names the worker for its line as well', async () => computer(HOME, undefined, await silentProxy()), HOME],
  ['the worker runs on the proxy\'s computer, and is connected without the proxy', () => computer(null), null],
  ['the worker runs on the proxy\'s computer, and the proxy names it', async () => computer('127.0.0.1', undefined, await silentProxy()), '127.0.0.1'],
  ['nobody names the worker for its line, and it doesn\'t say its port', async () => computer(null, { oneAddress: true, port: null }, await silentProxy()), null],
] as const) {
  test(`${what}: that another computer comes through the same proxy doesn't make it the worker`, async () => {
    const w = await line();
    const { read, put, remove, made } = await w.film();
    assert.deepEqual([await read(OTHER), await put(0, OTHER), await remove(0, OTHER)], [NOT_NOW, NOT_NOW, NOT_NOW]);
    const ticket = giveTicket(w.id, 'network');
    assert.equal(await ask(`${server}/api/v1/workers/line`, OTHER, { headers: { 'x-worker-ticket': ticket } }), '401 unauthorized');
    assert.deepEqual([await read(its), await put(1, its), made()], [200, 200, ['seg1.ts']]);
    assert.equal(takeTicket(ticket, 'network', its ?? '127.0.0.1'), w.id);
  });
}

test('the list of trusted proxies changes while a worker is connected through one of them: its runs go on, on the same line', async () => {
  const [usual, { mode, trustedProxies }] = [{ ...workerSocketTiming }, getNetwork()];
  cleanup.push(() => {
    Object.assign(workerSocketTiming, usual);
    saveNetwork({ mode, trustedProxies });
  });
  workerSocketTiming.keeps = { pingMs: 250, quietMs: 10_000 };
  const w = await computer(HOME);
  const { run, read, put, made } = await w.film();
  const ticket = giveTicket(w.id, 'network');
  /** What the worker's own requests hear in the end. (Just after the change it can be "not now", which its relay waits out.) */
  const soon = async (n: number) => {
    const end = Date.now() + 5000;
    for (;;) {
      const said = [await read(HOME), await put(n, HOME)];
      if (said.every((s) => s === 200) || Date.now() > end) return said;
      await sleep(20);
    }
  };
  assert.deepEqual([await read(HOME), await put(0, HOME), await read(OTHER)], [200, 200, NOT_NOW]);

  // The proxy, which is this computer, is believed no longer: all that comes through it comes from 127.0.0.1 now, whoever sent it.
  saveNetwork({ mode: 'proxy', trustedProxies: ['10.0.0.1'] });
  assert.deepEqual(await soon(1), [200, 200], 'not believed any more');
  assert.equal(await read(OTHER), 200);
  assert.equal(takeTicket(ticket, 'network', '127.0.0.1'), w.id);

  saveNetwork({ trustedProxies: ['loopback'] });
  assert.deepEqual(await soon(2), [200, 200], 'believed again');
  assert.deepEqual([await read(OTHER), await put(3, OTHER)], [NOT_NOW, NOT_NOW]);
  assert.deepEqual([w.line.ws.readyState, w.line.heard.filter((m) => m.type === 'welcome').length], [WebSocket.OPEN, 1]);
  assert.deepEqual([run.exited, run.sourceLost, made()], [false, false, ['seg0.ts', 'seg1.ts', 'seg2.ts']]);
});

test('only the present line says where a worker is: not one that it has replaced, nor one that is gone', () => {
  const { worker: { id } } = reg.createWorker('Garage PC with two lines');
  cleanup.push(() => reg.deleteWorker(id));
  const hello = { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: server, oneAddress: true } as const;
  const [before, present] = [() => {}, () => {}];
  const from = () => [HOME, OTHER].filter((address) => reg.fromItsLine(id, address));
  // (The first one is still open here: its worker's network is gone.)
  for (const line of [before, present]) reg.attach(id, { ...hello, runs: [] }, line, () => {}, HOME);
  reg.lineComesFrom(id, before, OTHER);
  assert.deepEqual(from(), [HOME]);
  reg.lineComesFrom(id, present, OTHER);
  assert.deepEqual(from(), [OTHER]);
  reg.detach(id, present);
  reg.lineComesFrom(id, present, HOME);
  assert.deepEqual(from(), [OTHER]);
});

test('a film that is being opened when its worker comes back from another address isn\'t sent to the one before', async () => {
  const w = await computer(HOME);
  const { run, input, read } = await w.film();
  // The disk says only after that that the film is there.
  const { stat } = fs.promises;
  cleanup.push(() => void (fs.promises.stat = stat));
  let says: (() => void) | undefined;
  fs.promises.stat = (async (file: string) => {
    if (path.basename(file) === path.basename(input) && !says) await new Promise<void>((resolve) => (says = resolve));
    return stat(file);
  }) as unknown as typeof stat;
  const answer = read(HOME);
  await until('the disk to be asked', () => !!says);
  await w.returns(OTHER, [run.jobId]);
  says!();
  assert.equal(await answer, NOT_NOW);
  assert.equal(run.sourceLost, false);
  assert.equal(await read(OTHER), 200);
});

test('for some seconds the relay can\'t use the address of its line: the film and its parts wait for that, and all of them arrive', { skip: process.platform === 'darwin' && 'macOS has only 127.0.0.1' }, async (t) => {
  const usual = { ...relayTiming };
  cleanup.push(() => void Object.assign(relayTiming, usual));
  Object.assign(relayTiming, { againMs: 20, withoutMs: 500 });
  // What stands for the network at home: 127.0.0.2 is where the line comes from, and 127.0.0.1 what the system chooses without that.
  const ADDRESSES: Record<string, string> = { '127.0.0.2': HOME, '127.0.0.1': OTHER };
  /**
   * What the server has said to each request, by the address that it came from. It refuses an upload before it has read it, and ends the
   * line with that: whoever still sends it then often hears nothing of the answer.
   */
  const said: Record<string, string[]> = { [HOME]: [], [OTHER]: [] };
  const network = http.createServer((req, res) => {
    const address = ADDRESSES[req.socket.remoteAddress!];
    const chunks: Buffer[] = [];
    req.on('data', (d: Buffer) => void chunks.push(d)).on('end', () => {
      let heard = false;
      http.request(`${server}${req.url}`, { method: req.method, headers: { ...req.headers, 'x-forwarded-for': address } }, (answer) => {
        heard = true;
        said[address].push(`${req.method} ${answer.statusCode}`);
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
      }).on('error', () => {
        if (!heard) said[address].push(`${req.method} nothing`);
        res.destroy();
      }).end(Buffer.concat(chunks));
    });
  });
  await new Promise<void>((resolve) => network.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    network.closeAllConnections();
    network.close();
  });

  const { run, input, args, made } = await (await computer(HOME)).film();
  const FILM = Buffer.alloc(3_000_000, 'a longer film');
  fs.writeFileSync(input, FILM);
  const relay = await Relay.start(`http://127.0.0.1:${(network.address() as AddressInfo).port}`);
  cleanup.push(() => relay.close());
  const command = throughRelay(args, server, relay.url);
  const over: string[] = [];
  const there = relay.open(command.media, command.out, { begun: () => {}, alive: () => {}, over: (why) => void over.push(why) });
  relay.newLine('127.0.0.1', '127.0.0.2');

  let away = true;
  const { request } = http;
  t.mock.method(http, 'request', (url: URL, o: http.RequestOptions, answer?: (res: http.IncomingMessage) => void) =>
    // (An address of nobody's: it stands for one that is gone.)
    request(url, away && o.localAddress ? { ...o, localAddress: '192.0.2.1' } : o, answer));
  /** What the converter does: it reads its film, and leaves a part. */
  const film = fetch(command.args[command.args.indexOf('-i') + 1]).then(async (r) => Buffer.from(await r.arrayBuffer()));
  const part = command.args[command.args.indexOf('-hls_segment_filename') + 1].replace('%d', '0');
  assert.equal((await fetch(part, { method: 'PUT', body: FILM, headers: { 'content-type': 'application/octet-stream' } })).status, 200);
  // More often than the relay takes a real refusal.
  const refused = (method: string) => said[OTHER].filter((s) => s.startsWith(method)).length > 2 * relayTiming.refusals;
  await until('both to be refused again and again', () => refused('GET') && refused('PUT')).catch((e: Error) => assert.fail(`${e.message}, but heard: ${said[OTHER].join(', ')}`));
  assert.deepEqual([said[OTHER].filter((s) => !['GET 503', 'PUT 503', 'PUT nothing'].includes(s)), said[HOME], made()], [[], [], []]);
  away = false;
  assert.ok((await film).equals(FILM));
  await there.sent();
  assert.deepEqual([made(), over, run.exited, run.sourceLost], [['seg0.ts'], [], false, false]);
  assert.deepEqual(said[HOME].sort(), ['GET 200', 'PUT 200']);
});
