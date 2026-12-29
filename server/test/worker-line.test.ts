// How fast the line to each computer that helps is (workers/line.ts): tested when it has a new line, and corrected by what its films show; and how
// fast this server's own is. With the real worker program behind a line of a known speed, and with computers of which a test only says what they say.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { RoomView } from '../src/services/room.ts';
import type { ServerToWorker, WorkerToServer } from '../src/services/workers/protocol.ts';

const { buildApp } = await import('../src/app.ts');
const { disk } = await import('../src/services/readTest.ts');
const { joinRoom } = await import('../src/services/room.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');
const { cardSpeed, helperLineMbps, lineTiming, networkCards, serverLineMbps } = await import('../src/services/workers/line.ts');
const reg = await import('../src/services/workers/registry.ts');
const { giveTicket } = await import('../src/services/workers/tickets.ts');
const { hasEncoder } = await import('../src/services/transcoder.ts');
const { cleanup, inLibrary, sourceFile } = await import('./film-jobs.ts');
const { FAKE, REMOVE, sleep, until } = await import('./film-fake.ts');
const { WORKS, convert, program, say, tested, upToDate, workerProgram } = await import('./worker-program.ts');

const LINE = '/api/v1/workers/line';
const app = await buildApp();
/** The requests of network tests, as this server sees them: where they come from, and for how long they are open (null: they still are). */
const requests: { method: string; from: string | undefined; ms: number | null }[] = [];
app.server.on('request', (req, res) => {
  if (req.url !== LINE) return;
  const [begun, request] = [performance.now(), { method: req.method!, from: req.socket.remoteAddress, ms: null as number | null }];
  requests.push(request);
  res.once('close', () => (request.ms = performance.now() - begun));
});
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
const server = `http://127.0.0.1:${port}`;
after(() => app.close());

/** Other times until the end of the test. */
function times(these: Partial<typeof lineTiming>) {
  const usual = { ...lineTiming };
  cleanup.push(() => void Object.assign(lineTiming, usual));
  Object.assign(lineTiming, these);
}
/** A network card says nothing here, unless a test makes one up. */
networkCards.speed = async () => null;

const near = (figure: number | null | undefined, mbps: number, by = 0.15) => typeof figure === 'number' && Math.abs(figure - mbps) <= by * mbps;
/** What is stored about the line of a computer. */
const stored = (id: string) => getKv<{ id: string; line?: { down: number | null; up: number | null; at: string | null; seen?: number } }[]>('transcodeWorkers', []).find((r) => r.id === id)!.line;

/* ---------------------------------- lines of a known speed ---------------------------------- */

/**
 * A line to this server that lets so many Mbit/s through, each way, for all its connections together. That can be changed; `url`: the server by this line;
 * `testedAt`: when it last carried something of a network test, which can be long after both ends have done with that.
 */
async function lineOf(mbps: number) {
  const TICK = 10;
  const line = { url: '', mbps, testedAt: 0 };
  const bytesPerMs = () => (line.mbps * 1e6) / 8 / 1000;
  /** So much of each connection waits before it. */
  const most = () => Math.max(64 * 1024, 5 * TICK * bytesPerMs());
  interface Pipe { from: Socket; to: Socket; pieces: Buffer[]; held: number; ended: boolean }
  /** The connections of network tests, by their end at the worker. */
  const tests = new Set<Socket>();
  const ways: [Set<Pipe>, Set<Pipe>] = [new Set(), new Set()];
  const pipe = (way: Set<Pipe>, from: Socket, to: Socket) => {
    const p: Pipe = { from, to, pieces: [], held: 0, ended: false };
    way.add(p);
    from.on('data', (d) => {
      p.pieces.push(d);
      p.held += d.length;
      if (p.held > most()) from.pause();
    }).on('end', () => (p.ended = true)).on('error', () => {}).on('close', () => {
      way.delete(p);
      to.destroy();
    });
  };
  /** Hands on what the line lets through in this time, a small piece of each connection in turn. */
  const carry = (way: Set<Pipe>, bytes: number) => {
    for (let left = bytes; left > 0;) {
      const waiting = [...way].filter((p) => p.pieces.length);
      if (!waiting.length) return;
      for (const p of waiting) {
        const piece = p.pieces[0].subarray(0, Math.min(1500, Math.ceil(left)));
        if (!piece.length) return;
        p.pieces[0] = p.pieces[0].subarray(piece.length);
        if (!p.pieces[0].length) p.pieces.shift();
        p.held -= piece.length;
        left -= piece.length;
        p.to.write(piece);
        if (tests.has(p.from) || tests.has(p.to)) line.testedAt = performance.now();
        if (p.held <= most()) p.from.resume();
      }
    }
  };
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    // (When this program was held up, that time is lost, as it would be to a line.)
    const bytes = bytesPerMs() * Math.min(now - last, 5 * TICK);
    last = now;
    for (const way of ways) {
      carry(way, bytes);
      for (const p of way) if (p.ended && !p.pieces.length) p.to.end();
    }
  }, TICK);
  const between = net.createServer((near) => {
    const far = net.connect(port, '127.0.0.1');
    near.once('data', (head) => void (head.includes(` ${LINE} `) && tests.add(near)));
    pipe(ways[0], near, far);
    pipe(ways[1], far, near);
  });
  await new Promise<void>((resolve) => between.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => {
    clearInterval(timer);
    for (const { from } of [...ways[0], ...ways[1]]) from.destroy();
    between.close();
  });
  line.url = `http://127.0.0.1:${(between.address() as AddressInfo).port}`;
  return line;
}

/* ---------------------------------- computers ---------------------------------- */

let computers = 0;
/** A film's run at this computer. Its converter is the test's affair. */
function filmAt(id: string, input = inLibrary(sourceFile())) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  cleanup.push(() => fs.rmSync(outDir, REMOVE));
  const job = `film-${process.pid}-${++computers}`;
  const run = reg.startRemoteJob(id, job, ['-hide_banner', '-nostdin', '-i', input, '-f', 'hls', '-hls_segment_filename', path.join(outDir, 'seg%d.ts'), path.join(outDir, 'ff.m3u8')], {
    input, outDir, film: { complete: () => true, has: () => false, tooLate: () => null, nameFor: (file) => file, arrived: () => {} },
  });
  cleanup.push(() => reg.releaseRuns(job));
  return run;
}

/** The real worker program, which reaches this server by this address. `wants`: as for workerProgram. */
async function realComputer(reaches: string, wants: object = {}) {
  const { worker: { id }, key } = reg.createWorker(`Garage PC ${++computers}`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  const w = workerProgram(data, reaches, key, { ...upToDate(), converter: FAKE, fake: { FAKE_PART_MS: '200' }, ...wants });
  cleanup.push(async () => {
    w.p.kill('SIGKILL');
    await w.ended;
    fs.rmSync(data, REMOVE);
    reg.deleteWorker(id);
  });
  await until('the worker to be there', () => reg.workerOnline(id), 30_000);
  return id;
}

/** A computer that is there and only says what the test says. `hello`: what its worker says besides the usual; `here`: this server's address on its line. */
function computer({ reaches = server, here, ...hello }: { reaches?: string; here?: string; oneAddress?: undefined } = {}) {
  const { worker: { id } } = reg.createWorker(`Shed PC ${++computers}`);
  cleanup.push(() => reg.deleteWorker(id));
  const heard: ServerToWorker[] = [];
  let send: Parameters<typeof reg.attach>[2];
  /** Its line is new. */
  const comes = () => {
    send = (m) => void heard.push(m);
    reg.attach(id, { type: 'hello', version: 't', host: 'pc', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: reaches, runs: [], oneAddress: true, ...hello }, send, () => {}, '127.0.0.1', here);
  };
  comes();
  const says = (m: WorkerToServer) => reg.onWorkerMessage(id, m, send);
  return {
    id, comes, says,
    /** Its line was tested so long ago, with this figure for both ways, and is new now. */
    wasTested: (mbps: number, ago = 0) => {
      setKv('transcodeWorkers', getKv<{ id: string }[]>('transcodeWorkers', []).map((r) => (r.id === id ? { ...r, line: { down: mbps, up: mbps, at: new Date(Date.now() - ago).toISOString() } } : r)));
      comes();
    },
    leaves: () => reg.detach(id, send),
    /** How often it was asked to test its line. */
    asked: () => heard.filter((m) => m.type === 'line.test').length,
    answers: (down: number | null, up = down) => says({ type: 'line.tested', down, up }),
    /** The address of a film (null: of its parts) at this server, as its run was told. */
    address: ({ jobId }: { jobId: string }, part: number | null = null) => {
      const { args } = heard.find((m) => m.type === 'job.start' && m.jobId === jobId) as Extract<ServerToWorker, { type: 'job.start' }>;
      return part === null ? args[args.indexOf('-i') + 1] : args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(part));
    },
  };
}
type Computer = ReturnType<typeof computer>;

/* ---------------------------------- the test itself ---------------------------------- */

test('lines of 8 and of 100 Mbit/s: both ways are known to within 15 %, after 3 s for each, one line is tested after the other, and nothing of it goes out after that', async () => {
  times({ afterMs: 100, lookMs: 200 });
  requests.length = 0;
  const computers = await Promise.all([8, 100].map(async (mbps) => {
    const line = await lineOf(mbps);
    const id = await realComputer(line.url);
    await until('the figure', () => !!stored(id), 30_000);
    return { mbps, line, id, over: performance.now() };
  }));
  await sleep(400);
  for (const { id, mbps, line, over } of computers) {
    const { down, up } = stored(id)!;
    assert.ok(near(down, mbps) && near(up, mbps), `${mbps} Mbit/s: ${down} there, ${up} back`);
    assert.equal(helperLineMbps(id), Math.min(down!, up!));
    // (What the systems on the way had taken for it already would keep the slow one busy for seconds.)
    assert.ok(line.testedAt - over < 200, `${mbps} Mbit/s: still something after ${line.testedAt - over} ms`);
  }
  // (One request at a time, or the second would have been refused, and made again.)
  assert.deepEqual(requests.map(({ method }) => method), ['GET', 'PUT', 'GET', 'PUT']);
  for (const { ms } of requests) assert.ok(ms! > 2800 && ms! < 4000, `${ms} ms`);
});

test('the line goes out from 127.0.0.2: the server sees both requests come from there', { skip: process.platform === 'darwin' && 'macOS has only 127.0.0.1' }, async () => {
  times({ afterMs: 100, ms: 300 });
  requests.length = 0;
  const id = await realComputer(server, { from: '127.0.0.2', lineTest: { ms: 300 } });
  await until('the figure', () => !!stored(id), 20_000);
  assert.deepEqual(requests.map(({ method, from }) => [method, from]), [['GET', '127.0.0.2'], ['PUT', '127.0.0.2']]);
});

for (const [n, way] of ['GET', 'PUT'].entries()) {
  test(`a film begins during the test (${way}), at 8 and at 100 Mbit/s: within 0.5 s the line carries nothing of it any more. There is no figure, and it comes again when the film is done`, async () => {
    times({ afterMs: 100, lookMs: 200, ms: 1000 });
    const line = await lineOf(8);
    const id = await realComputer(line.url, { lineTest: { ms: 1000 } });
    let run: ReturnType<typeof filmAt> | undefined;
    for (const mbps of [8, 100]) {
      line.mbps = mbps;
      requests.length = 0;
      run?.kill('SIGKILL');
      await until('the test to be at work', () => requests.length === n + 1, 20_000);
      await sleep(400);
      assert.equal(requests[n].ms, null);
      const begun = performance.now();
      run = filmAt(id);
      await until('its end', () => requests[n].ms !== null);
      await sleep(600);
      assert.ok(line.testedAt - begun < 500, `${mbps} Mbit/s: after ${line.testedAt - begun} ms`);
      assert.deepEqual([requests.length, stored(id), helperLineMbps(id)], [n + 1, undefined, null], 'the film is converted there');
    }
    run!.kill('SIGKILL');
    await until('the figure', () => !!stored(id), 20_000);
    assert.ok(near(helperLineMbps(id), 100), `${helperLineMbps(id)}`);
  });
}

test('a film that stood still goes on during the test: it is over just as soon', async () => {
  times({ afterMs: 1000, lookMs: 60_000 });
  requests.length = 0;
  const id = await realComputer((await lineOf(100)).url);
  const run = filmAt(id);
  run.kill('SIGSTOP');
  await until('the test to be at work', () => requests.length === 1, 20_000);
  await sleep(500);
  assert.equal(requests[0].ms, null);
  run.kill('SIGCONT');
  const begun = performance.now();
  await until('its end', () => requests[0].ms !== null);
  assert.ok(performance.now() - begun < 500, `after ${performance.now() - begun} ms`);
  await sleep(300);
  assert.deepEqual([requests.length, stored(id)], [1, undefined]);
});

/* ---------------------------------- its requests ---------------------------------- */

/** One request of a test. `from`: as a proxy says it. Answers it once its head is there, and how it can be broken off. */
async function ask(method: 'GET' | 'PUT', ticket?: string, from?: string) {
  const headers = { 'content-type': 'application/octet-stream', ...(ticket !== undefined && { 'x-worker-ticket': ticket }), ...(from && { 'x-forwarded-for': from }) };
  const request = http.request(server + LINE, { method, agent: false, headers });
  request.on('error', () => {});
  cleanup.push(() => void request.destroy());
  request.end(method === 'PUT' ? 'a few bytes' : undefined);
  const [answer] = (await once(request, 'response')) as [http.IncomingMessage];
  answer.on('error', () => {});
  return { status: answer.statusCode, ends: () => request.destroy() };
}

test('a request without a ticket is refused, and one with a used one or from another address than its line\'s; of two at once the second hears "not now"', async () => {
  times({ ms: 500 });
  const pc = computer();
  const ticket = () => giveTicket(pc.id, 'network');
  assert.deepEqual([(await ask('GET')).status, (await ask('PUT')).status, (await ask('GET', 'made up')).status], [401, 401, 401]);
  const [first, second] = [ticket(), ticket()];
  assert.equal((await ask('GET', first, '192.168.1.6')).status, 401);
  // (That has left it to the computer that it was given to.)
  const test = await ask('GET', first);
  const itsRequest = requests.at(-1)!;
  assert.equal(test.status, 200);
  assert.equal((await ask('GET', first)).status, 401, 'it is used up');
  assert.deepEqual([(await ask('GET', second)).status, (await ask('PUT', ticket())).status], [503, 503]);
  test.ends();
  await until('the first to be over', () => itsRequest.ms !== null);
  assert.equal((await ask('PUT', ticket())).status, 200);
});

test('a reader that takes nothing doesn\'t keep the others from their test for ever, nor does an upload that brings nothing', async () => {
  times({ ms: 200 });
  const pc = computer();
  const held = await ask('GET', giveTicket(pc.id, 'network'));
  assert.equal(held.status, 200);
  const next = async () => (await ask('GET', giveTicket(pc.id, 'network'))).status;
  assert.equal(await next(), 503);
  await sleep(1000);
  const silent = http.request(server + LINE, { method: 'PUT', agent: false, headers: { 'x-worker-ticket': giveTicket(pc.id, 'network'), 'content-type': 'application/octet-stream' } });
  silent.on('error', () => {}).flushHeaders();
  cleanup.push(() => void silent.destroy());
  await sleep(100);
  assert.equal(await next(), 503);
  await sleep(1000);
  assert.equal(await next(), 200);
});

test('a run begins or goes on during the test: the server breaks it off without waiting for the computer, whose word about it no longer counts, and asks again later', async () => {
  times({ afterMs: 50, lookMs: 200 });
  const pc = computer();
  let run: ReturnType<typeof filmAt>;
  for (const [n, begins] of [() => (run = filmAt(pc.id)), () => run.kill('SIGCONT')].entries()) {
    await until('the question', () => pc.asked() === n + 1);
    requests.length = 0;
    let open = true;
    const upload = http.request(server + LINE, { method: 'PUT', agent: false, headers: { 'x-worker-ticket': giveTicket(pc.id, 'network'), 'content-type': 'application/octet-stream' } });
    upload.on('error', () => {}).on('close', () => (open = false)).flushHeaders();
    cleanup.push(() => void upload.destroy());
    await until('the test to be at work', () => requests.length === 1);
    // (That another one comes or goes is nothing to it.)
    computer().leaves();
    await sleep(50);
    assert.equal(open, true);
    begins();
    await until('its end', () => !open, 500);
    pc.answers(94, null);
    assert.equal(helperLineMbps(pc.id), null);
    run!.kill('SIGSTOP');
  }
  await until('the question', () => pc.asked() === 3);
  pc.answers(94);
  assert.equal(helperLineMbps(pc.id), 94);
});

/* ---------------------------------- the worker's side ---------------------------------- */

/**
 * The worker program with a server that answers a network test: with these numbers, else as it should. `gives`: it also answers when it is asked for a
 * ticket.
 */
async function atServer(says: { GET?: number; PUT?: number } = {}, { gives = true, ...more }: { gives?: boolean } & Parameters<typeof program>[0] = {}) {
  const asked: string[] = [];
  const w = await program({
    ...upToDate(), lineTest: { ms: 300 }, ...more, timing: { silenceMs: 60_000, ticketMs: 400 },
    onWord: (link, m) => void (m.type === 'ticket' && gives && say(link, { type: 'ticket', for: 'network', ticket: `T${asked.length}` })),
    onLine: (req, res) => {
      const method = req.method as 'GET' | 'PUT';
      asked.push(`${method} ${req.headers['x-worker-ticket']}`);
      req.on('error', () => {}).resume();
      const status = says[method] ?? 200;
      res.writeHead(status, { 'content-type': 'application/json' });
      if (status !== 200) return void res.end('{}');
      if (method === 'PUT') return void setTimeout(() => res.end('{"mbps":50}'), 300);
      const timer = setInterval(() => res.write(Buffer.alloc(100_000)), 10);
      res.on('close', () => clearInterval(timer));
    },
  });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  say(link, { type: 'welcome', name: 'Shed', partReports: true, runs: [] });
  const answers = () => link.heard.filter((m) => m.type === 'line.tested') as unknown as { down: number | null; up: number | null }[];
  /** What it says to the next question. */
  const tests = async () => {
    const before = answers().length;
    say(link, { type: 'line.test' });
    await w.until('its answer', () => answers().length > before);
    return answers().at(-1)!;
  };
  return { w, link, asked, tests };
}

test('a server that never asks hears nothing of it; one that gives no ticket hears after a while that there is no figure, as often as it asks', async () => {
  const { link, asked, tests } = await atServer({}, { gives: false });
  await sleep(500);
  assert.deepEqual(link.heard.filter((m) => m.type === 'ticket' || m.type === 'line.tested'), []);
  for (let n = 0; n < 2; n++) assert.deepEqual(await tests(), { type: 'line.tested', down: null, up: null });
  assert.deepEqual(asked, []);
});

test('the server takes no test from there just now: that is no figure, also when half of it was done; a way that is closed for good leaves the other', async () => {
  const says: { GET?: number; PUT?: number } = {};
  const { asked, tests } = await atServer(says);
  for (const [GET, PUT, methods, up] of [
    [503, 200, ['GET T0'], 'none'], [401, 200, ['GET T0'], 'none'], [200, 503, ['GET T0', 'PUT T1'], 'none'], [200, 401, ['GET T0', 'PUT T1'], 'none'],
    [200, 413, ['GET T0', 'PUT T1'], null], [200, 200, ['GET T0', 'PUT T1'], 50],
  ] as const) {
    Object.assign(says, { GET, PUT });
    asked.length = 0;
    const answer = await tests();
    assert.deepEqual(asked, methods, `${GET} ${PUT}`);
    if (up === 'none') assert.deepEqual(answer, { type: 'line.tested', down: null, up: null }, `${GET} ${PUT}`);
    else assert.ok(near(answer.down, 80, 0.4) && answer.up === up, JSON.stringify([GET, PUT, answer]));
  }
});

test('a run that begins ends the test at the worker within 0.5 s too, when the server doesn\'t break it off', async () => {
  const { w, link, asked, tests } = await atServer({}, { fake: WORKS, lineTest: { ms: 3000 } });
  const answer = tests();
  await w.until('the test', () => asked.length === 1);
  const begun = performance.now();
  convert(w, link, 0);
  assert.deepEqual(await answer, { type: 'line.tested', down: null, up: null });
  assert.ok(performance.now() - begun < 500, `after ${performance.now() - begun} ms`);
});

test('a test of the line and one of how fast the computer is wait for each other', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const { w, asked, tests } = await atServer({}, {
    report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], env: { VIBE_LOG_LEVEL: 'debug' },
    speeds: { watch: { lookMs: 50 }, timing: { film: 1000, leastMs: 3000, mostMs: 3000 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  await w.until('the picture of the speed test', () => fs.existsSync(path.join(w.data, 'cache', 'hwdetect', 'speed-fullhd-1.mp4')), 20_000);
  await sleep(300);
  assert.deepEqual([await tests(), asked], [{ type: 'line.tested', down: null, up: null }, []], 'the speed test is running');
  const hasFigure = () => /The speed of .* is [\d.]+ times its playing speed/.test(w.said());
  assert.equal(hasFigure(), false);
  await w.until('its figure', hasFigure, 20_000);
  assert.ok(near((await tests()).down, 80, 0.4));
});

test('no speed test begins while the line is tested', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const { w, link, asked } = await atServer({}, {
    report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], env: { VIBE_LOG_LEVEL: 'debug' }, lineTest: { ms: 3000 },
    speeds: { watch: { lookMs: 1500 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  say(link, { type: 'line.test' });
  await w.until('the test', () => asked.length === 1);
  const folder = path.join(w.data, 'cache', 'hwdetect');
  const begun = () => fs.existsSync(folder) && fs.readdirSync(folder).some((f) => f.startsWith('speed-'));
  await sleep(2000);
  assert.deepEqual([asked.length, begun()], [1, false]);
  await w.until('the end of the test', () => link.heard.some((m) => m.type === 'line.tested'), 10_000);
  await w.until('the speed test', begun, 10_000);
});

/* ---------------------------------- when ---------------------------------- */

/** A film whose player runs short, until this is called. */
function runsShort(): () => void {
  const view: RoomView = {
    id: 'short', film: {}, machine: 'local:cpu', viewer: 'v', leadMs: 0, handMs: 1000, sinceStartMs: 60_000, short: true, waitedOn: true, waitingMs: 100, spare: false, held: [], stillSince: null, canPause: true,
  };
  const leave = joinRoom({ view: () => view, hold: () => {} });
  cleanup.push(leave);
  return leave;
}

test('a new line is tested a while after the hello, not while a film is converted there nor while a viewer runs short, but later', async () => {
  times({ afterMs: 200, lookMs: 100 });
  const pc = computer();
  const run = filmAt(pc.id);
  await sleep(600);
  assert.equal(pc.asked(), 0, 'a film is converted there');
  const isWell = runsShort();
  run.kill('SIGSTOP');
  await sleep(400);
  assert.equal(pc.asked(), 0, 'somebody waits for a film');
  isWell();
  await until('the question', () => pc.asked() === 1);
  assert.equal(helperLineMbps(pc.id), null);
  pc.answers(94.1, 91.7);
  assert.equal(helperLineMbps(pc.id), 91.7);
  assert.equal(reg.listWorkers().find((w) => w.id === pc.id)!.networkMbps, 91.7);

  const another = computer();
  await sleep(100);
  assert.equal(another.asked(), 0, 'not at once');
  await until('the question', () => another.asked() === 1);
});

test('not again within a day, whatever happens to the line, and with the first new line after that', async () => {
  times({ afterMs: 50, lookMs: 50 });
  const pc = computer();
  await until('the question', () => pc.asked() === 1);
  pc.answers(94);
  pc.leaves();
  pc.comes();
  pc.wasTested(80, lineTiming.onceMs - 60_000);
  await sleep(300);
  assert.deepEqual([pc.asked(), helperLineMbps(pc.id)], [1, 80]);
  times({ onceMs: 0 });
  await sleep(300);
  assert.equal(pc.asked(), 1, 'its line is the same');
  pc.comes();
  await until('the question', () => pc.asked() === 2);
  assert.equal(helperLineMbps(pc.id), 80, 'the last figure counts until then');
  pc.answers(50);
  assert.equal(helperLineMbps(pc.id), 50);
});

test('without a figure it is asked again after a while; one of the two ways is one, and what can\'t be true is none', async () => {
  times({ afterMs: 50, lookMs: 200 });
  const pc = computer();
  for (const [n, [down, up]] of ([[null, null], [0, Infinity], ['94', -1], [NaN, 1e9]] as [number, number][]).entries()) {
    await until('the question', () => pc.asked() === n + 1);
    pc.answers(down, up);
    await sleep(50);
    assert.deepEqual([pc.asked(), helperLineMbps(pc.id)], [n + 1, null]);
  }
  await until('the question', () => pc.asked() === 5);
  pc.answers(80, null);
  assert.equal(helperLineMbps(pc.id), 80);
  // Nobody has asked for this one.
  pc.answers(20);
  assert.equal(helperLineMbps(pc.id), 80);
});

test('an older worker never answers: there is no figure, the next computer has its test all the same, and it isn\'t asked again on this line', async () => {
  times({ afterMs: 50, lookMs: 100, answerMs: 500 });
  const old = computer({ oneAddress: undefined });
  await until('the question', () => old.asked() === 1);
  const pc = computer();
  await sleep(300);
  assert.equal(pc.asked(), 0, 'one test at a time');
  await until('the question', () => pc.asked() === 1);
  pc.answers(94);
  await sleep(700);
  assert.deepEqual([helperLineMbps(old.id), old.asked(), helperLineMbps(pc.id)], [null, 1, 94]);
});

test('a computer goes away, or is removed, in the middle of its test: the next one has its turn, and of one that is removed nothing is left', async () => {
  times({ afterMs: 50, lookMs: 100 });
  for (const [goes, left] of [[(pc: Computer) => pc.leaves(), 80], [(pc: Computer) => void reg.deleteWorker(pc.id), null]] as const) {
    const pc = computer();
    pc.wasTested(80, lineTiming.onceMs);
    await until('the question', () => pc.asked() === 1);
    goes(pc);
    pc.answers(94);
    assert.equal(helperLineMbps(pc.id), left);
    const next = computer();
    await until('the question', () => next.asked() === 1);
    next.answers(94);
  }
});

/* ---------------------------------- what films show ---------------------------------- */

/**
 * (Each sample takes a second here: a film goes out in pieces of up to 1.6 MB, as the system makes room for them, and in less time one more or less would
 * be too much of what a slow line carries.)
 */
const SAMPLE = { sampleMs: 1000 };
/** The converter there reads the film of this run as fast as the line lets it, and says that it waits for the network. */
function reads(pc: Computer, run: ReturnType<typeof filmAt>) {
  const request = http.get(pc.address(run), { agent: false }, (film) => film.on('error', () => {}).resume());
  request.on('error', () => {});
  cleanup.push(() => void request.destroy());
  waits(pc, run);
  return () => request.destroy();
}
const waits = (pc: Computer, { jobId }: { jobId: string }) => pc.says({ type: 'job.alive', jobId, waitsFor: 'network' });
/** A film's file, longer than any test here reads. (With nothing in it, so it is made at once.) */
function largeFilm(): string {
  const file = inLibrary(sourceFile());
  fs.truncateSync(file, 200 * 1024 ** 2);
  return file;
}
/** The disk of this server gives a film as fast, for whoever asks it (readTest.ts). Answers how often it was asked. */
function diskOf(mbPerSec: number) {
  const usual = { ...disk };
  cleanup.push(() => void Object.assign(disk, usual));
  let asked = 0;
  Object.assign(disk, {
    ms: 300,
    open: async () => {
      asked++;
      return {
        stat: async () => ({ size: 400 * 1024 ** 2 }), close: async () => {},
        read: async (_into: Uint8Array, _offset: number, length: number) => {
          await sleep((length / 1e6 / mbPerSec) * 1000);
          return { bytesRead: length };
        },
      };
    },
  });
  return () => asked;
}

test('a film that waits for a line of 40 Mbit/s brings the figure there, from the third sample on, while it doesn\'t stand still, and the next test takes its place', async () => {
  times({ ...SAMPLE, samples: 3 });
  const asked = diskOf(200);
  const line = await lineOf(40);
  const pc = computer({ reaches: line.url });
  pc.wasTested(100);
  const film = filmAt(pc.id, largeFilm());
  const begun = performance.now();
  reads(pc, film);
  await until('the figure', () => near(helperLineMbps(pc.id), 40), 20_000);
  assert.ok(performance.now() - begun > 2900, `after ${performance.now() - begun} ms`);
  assert.deepEqual([asked(), stored(pc.id)!.down], [1, 100]);

  // It has all it can take, or stands still: what the line carries then says nothing about it.
  const [before, slower] = [helperLineMbps(pc.id), () => near(helperLineMbps(pc.id), 10, 0.5)];
  line.mbps = 10;
  pc.says({ type: 'job.alive', jobId: film.jobId, waitsFor: 'converter' });
  await sleep(3500);
  assert.equal(helperLineMbps(pc.id), before);
  waits(pc, film);
  film.kill('SIGSTOP');
  await sleep(3500);
  assert.equal(helperLineMbps(pc.id), before);
  film.kill('SIGCONT');
  waits(pc, film);
  await until('the figure of a line that is slower now', slower, 20_000);
  film.kill('SIGKILL');
  times({ afterMs: 50, onceMs: 0 });
  pc.comes();
  await until('the question', () => pc.asked() === 1);
  pc.answers(94);
  assert.equal(helperLineMbps(pc.id), 94);
});

test('films show that a line is faster than its test has said, and that of a computer without a test: for the first the disk needn\'t be asked', async () => {
  times(SAMPLE);
  const asked = diskOf(200);
  const [slow, unknown] = [computer({ reaches: (await lineOf(40)).url }), computer({ reaches: (await lineOf(40)).url })];
  slow.wasTested(10);
  reads(slow, filmAt(slow.id, largeFilm()));
  await until('another figure', () => helperLineMbps(slow.id) !== 10);
  assert.equal(asked(), 0);
  reads(unknown, filmAt(unknown.id, largeFilm()));
  // (What fills the way at first can make the first ones too high.)
  await until('both figures', () => [slow, unknown].every(({ id }) => near(helperLineMbps(id), 40)), 20_000);
  assert.equal(stored(unknown.id)!.at, null, 'it still has its test before it');
});

test('two films share a line of 40 Mbit/s, one of them on its way back: the figure is 40, not 20', async () => {
  times(SAMPLE);
  diskOf(200);
  const pc = computer({ reaches: (await lineOf(20)).url });
  pc.wasTested(100);
  const [there, alsoThere, back] = [1, 2, 3].map(() => filmAt(pc.id, largeFilm()));
  reads(pc, there);
  reads(pc, alsoThere);
  // (A very large part.)
  const put = http.request(pc.address(back, 0), { method: 'PUT', agent: false, headers: { 'content-type': 'application/octet-stream' } });
  put.on('error', () => {});
  cleanup.push(() => void put.destroy());
  fs.createReadStream(largeFilm()).pipe(put);
  await until('the figure', () => near(helperLineMbps(pc.id), 40, 0.3), 20_000);
  await sleep(2500);
  assert.ok(near(helperLineMbps(pc.id), 40, 0.3), `${helperLineMbps(pc.id)}`);
});

test('a slow disk, a fast line: the figure stays, and the disk is asked once for the film', async () => {
  times(SAMPLE);
  const asked = diskOf(6);
  const pc = computer({ reaches: (await lineOf(40)).url });
  pc.wasTested(1000);
  reads(pc, filmAt(pc.id, largeFilm()));
  await until('the disk to be asked', () => asked() === 1);
  await sleep(2500);
  assert.deepEqual([helperLineMbps(pc.id), stored(pc.id)!.seen, asked()], [1000, undefined, 1]);
  // Another film, on a disk that is fast enough.
  const askedToo = diskOf(200);
  reads(pc, filmAt(pc.id, largeFilm()));
  await until('the figure', () => near(helperLineMbps(pc.id), 40), 20_000);
  assert.equal(askedToo(), 1);
});

/* ---------------------------------- this server's own line ---------------------------------- */

test('this server\'s own line: the card that the helper has reached is asked once an hour, and the slowest counts for all of them', async () => {
  times({ cardMs: 400 });
  const { speed } = networkCards;
  cleanup.push(() => void (networkCards.speed = speed));
  const cards: Record<string, number | null> = { '192.168.1.2': 1000, '10.0.0.2': 2500, '172.17.0.2': null };
  const asked: string[] = [];
  networkCards.speed = async (address) => {
    asked.push(address);
    return cards[address];
  };
  assert.equal(serverLineMbps(), null);
  // (Here an IPv4 address comes in the form of an IPv6 one.)
  const [a, b, c] = ['::ffff:192.168.1.2', '10.0.0.2', '172.17.0.2'].map((here) => computer({ here }));
  await sleep(50);
  assert.deepEqual([a, b, c].map(({ id }) => serverLineMbps(id)), [1000, 2500, null]);
  assert.equal(serverLineMbps(), 1000);
  a.comes();
  computer({ here: '192.168.1.2' });
  assert.equal(serverLineMbps(a.id), 1000);
  assert.deepEqual(asked, ['192.168.1.2', '10.0.0.2', '172.17.0.2']);
  a.leaves();
  assert.equal(serverLineMbps(a.id), null);

  cards['10.0.0.2'] = 100;
  await sleep(500);
  assert.equal(serverLineMbps(b.id), 2500, 'the last answer counts until the next one is there');
  await sleep(50);
  assert.equal(serverLineMbps(b.id), 100);
  assert.deepEqual(asked.filter((address) => address === '10.0.0.2').length, 2);
});

/** Network cards by name: their address here. */
const cardsWith = (addresses: Record<string, string>) => () => Object.fromEntries(Object.entries(addresses).map(([name, address]) => [name, [{ address }]])) as unknown as ReturnType<typeof os.networkInterfaces>;

test('how fast a network card is on Linux: what the system says of a real one, of several together and of a part of one; no figure from a bridge, a tunnel or one that doesn\'t say', async () => {
  const sys = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  cleanup.push(() => fs.rmSync(sys, REMOVE));
  /** `speed`: what the system says; null: an error. `device`: it is a real one. */
  const cards: Record<string, { speed: string | null; device?: true; type?: string; expected: number | null }> = {
    eth0: { speed: '1000', device: true, expected: 1000 }, eth1: { speed: '2500', device: true, expected: 2500 },
    bond0: { speed: '2000', type: 'bond', expected: 2000 }, 'eth0.10': { speed: '1000', type: 'vlan', expected: 1000 },
    virtual: { speed: '-1', device: true, expected: null }, off: { speed: '0', device: true, expected: null }, wlan0: { speed: null, device: true, type: 'wlan', expected: null },
    br0: { speed: '1000', type: 'bridge', expected: null }, docker: { speed: '10000', expected: null }, tun0: { speed: '10', expected: null }, wg0: { speed: null, type: 'wireguard', expected: null },
  };
  for (const [name, { speed, device, type }] of Object.entries(cards)) {
    fs.mkdirSync(path.join(sys, name));
    if (device) fs.mkdirSync(path.join(sys, name, 'device'));
    if (speed) fs.writeFileSync(path.join(sys, name, 'speed'), `${speed}\n`);
    fs.writeFileSync(path.join(sys, name, 'uevent'), `${type ? `DEVTYPE=${type}\n` : ''}INTERFACE=${name}\nIFINDEX=2\n`);
  }
  const list = cardsWith(Object.fromEntries(Object.keys(cards).map((name, n) => [name, `10.0.0.${n}`])));
  const said = await Promise.all(Object.keys(cards).map(async (name, n) => [name, await cardSpeed(`10.0.0.${n}`, { platform: 'linux', list, sys })]));
  assert.deepEqual(Object.fromEntries(said), Object.fromEntries(Object.entries(cards).map(([name, { expected }]) => [name, expected])));
  assert.equal(await cardSpeed('10.0.1.1', { platform: 'linux', list, sys }), null, 'an address that is gone');
  assert.equal(await cardSpeed('10.0.0.0', { platform: 'darwin', list, sys }), null);
});

test('the same on Windows, where PowerShell says it in bits', async () => {
  const asked: string[] = [];
  const speed = (stdout: string, status: number | null = 0) => cardSpeed('192.168.1.2', {
    platform: 'win32',
    ask: async (_program: string, args: string[]) => {
      asked.push(args.at(-1)!);
      return { status, stdout, stderr: '', timedOut: false, failed: null };
    },
  });
  assert.deepEqual([await speed('1000000000\r\n'), await speed('2500000000\r\n'), await speed('866700000\r\n')], [1000, 2500, 866.7]);
  // (The largest number is what Windows says when it doesn't know.)
  assert.deepEqual([await speed(''), await speed('0\r\n'), await speed('9223372036854775807\r\n'), await speed('1000000000\r\n', 1), await speed('', null)], [null, null, null, null, null]);
  assert.ok(asked.every((question) => question.includes('\'192.168.1.2\'')));
});

test('this computer\'s own cards: PowerShell takes the question on Windows, where one of them has a figure, and none is ever 0', async () => {
  const { askTool } = await import('../src/util/tool.ts');
  const answers: unknown[] = [];
  const figures = await Promise.all(Object.values(os.networkInterfaces()).flatMap((its) => its!.filter((a) => a.family === 'IPv4').map(({ address }) => cardSpeed(address, {
    ask: async (...question) => {
      const answer = await askTool(...question);
      answers.push([address, answer]);
      return answer;
    },
  }))));
  assert.ok(figures.every((mbps) => mbps === null || (mbps > 0 && mbps <= 1e6)), `${figures}`);
  if (process.platform === 'win32') assert.ok(figures.some((mbps) => mbps !== null), JSON.stringify(answers));
});
