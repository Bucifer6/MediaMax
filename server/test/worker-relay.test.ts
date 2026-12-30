// The relay of a worker (worker/relay.ts) stands between its converters and the server. A line to the server that breaks or stands
// still never reaches the converter: its film goes on at the byte, and a finished part is sent until the server has it.
// The server here does what each test says, and requests of the tests stand in for the converter's. Those near the end have a real one.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import tls from 'node:tls';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { Relay, relayTiming } = await import('../src/worker/relay.ts');
const { MAX_UPLOAD, throughRelay, validateWorkerArgs } = await import('../src/services/workers/protocol.ts');
const { config } = await import('../src/config.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { lacking, removeAll, sleep, until } = await import('./film-fake.ts');

const usual = { ...relayTiming };
/** Short pauses. Nothing counts as standing still, unless a test shortens that as well. */
const short = { againMs: 20, settleMs: 100 };
Object.assign(relayTiming, short);
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
  Object.assign(relayTiming, usual, short);
});

const FILM = crypto.randomBytes(3_000_000);
/** More than fits on the way to a converter that takes nothing. */
const LONG_FILM = Buffer.alloc(40_000_000, FILM);
/** The secrets in the addresses of the run. */
const [MEDIA, OUT] = ['a-secret-for-the-film', 'a-secret-for-the-uploads'];
const API = '/api/v1/workers';

/* ------------------------------ the server ----------------------------- */

/**
 * What the server does with a request. `line`: it takes nothing of an upload, sends `after` bytes of the film, and then the line ends or
 * says nothing more. `status`: it refuses, in its own words with `error`, else in those of a proxy before it. `drips`: a little of the
 * film now and then. `piece`: a whole answer, but with no more of the film than that. `rest`: so much of the film `first`, and the rest
 * when that is over.
 */
type Does = 'answers' | 'drips' | { piece: number } | { first: number; rest: Promise<unknown> } | { line: 'closed' | 'reset' | 'silent'; after?: number } | { status: number; error?: string; message?: string; location?: string };

async function serverWith(film = FILM) {
  const s = {
    url: '',
    film,
    written: new Date(1.7e12).toUTCString(),
    /** What it does with the nth request for the film and with the nth upload, from 0. */
    onFilm: (_n: number): Does => 'answers',
    onUpload: (_n: number, _name: string): Does => 'answers',
    /** An upload is only answered when this is over. */
    ready: Promise.resolve() as Promise<unknown>,
    /** Every request, by its method and path. */
    requests: [] as string[],
    /** The address that each of them came from. */
    from: [] as (string | undefined)[],
    /** The range that each request for the film has asked for. `if`: only when it is still the same film. */
    asked: [] as string[],
    /** Every upload that has come whole, and how it was answered. */
    uploads: [] as { name: string; body: Buffer; status: number }[],
    /** The requests that it is at work on, for the film and for uploads. */
    underWay: { film: 0, uploads: 0 },
    /** Every line ends. */
    cut: () => {},
  };
  let uploads = 0;
  const refuse = (res: http.ServerResponse, { status, error, message = `it says ${error}`, location }: Extract<Does, { status: number }>) =>
    void res.writeHead(status, { 'content-type': error ? 'application/json' : 'text/html', ...(location && { location }) }).end(error ? JSON.stringify({ error, message, statusCode: status }) : '<h1>Sorry</h1>');
  const ends = (socket: Socket, how: string) => void (how === 'closed' ? socket.destroy() : how === 'reset' && socket.resetAndDestroy());

  const giveFilm = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const ifRange = req.headers['if-range'];
    s.asked.push(`${req.headers.range ?? 'all'}${ifRange ? ' if' : ''}`);
    const does = s.onFilm(s.asked.length - 1);
    if (typeof does === 'object' && 'status' in does) return refuse(res, does);
    if (typeof does === 'object' && 'line' in does && !does.after) return ends(req.socket, does.line);
    const [, first, last] = (!ifRange || ifRange === s.written ? /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '') : null) ?? [];
    const [from, end] = [Number(first ?? 0), last ? Number(last) + 1 : s.film.length];
    const to = typeof does === 'object' && 'piece' in does ? Math.min(end, from + does.piece) : end;
    if (from >= s.film.length) return void res.writeHead(416, { 'content-range': `bytes */${s.film.length}`, 'content-length': 0 }).end();
    res.writeHead(first ? 206 : 200, {
      'content-length': to - from, 'content-type': 'video/x-matroska', 'accept-ranges': 'bytes', 'last-modified': s.written,
      ...(first && { 'content-range': `bytes ${from}-${to - 1}/${s.film.length}` }),
    });
    if (req.method === 'HEAD') return void res.end();
    if (does === 'answers' || (typeof does === 'object' && 'piece' in does)) return void Readable.from(inPieces(s.film.subarray(from, to))).pipe(res);
    if (typeof does === 'object' && 'rest' in does) {
      res.write(s.film.subarray(from, from + does.first));
      return void does.rest.then(() => res.end(s.film.subarray(from + does.first, to)));
    }
    if (does !== 'drips') return void res.write(s.film.subarray(from, from + does.after!), () => ends(req.socket, does.line));
    let at = from;
    const drops = setInterval(() => {
      res.write(s.film.subarray(at, (at += 1000)));
      if (at >= s.film.length) res.end();
    }, 50);
    res.on('finish', () => clearInterval(drops)).on('close', () => clearInterval(drops));
  };
  const takeUpload = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const name = path.basename(req.url!);
    const does = s.onUpload(uploads++, name);
    if (typeof does === 'object' && 'line' in does) return ends(req.socket, does.line);
    const chunks: Buffer[] = [];
    req.on('data', (d: Buffer) => void chunks.push(d));
    await once(req, 'end').catch(() => {});
    if (!req.complete) return;
    await s.ready;
    s.uploads.push({ name, body: Buffer.concat(chunks), status: typeof does === 'object' && 'status' in does ? does.status : 200 });
    if (typeof does === 'object' && 'status' in does) refuse(res, does);
    else res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  };

  const server = http.createServer((req, res) => {
    s.requests.push(`${req.method} ${req.url}`);
    s.from.push(req.socket.remoteAddress);
    const kind = req.url!.includes('/media/') ? 'film' : 'uploads';
    s.underWay[kind]++;
    res.on('close', () => s.underWay[kind]--);
    if (kind === 'film') giveFilm(req, res);
    else void takeUpload(req, res);
  });
  const { port, cut } = await listens(server);
  return Object.assign(s, { url: `http://127.0.0.1:${port}`, cut });
}

/** As a file is read. Windows takes any one write whole, however long it is, so the server would be done with it before anybody has it. */
function* inPieces(film: Buffer) {
  for (let at = 0; at < film.length; at += 65_536) yield film.subarray(at, at + 65_536);
}

/** Until the end of the test. */
async function listens(server: http.Server | net.Server) {
  const open = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    open.add(socket);
    socket.on('error', () => {}).on('close', () => open.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const cut = () => open.forEach((socket) => socket.destroy());
  cleanup.push(() => {
    cut();
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, cut };
}

/* ----------------------------- the converter ---------------------------- */

interface Got { status: number; headers: http.IncomingHttpHeaders; body: Buffer; whole: boolean }
/** All that comes. No status: the line ended before any answer. */
const all = (request: http.ClientRequest) => new Promise<Got>((resolve) => {
  request.on('error', () => resolve({ status: 0, headers: {}, body: Buffer.alloc(0), whole: false })).on('response', (a) => {
    const chunks: Buffer[] = [];
    a.on('data', (d: Buffer) => void chunks.push(d)).on('error', () => {}).on('close', () => resolve({ status: a.statusCode!, headers: a.headers, body: Buffer.concat(chunks), whole: a.complete }));
  });
});

/** A relay to that server with one run, and requests to it as a converter makes them. */
async function relayTo(url: string) {
  const relay = await Relay.start(url);
  cleanup.push(() => relay.close());
  const heard: string[] = [];
  const run = relay.open(MEDIA, OUT, { begun: () => void heard.push('begun'), alive: (waitsFor) => void heard.push(`alive ${waitsFor}`), over: (why) => void heard.push(`over: ${why}`) });
  const to = (at: string, o: http.RequestOptions = {}) => http.request(`${relay.url}${at}`, { agent: false, ...o });
  return {
    relay, run, heard, to,
    status: async (method: string, at: string) => (await all(to(at, { method }).end())).status,
    get: (range?: string, method = 'GET') => all(to(`${API}/media/${MEDIA}`, { method, headers: range ? { range } : {} }).end()),
    put: async (name: string, body: Buffer | string, method = 'PUT') => (await all(to(`${API}/out/${OUT}/${name}`, { method }).end(body))).status,
    /** The film, of which the converter takes nothing before resume(). */
    stopped: async () => {
      const request = to(`${API}/media/${MEDIA}`).end();
      const [film] = await once(request, 'response') as [http.IncomingMessage];
      const got = { bytes: 0, resume: () => film.on('data', (d: Buffer) => (got.bytes += d.length)) };
      film.on('error', () => {});
      return got;
    },
    over: () => heard.filter((h) => h.startsWith('over')),
  };
}
/** The bytes from which the film was asked for. */
const starts = (asked: string[]) => asked.map((a) => Number(/^bytes=(\d+)-/.exec(a)?.[1] ?? 0));
/** Until a converter that is stopped is given nothing more. (On Windows what is on its way to it still grows a little, for some seconds.) */
async function atRest(count: () => number, ms: number, why: string, first = () => {}) {
  for (let tries = 0; tries < 12; tries++) {
    first();
    const before = count();
    await sleep(ms);
    if (count() === before) return;
  }
  assert.fail(why);
}
const names = (uploads: { name: string; status: number }[]) => uploads.map((u) => `${u.name} ${u.status}`);

/* ------------------------------- the film ------------------------------- */

for (const line of ['closed', 'reset', 'silent'] as const) {
  test(`the line is ${line} in mid-film: the converter gets all of it, read on at the byte`, async () => {
    relayTiming.stillMs = 700;
    const server = await serverWith();
    server.onFilm = (n) => (n < 2 ? { line, after: 700_000 } : n < 4 ? { line } : 'answers');
    const { get, over } = await relayTo(server.url);
    const film = await get('bytes=1000-');
    assert.deepEqual([film.status, film.whole, film.body.equals(FILM.subarray(1000))], [206, true, true]);
    assert.equal(film.headers['content-range'], `bytes 1000-${FILM.length - 1}/${FILM.length}`);
    // What the converter had no room for yet is lost with its line, and comes again: never more than that. A silent line loses nothing.
    const from = starts(server.asked);
    assert.ok(from[0] === 1000 && from.every((byte, n) => !n || (byte >= from[n - 1] && byte <= from[n - 1] + 700_000)), `${server.asked}`);
    if (line === 'silent') assert.deepEqual(server.asked, ['bytes=1000-', 'bytes=701000- if', 'bytes=1401000- if', 'bytes=1401000- if', 'bytes=1401000- if']);
    assert.deepEqual(over(), []);
  });
}

test('what the converter asks for and what the server answers pass through as they are', async () => {
  const server = await serverWith();
  const { get } = await relayTo(server.url);
  const all = await get();
  assert.deepEqual([all.status, all.headers['content-length'], all.headers['content-type'], all.headers['accept-ranges'], all.body.equals(FILM)], [200, `${FILM.length}`, 'video/x-matroska', 'bytes', true]);
  const piece = await get('bytes=500-1499');
  assert.deepEqual([piece.status, piece.headers['content-range'], piece.body.equals(FILM.subarray(500, 1500))], [206, `bytes 500-1499/${FILM.length}`, true]);
  const head = await get(undefined, 'HEAD');
  assert.deepEqual([head.status, head.headers['content-length'], head.body.length], [200, `${FILM.length}`, 0]);
  const beyond = await get(`bytes=${FILM.length}-`);
  assert.deepEqual([beyond.status, beyond.headers['content-range'], beyond.whole], [416, `bytes */${FILM.length}`, true]);
  assert.deepEqual(server.asked, ['all', 'bytes=500-1499', 'all', `bytes=${FILM.length}-`]);
});

test('a piece of the film that breaks off is read on to its own end', async () => {
  const server = await serverWith();
  server.onFilm = (n) => (n ? 'answers' : { line: 'closed', after: 400 });
  const { get } = await relayTo(server.url);
  const piece = await get('bytes=500-1499');
  assert.deepEqual([piece.whole, piece.body.equals(FILM.subarray(500, 1500))], [true, true]);
  assert.deepEqual(server.asked, ['bytes=500-1499', 'bytes=900-1499 if']);
});

test('an answer in mid-film that brings less than was asked for is no end of the film', async () => {
  const server = await serverWith();
  server.onFilm = (n) => (n ? { piece: 1_000_000 } : { line: 'closed', after: 700_000 });
  const { get } = await relayTo(server.url);
  assert.ok((await get()).body.equals(FILM));
  const [, second] = starts(server.asked);
  assert.ok(second > 0 && second <= 700_000, `${second}`);
  assert.deepEqual(server.asked, ['all', ...[0, 1_000_000, 2_000_000].map((more) => `bytes=${second + more}- if`)]);
});

for (const [what, end] of [['cut by the server', ({ server }) => server.cut()], ['given up with the control connection', ({ relay }) => relay.newLine(null)]] as [string, (o: { server: Awaited<ReturnType<typeof serverWith>>; relay: Awaited<ReturnType<typeof Relay.start>> }) => void][]) {
  test(`while the converter takes nothing its line may stand still, and one that is ${what} is opened again when it goes on`, async () => {
    relayTiming.stillMs = 300;
    const server = await serverWith(LONG_FILM);
    const { relay, stopped } = await relayTo(server.url);
    const film = await stopped();
    await sleep(1500);
    assert.deepEqual([server.asked, server.underWay.film], [['all'], 1]);
    relayTiming.stillMs = usual.stillMs;
    await atRest(() => server.asked.length, 300, 'the film is asked for although the converter takes nothing', () => end({ server, relay }));
    const { length } = server.asked;
    film.resume();
    await until('all of the film', () => film.bytes === LONG_FILM.length);
    assert.equal(server.asked.length, length + 1);
  });
}

test('what an answer to the converter\'s request for the film means', async () => {
  const server = await serverWith();
  const { get, over } = await relayTo(server.url);
  const later: Does[] = [{ status: 503, error: 'not_now' }, { status: 502 }, { status: 503 }, { status: 504 }, { status: 404 }, { line: 'closed' }];
  const no: Does[] = [{ status: 500, error: 'internal_error' }, { status: 400, error: 'bad_request' }, { status: 403 }, { status: 302, location: '/elsewhere' }];
  /** The film, when the server does this first, and answers after that. */
  const after = async (first: Does[]) => {
    server.asked.length = 0;
    server.onFilm = (n) => first[n] ?? 'answers';
    return await get('bytes=0-');
  };

  let film = await after([...later, ...later]);
  assert.deepEqual([film.whole, film.body.equals(FILM), server.asked.length], [true, true, 13], 'later: again, however often');
  film = await after([...no, { line: 'closed', after: 1000 }, ...no]);
  assert.deepEqual([film.whole, film.body.equals(FILM), server.asked.length], [true, true, 10], 'no: four times, and four times more after some of the film');

  film = await after([{ status: 404, error: 'not_found' }]);
  assert.deepEqual([film.status, film.body.length, server.asked.length], [404, 0, 1], 'nothing of the film yet: the converter hears that it isn\'t there');
  assert.deepEqual(over(), []);
  assert.deepEqual(server.requests.filter((r) => r.includes('elsewhere')), [], 'no redirect is followed');
});

for (const [what, first, then, why] of [
  ['the server no longer knows the run', { line: 'closed', after: 1000 }, { status: 404, error: 'not_found', message: 'No such job' }, 'No such job'],
  ['five answers in a row bring nothing', { line: 'closed', after: 1000 }, { status: 500, error: 'internal_error', message: 'Something went wrong' }, 'Something went wrong'],
  ['five answers in a row bring nothing, from the beginning', { status: 502 }, { status: 403 }, 'HTTP 403'],
] as [string, Does, Does, string][]) {
  test(`the run is over: ${what}`, async () => {
    const server = await serverWith();
    server.onFilm = (n) => (n ? then : first);
    const { get, heard, status } = await relayTo(server.url);
    const film = await get();
    assert.equal(film.whole, false, 'never a quiet end, which the converter would take for that of the film');
    assert.deepEqual(heard, [`over: ${why}`]);
    const asked = server.asked.length;
    assert.equal(asked, why === 'No such job' ? 2 : 6);
    assert.equal(await status('GET', `${API}/media/${MEDIA}`), 404);
    assert.equal(server.asked.length, asked);
  });
}

test('the run is over: the film has changed since', async () => {
  const server = await serverWith();
  server.onFilm = (n) => {
    if (n) server.written = new Date(1.8e12).toUTCString();
    return n ? 'answers' : { line: 'closed', after: 1000 };
  };
  const { get, heard } = await relayTo(server.url);
  const film = await get();
  assert.deepEqual([film.whole, film.body.equals(FILM.subarray(0, 1000))], [false, true]);
  assert.deepEqual(heard, ['over: the film has changed']);
});

/* ------------------------------ the uploads ----------------------------- */

for (const line of ['closed', 'reset', 'silent'] as const) {
  test(`every other upload finds the line ${line}: all arrive whole, in their order`, async () => {
    Object.assign(relayTiming, { stillMs: 400, bytesPerMs: 1e5 });
    const server = await serverWith();
    server.onUpload = (n) => (n % 2 ? 'answers' : { line });
    const { put, run, heard } = await relayTo(server.url);
    const parts = [0, 1, 2].map(() => crypto.randomBytes(900_000));
    for (const [n, part] of parts.entries()) {
      assert.equal(await put(`seg${n}.ts`, part, n % 2 ? 'POST' : 'PUT'), 200);
      assert.equal(await put('ff.m3u8', `list ${n}`), 200);
    }
    await run.sent();
    assert.deepEqual(names(server.uploads), [0, 1, 2].flatMap((n) => [`seg${n}.ts 200`, 'ff.m3u8 200']));
    assert.ok(server.uploads.every((u, i) => u.body.equals(i % 2 ? Buffer.from(`list ${(i - 1) / 2}`) : parts[i / 2])));
    assert.deepEqual([...new Set(server.requests)], [`PUT ${API}/out/${OUT}/seg0.ts`, `PUT ${API}/out/${OUT}/ff.m3u8`, `POST ${API}/out/${OUT}/seg1.ts`, `PUT ${API}/out/${OUT}/seg2.ts`]);
    assert.deepEqual(heard, ['begun']);
  });
}

test('an upload is taken at once and sent when it is its turn: one at a time, as the converter has begun them', async () => {
  const server = await serverWith();
  let answer = () => {};
  server.ready = new Promise<void>((resolve) => (answer = resolve));
  const { put, to, run, heard } = await relayTo(server.url);
  const first = to(`${API}/out/${OUT}/seg0.ts`, { method: 'PUT' });
  first.write('the first ');
  await until('its beginning', () => heard.includes('begun'));
  // These are whole before the first one is.
  assert.deepEqual([await put('ff.m3u8', 'list 0'), await put('seg1.ts', 'the second part')], [200, 200]);
  await sleep(100);
  assert.deepEqual(server.requests, []);
  first.end('part');
  await until('the first one', () => server.requests.length > 0);
  await sleep(100);
  assert.deepEqual(server.requests, [`PUT ${API}/out/${OUT}/seg0.ts`]);
  answer();
  await run.sent();
  assert.deepEqual(server.uploads.map((u) => `${u.name}: ${u.body}`), ['seg0.ts: the first part', 'ff.m3u8: list 0', 'seg1.ts: the second part']);
});

test('what an answer to an upload means', async () => {
  const server = await serverWith();
  const { put, run, over, heard } = await relayTo(server.url);
  const later: Does[] = [{ status: 503, error: 'not_now' }, { status: 502 }, { status: 503 }, { status: 504 }, { status: 404 }];
  const no = [500, 400, 403, 302];
  const does: Record<string, Does[]> = {
    'seg0.ts': [...later, ...later],
    'seg1.ts': [{ status: 507, error: 'internal_error' }],
    'seg2.ts': [{ status: 413, error: 'error' }],
    ...Object.fromEntries(no.map((status, i) => [`seg${3 + i}.ts`, Array(9).fill({ status, error: 'error', location: '/elsewhere' })])),
    // As a web server says that it has no such range: it has taken the file all the same.
    'seg7.ts': [{ status: 416 }],
  };
  server.onUpload = (_n, name) => does[name]?.shift() ?? 'answers';
  for (let n = 0; n < 9; n++) assert.equal(await put(`seg${n}.ts`, 'x'), 200);
  await run.sent();
  assert.deepEqual(names(server.uploads), [
    ...[...later, ...later].map((d) => `seg0.ts ${(d as { status: number }).status}`), 'seg0.ts 200',
    'seg1.ts 507', 'seg2.ts 413', ...no.flatMap((status, i) => Array(5).fill(`seg${3 + i}.ts ${status}`)), 'seg7.ts 416', 'seg8.ts 200',
  ]);
  assert.ok(server.requests.every((r) => r.startsWith(`PUT ${API}/out/`)), 'no redirect is followed');
  const said = recentLogLines(2000).filter((l) => l.includes('[WARN] relay')).map((l) => [/seg\d/.exec(l)?.[0], /HTTP (\d+)/.exec(l)?.[1]]);
  assert.deepEqual(said, [['seg1', '507'], ['seg2', '413'], ...no.map((status, i) => [`seg${3 + i}`, `${status}`])], 'one line for each that is left out');

  assert.deepEqual(over(), []);
  server.onUpload = () => ({ status: 404, error: 'not_found', message: 'No such job' });
  await put('seg9.ts', 'x');
  await until('the end of the run', () => over().length > 0);
  assert.deepEqual(heard, ['begun', 'over: No such job']);
  const { length } = server.requests;
  assert.equal(await put('seg10.ts', 'x'), 404);
  await run.sent();
  assert.equal(server.requests.length, length);
});

test('the answer to an upload may take the longer the more of it there is, since the system can still be sending it', async () => {
  // 200 ms, and 2 s more for this upload.
  Object.assign(relayTiming, { stillMs: 200, bytesPerMs: 100 });
  const server = await serverWith();
  server.ready = sleep(1000);
  const { put, run } = await relayTo(server.url);
  await put('seg0.ts', Buffer.alloc(200_000));
  await run.sent();
  assert.deepEqual([names(server.uploads), server.requests.length], [['seg0.ts 200'], 1]);
});

test('an upload that the converter doesn\'t finish is never sent, and holds up nothing', async () => {
  const server = await serverWith();
  const { to, put, run } = await relayTo(server.url);
  const broken = to(`${API}/out/${OUT}/seg0.ts`, { method: 'PUT' });
  broken.on('error', () => {});
  broken.write('half of ');
  await sleep(50);
  assert.equal(await put('seg1.ts', 'whole'), 200);
  broken.destroy();
  await run.sent();
  assert.deepEqual(names(server.uploads), ['seg1.ts 200']);
  assert.equal(server.requests.length, 1);
});

test('an upload that is larger than the server takes is read to its end and left out', async () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const server = await serverWith();
  const { to, put, run } = await relayTo(server.url);
  const piece = Buffer.alloc(4 * 1024 * 1024);
  const before = process.memoryUsage().arrayBuffers;
  const large = to(`${API}/out/${OUT}/seg0.ts`, { method: 'PUT' });
  const answered = once(large, 'response');
  for (let sent = 0; sent <= MAX_UPLOAD; sent += piece.length) if (!large.write(piece)) await once(large, 'drain');
  await until('it to be left out', () => /seg0\.ts/.test(recentLogLines(1)[0] ?? ''));
  await until('its memory to be free again, although the converter hasn\'t finished it', () => {
    gc();
    return process.memoryUsage().arrayBuffers - before < MAX_UPLOAD / 8;
  }, 4000);
  large.end();
  assert.equal((await answered)[0].statusCode, 413);
  await put('seg1.ts', 'x');
  await run.sent();
  assert.deepEqual(names(server.uploads), ['seg1.ts 200']);
  assert.match(recentLogLines(1)[0] ?? '', /\[WARN\] relay: seg0\.ts/);
});

test('a list that is larger than the server takes is left out as well: it takes less of that than of a part', async () => {
  const server = await serverWith();
  const { put, run } = await relayTo(server.url);
  const large = Buffer.alloc(4 * 1024 * 1024 + 1);
  assert.deepEqual([await put('seg0.ts', large), await put('ff.m3u8', large), await put('init.mp4', large), await put('ff.m3u8', 'x')], [200, 413, 413, 200]);
  await run.sent();
  assert.deepEqual(names(server.uploads), ['seg0.ts 200', 'ff.m3u8 200']);
});

/* -------------------------------- memory -------------------------------- */

test('when too much waits in memory the converter gets no more of its film, but can still send', async () => {
  relayTiming.maxBytes = 1_000_000;
  const server = await serverWith(LONG_FILM);
  let takes = false;
  server.onUpload = () => (takes ? 'answers' : { status: 503, error: 'not_now' });
  const { put, stopped, get } = await relayTo(server.url);
  const film = await stopped();
  assert.equal(await put('seg0.ts', Buffer.alloc(1_100_000)), 200);
  film.resume();
  // It still gets what was on its way.
  for (let before = -1; film.bytes !== before; await sleep(300)) before = film.bytes;
  assert.ok(film.bytes < LONG_FILM.length);
  let second: Got | null = null;
  void get('bytes=39000000-').then((got) => (second = got));
  await sleep(100);
  assert.deepEqual([second, server.asked.length], [null, 1], 'one that begins now gets nothing at all');
  assert.equal(await put('seg1.ts', 'x'), 200);
  takes = true;
  await until('the rest', () => film.bytes === LONG_FILM.length && !!second);
  assert.ok(second!.body.equals(LONG_FILM.subarray(39_000_000)));
  assert.deepEqual(names(server.uploads.filter((u) => u.status === 200)), ['seg0.ts 200', 'seg1.ts 200']);
});

test('too much waits in memory while a slow line brings the film: no more of that is passed on, and all of it later', async () => {
  relayTiming.maxBytes = 1_000_000;
  const server = await serverWith();
  let takes = false;
  server.onFilm = (n) => (n ? 'answers' : 'drips');
  server.onUpload = () => (takes ? 'answers' : { status: 503, error: 'not_now' });
  const { put, stopped } = await relayTo(server.url);
  const film = await stopped();
  film.resume();
  await until('some of it', () => film.bytes > 0);
  await put('seg0.ts', Buffer.alloc(1_100_000));
  const { bytes } = film;
  await sleep(500);
  // (What had been passed on by then can still be on its way.)
  assert.ok(film.bytes <= bytes + 2000 && film.bytes < 200_000, `${bytes}, then ${film.bytes}`);
  takes = true;
  await until('the upload', () => server.uploads.at(-1)?.status === 200);
  server.cut();
  await until('all of the film', () => film.bytes === FILM.length);
});

test('parts that aren\'t finished yet don\'t hold back the film, without which they never would be', async () => {
  relayTiming.maxBytes = 1_000_000;
  const server = await serverWith();
  const { to, get, put, run } = await relayTo(server.url);
  const part = to(`${API}/out/${OUT}/seg0.ts`, { method: 'PUT' });
  await new Promise<void>((resolve) => part.write(Buffer.alloc(1_500_000), () => resolve()));
  await sleep(100);
  assert.ok((await get()).body.equals(FILM));
  // Nor does one that is whole, but has to wait for the first.
  await put('seg1.ts', 'x');
  assert.ok((await get()).body.equals(FILM));
  part.end();
  await run.sent();
  assert.deepEqual(server.uploads.map((u) => u.body.length), [1_500_000, 1]);
});

test('what waits for a run that is over takes up no room', async () => {
  relayTiming.maxBytes = 1_000_000;
  const server = await serverWith();
  server.onUpload = () => ({ status: 503, error: 'not_now' });
  const { relay, run, put } = await relayTo(server.url);
  await put('seg0.ts', Buffer.alloc(1_100_000));
  relay.open('other', 'other', { begun: () => {}, alive: () => {}, over: () => {} });
  const film = all(http.get(`${relay.url}${API}/media/other`, { agent: false }));
  await sleep(100);
  assert.deepEqual(server.asked, []);
  run.close();
  assert.ok((await film).body.equals(FILM));
});

/* -------------------------- runs, address, lines ------------------------- */

test('it answers for the runs that are open, and only what a converter asks for', async () => {
  const server = await serverWith();
  const { relay, run, status, to } = await relayTo(server.url);
  const [film, part] = [`${API}/media/${MEDIA}`, `${API}/out/${OUT}/seg0.ts`];
  for (const at of ['/', '/api/v1/system/info', `${API}/media/${OUT}`, `${API}/out/${MEDIA}/seg0.ts`, `${API}/media/another`, `${film}/x`, `${film}?x`, `${API}/out/${OUT}`, `${API}/out/${OUT}/`, `${API}/out/${OUT}/..`, `${API}/out/${OUT}/a/b`, `${API}/out/${OUT}/%2e%2e`]) {
    for (const method of ['GET', 'PUT']) {
      // (As it stands: http.request would tidy it up.)
      assert.equal(await status(method, at), 404, `${method} ${at}`);
    }
  }
  for (const [method, at] of [['PUT', film], ['POST', film], ['DELETE', film], ['GET', part], ['DELETE', part], ['PATCH', part]]) assert.equal(await status(method, at), 405, `${method} ${at}`);
  const waits = to(part, { method: 'PUT' });
  waits.on('error', () => {});
  waits.write('half of ');
  await sleep(50);
  run.close();
  await until('it to be broken off', () => waits.destroyed);
  assert.deepEqual([await status('GET', film), await status('PUT', part)], [404, 404]);
  assert.deepEqual(server.requests, []);
  assert.match(relay.url, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('two runs at once: each has its own film, uploads and end', async () => {
  const server = await serverWith();
  const { relay, get, put, run, heard } = await relayTo(server.url);
  const over: string[] = [];
  const other = relay.open('other', 'other', { begun: () => {}, alive: () => {}, over: (why) => void over.push(why) });
  server.onUpload = (_n, name) => (name === 'seg7.ts' ? { status: 404, error: 'not_found', message: 'No such job' } : 'answers');
  const film = get();
  await all(http.request(`${relay.url}${API}/out/other/seg7.ts`, { method: 'PUT', agent: false }).end('x'));
  await other.sent();
  assert.deepEqual(over, ['No such job']);
  assert.ok((await film).body.equals(FILM));
  await put('seg0.ts', 'x');
  await run.sent();
  assert.deepEqual([names(server.uploads), heard], [['seg7.ts 404', 'seg0.ts 200'], ['begun']]);
});

test('with a new control connection, or none any more, what is under way begins again', async () => {
  const server = await serverWith();
  server.onFilm = (n) => (n < 2 ? { line: 'silent', after: 1000 } : 'answers');
  server.onUpload = (n) => (n < 2 ? { line: 'silent' } : 'answers');
  const { relay, get, put, run } = await relayTo(server.url);
  const film = get();
  await put('seg0.ts', 'x');
  const { underWay } = server;
  await until('both', () => underWay.film === 1 && underWay.uploads === 1 && server.asked.length === 1);
  await sleep(50);
  relay.newLine(null);
  await until('both again', () => server.asked.length === 2 && server.requests.length === 4);
  await sleep(50);
  relay.newLine('127.0.0.1');
  assert.ok((await film).body.equals(FILM));
  await run.sent();
  assert.deepEqual(names(server.uploads), ['seg0.ts 200']);
  assert.deepEqual(server.asked, ['all', 'bytes=1000- if', 'bytes=2000- if']);
});

test('the control connection changes all the time while the film is on its way: it arrives whole', async () => {
  relayTiming.againMs = 1;
  const server = await serverWith(LONG_FILM);
  const { relay, get } = await relayTo(server.url);
  const changes = setInterval(() => relay.newLine(null), 5);
  cleanup.push(() => clearInterval(changes));
  assert.ok((await get()).body.equals(LONG_FILM));
  assert.ok(server.asked.length > 5, `asked ${server.asked.length} times`);
});

test('the control connection changes just when the end of the film, which is here already, may be passed on: it comes again', async () => {
  relayTiming.maxBytes = 1_000_000;
  const film = FILM.subarray(0, 5000);
  const server = await serverWith(film);
  server.onFilm = (n) => (n ? 'answers' : 'drips');
  server.onUpload = () => ({ status: 503, error: 'not_now' });
  const { relay, run, put } = await relayTo(server.url);
  relay.open('other', 'other', { begun: () => {}, alive: () => {}, over: () => {} });
  const got = all(http.get(`${relay.url}${API}/media/other`, { agent: false }));
  await until('its beginning', () => server.asked.length > 0);
  // From here on too much waits in memory, until that run is over.
  await put('seg0.ts', Buffer.alloc(1_100_000));
  await until('its end', () => server.underWay.film === 0);
  await sleep(50);
  run.close();
  relay.newLine(null);
  assert.ok((await got).body.equals(film));
  assert.equal(server.asked.length, 2);
});

for (const range of [undefined, 'bytes=500-2499']) {
  test(`the converter has been given all of ${range ?? 'the film'}, but may have no more just then: when the control connection changes, nothing more is asked for`, async () => {
    const film = FILM.subarray(0, 2500);
    const server = await serverWith(film);
    let goOn = () => {};
    const rest = new Promise<void>((resolve) => (goOn = resolve));
    server.onFilm = () => ({ first: 1000, rest });
    let takes = false;
    server.onUpload = () => (takes ? 'answers' : { status: 503, error: 'not_now' });
    const { relay, run, put, to, over } = await relayTo(server.url);
    await put('seg0.ts', 'x');
    // As FFmpeg does, it keeps its line after the last byte: it still has to make the last parts of the film.
    const line = new http.Agent({ keepAlive: true });
    cleanup.push(() => line.destroy());
    const request = to(`${API}/media/${MEDIA}`, { agent: line, headers: range ? { range } : {} }).end();
    const got = all(request);
    await once(request, 'response');
    // From now on the upload that waits is too much. (The last piece has to come on its own: the end of an answer that comes in one go
    // is heard all the same.)
    relayTiming.maxBytes = 1;
    goOn();
    assert.ok((await got).body.equals(range ? film.subarray(500) : film));
    relay.newLine(null);
    takes = true;
    await until('room again', () => server.uploads.at(-1)?.status === 200);
    await sleep(200);
    assert.deepEqual([server.asked, over()], [[range ?? 'all'], []]);
    // On the same line, which is free only when the answer before has come to its end.
    assert.equal((await all(to(`${API}/out/${OUT}/seg1.ts`, { method: 'PUT', agent: line }).end('x'))).status, 200);
    await run.sent();
    assert.deepEqual(names(server.uploads.filter((u) => u.status === 200)), ['seg0.ts 200', 'seg1.ts 200']);
  });
}

test('it goes to the address of the control connection, under the server\'s own name', async () => {
  const asked: string[] = [];
  const { port } = await listens(http.createServer((req, res) => {
    asked.push(`${req.headers.host}${req.url}`);
    res.end('the film');
  }));
  const { relay, get } = await relayTo(`http://a-name-nobody-knows.invalid:${port}/vibe/`);
  relay.newLine('127.0.0.1');
  assert.equal(String((await get()).body), 'the film');
  // That connection is lost: its address stays the last one known.
  relay.newLine(null);
  assert.equal(String((await get()).body), 'the film');
  assert.deepEqual(asked, Array(2).fill(`a-name-nobody-knows.invalid:${port}/vibe${API}/media/${MEDIA}`));
});

test('the server is at another port from now on: the film is whole and the upload arrives', async () => {
  const [before, now] = [await serverWith(), await serverWith()];
  before.onFilm = () => ({ line: 'silent', after: 700_000 });
  before.onUpload = () => ({ line: 'silent' });
  const { relay, run, get, put, over } = await relayTo(before.url);
  let film: Got | null = null;
  void get().then((got) => (film = got));
  await put('seg0.ts', 'the first part');
  await until('both to be under way', () => before.underWay.film === 1 && before.underWay.uploads === 1);
  await sleep(100);
  before.cut();
  const { length } = before.requests;
  relay.newLine('127.0.0.1', null, `${now.url}/`);
  await until('all of the film', () => !!film);
  assert.ok(film!.body.equals(FILM));
  await run.sent();
  assert.deepEqual([starts(now.asked).map((byte) => byte > 0 && byte <= 700_000), now.uploads.map((u) => `${u.name}: ${u.body}`)], [[true], ['seg0.ts: the first part']]);
  assert.deepEqual([before.requests.length, over()], [length, []]);
  // Without a word about it, it stays there.
  relay.newLine(null);
  relay.newLine('127.0.0.1');
  assert.ok((await get()).body.equals(FILM));
  assert.equal(now.asked.length, 2);
});

/** A second address of this computer. */
const ANOTHER = '127.0.0.2';
const noOther = process.platform === 'darwin' && 'macOS has only 127.0.0.1';
/** An address that this computer doesn't have. (All of these are set aside for examples, but a virtual machine can have one of them all the same.) */
const NOWHERE = ['192.0.2.1', '198.51.100.1', '203.0.113.1'].find((address) => !Object.values(os.networkInterfaces()).flat().some((own) => own?.address === address));

test('requests go out from the address of the control line', { skip: noOther }, async () => {
  const server = await serverWith();
  const { relay, run, get, put } = await relayTo(server.url);
  /** Where the server sees the film and an upload come from. */
  const from = async () => {
    server.from.length = 0;
    assert.ok((await get()).body.equals(FILM));
    await put('seg0.ts', 'x');
    await run.sent();
    return server.from;
  };
  relay.newLine('127.0.0.1', ANOTHER);
  assert.deepEqual(await from(), [ANOTHER, ANOTHER]);
  // That connection is lost: its address stays the last one known.
  relay.newLine(null);
  assert.deepEqual(await from(), [ANOTHER, ANOTHER]);
  relay.newLine('127.0.0.1', '127.0.0.1');
  assert.deepEqual(await from(), ['127.0.0.1', '127.0.0.1']);
  // One that doesn't say: the address of the connection before is no part of it.
  relay.newLine('127.0.0.1', ANOTHER);
  relay.newLine('127.0.0.1');
  assert.deepEqual(await from(), ['127.0.0.1', '127.0.0.1']);
});

// (The system has another word for the second: a line to an IPv4 address never goes out from an IPv6 one.)
for (const [what, address] of [['is gone', NOWHERE], ['can\'t be used for a line to the server', '::1']] as const) {
  test(`an address that ${what}: requests go out without it, and the next control line brings a new one`, { skip: noOther }, async () => {
    const server = await serverWith();
    const { relay, run, get, put, over } = await relayTo(server.url);
    relay.newLine('127.0.0.1', address);
    const both = Promise.all([get(), put('seg0.ts', 'x')]);
    await until('the film and the upload', () => server.requests.length === 2);
    const [film] = await both;
    await run.sent();
    assert.ok(film.body.equals(FILM));
    assert.deepEqual([server.from, over()], [['127.0.0.1', '127.0.0.1'], []]);
    relay.newLine('127.0.0.1', ANOTHER);
    assert.ok((await get()).body.equals(FILM));
    assert.equal(server.from.at(-1), ANOTHER);
  });
}

test('an address that is away for a moment: requests go out without it for some time, and then from it again, on the same control line', { skip: noOther }, async (t) => {
  let away = true;
  /** How often a request was to go out from it. */
  let tries = 0;
  const { request } = http;
  t.mock.method(http, 'request', (url: URL, o: http.RequestOptions) => {
    if (o.localAddress !== ANOTHER) return request(url, o);
    tries++;
    return request(url, { ...o, localAddress: away ? NOWHERE : ANOTHER });
  });
  relayTiming.withoutMs = 60_000;
  const server = await serverWith();
  const { relay, get } = await relayTo(server.url);
  relay.newLine('127.0.0.1', ANOTHER);
  /** Where the server sees the film come from, and the tries until then. */
  const film = async () => {
    assert.ok((await get()).body.equals(FILM));
    return [server.from.at(-1), tries];
  };
  assert.deepEqual([await film(), await film()], [['127.0.0.1', 1], ['127.0.0.1', 1]]);
  away = false;
  assert.deepEqual(await film(), ['127.0.0.1', 1], 'it is there again, but not asked for yet');
  relayTiming.withoutMs = 0;
  assert.deepEqual(await film(), [ANOTHER, 2]);
  // As if it had been missed just now.
  relayTiming.withoutMs = 60_000;
  assert.deepEqual(await film(), ['127.0.0.1', 2]);
  relay.newLine('127.0.0.1', ANOTHER);
  assert.deepEqual(await film(), [ANOTHER, 3], 'on a new line at once');
});

test('https: the certificate has to be the one for the server\'s name, wherever that is', async () => {
  const { key, cert } = certificateFor('vibe.invalid');
  const asked: unknown[] = [];
  let connections = 0;
  const server = https.createServer({ key, cert }, (req, res) => {
    asked.push((req.socket as tls.TLSSocket & { servername?: string }).servername);
    res.end('the film');
  });
  server.on('connection', () => connections++).on('tlsClientError', () => {});
  const { port } = await listens(server);
  const [right, wrong] = [await relayTo(`https://vibe.invalid:${port}`), await relayTo(`https://another.invalid:${port}`)];
  for (const { relay } of [right, wrong]) relay.newLine('127.0.0.1');

  const film = right.get();
  await until('three tries', () => connections >= 3);
  assert.deepEqual(asked, [], 'not one that nobody vouches for');

  const trusted = tls.getCACertificates('default');
  cleanup.push(() => tls.setDefaultCACertificates(trusted));
  tls.setDefaultCACertificates([...trusted, cert]);
  assert.deepEqual([String((await film).body), asked], ['the film', ['vibe.invalid']]);
  connections = 0;
  void wrong.get();
  await until('three tries under the other name', () => connections >= 3);
  assert.equal(asked.length, 1, 'not one for another name');
});

test('https: requests go out without an address that is gone there as well', async () => {
  const { key, cert } = certificateFor('vibe.invalid');
  const trusted = tls.getCACertificates('default');
  cleanup.push(() => tls.setDefaultCACertificates(trusted));
  tls.setDefaultCACertificates([...trusted, cert]);
  const from: unknown[] = [];
  const { port } = await listens(https.createServer({ key, cert }, (req, res) => {
    from.push(req.socket.remoteAddress);
    res.end('the film');
  }));
  const { relay, get, over } = await relayTo(`https://vibe.invalid:${port}`);
  relay.newLine('127.0.0.1', NOWHERE);
  assert.equal(String((await get()).body), 'the film');
  assert.deepEqual([from, over()], [['127.0.0.1'], []]);
});

test('opening a line has its own, shorter limit', async () => {
  relayTiming.openMs = 200;
  let connections = 0;
  // It takes the connection, but the handshake never comes about.
  const { port } = await listens(net.createServer(() => void connections++));
  const { get } = await relayTo(`https://127.0.0.1:${port}`);
  void get();
  await until('three tries', () => connections >= 3, 4000);
});

test('a relay alone doesn\'t keep the program going', async () => {
  const keeping = () => process.getActiveResourcesInfo().filter((kind) => /Server|Timeout/.test(kind)).sort();
  const before = keeping();
  const relay = await Relay.start('http://127.0.0.1:1');
  cleanup.push(() => relay.close());
  assert.deepEqual(keeping(), before);
});

/** Lines and clocks that this program has, apart from the server's listener. (Those of the test before can still be about to end.) */
const linesAndClocks = () => process.getActiveResourcesInfo().filter((kind) => /TCPSocket|Timeout/.test(kind));
const noneLeft = () => until('no line and no clock to be left', () => !linesAndClocks().length, 4000);

for (const what of ['run', 'relay'] as const) {
  for (const [when, does] of [['on their lines', { line: 'silent', after: 1000 }], ['between two tries', { status: 503 }]] as [string, Does][]) {
    test(`a ${what} is closed while its film and an upload are ${when}: no line to the server is left, and no clock`, async () => {
      relayTiming.againMs = 60_000;
      const server = await serverWith();
      server.onFilm = server.onUpload = () => does;
      await noneLeft();
      const { relay, run, get, put, status } = await relayTo(server.url);
      const film = get();
      assert.equal(await put('seg0.ts', 'x'), 200);
      const { underWay } = server;
      const lines = when === 'on their lines' ? 1 : 0;
      await until('both', () => server.requests.length === 2 && underWay.film === lines && underWay.uploads === lines);
      await sleep(100);
      assert.ok(linesAndClocks().length >= 2);
      (what === 'run' ? run : relay).close();
      await until('the server to be rid of both', () => underWay.film === 0 && underWay.uploads === 0, 4000);
      assert.equal((await film).whole, false);
      await noneLeft();
      assert.equal(server.requests.length, 2);
      assert.equal(await status('GET', '/'), what === 'run' ? 404 : 0, 'the relay listens for as long as it isn\'t closed itself');
    });
  }
}

test('what the converter and the server have whole leaves no line and no clock behind', async () => {
  const server = await serverWith();
  const { run, get, put } = await relayTo(server.url);
  assert.ok((await get()).body.equals(FILM));
  await put('seg0.ts', 'x');
  await run.sent();
  await noneLeft();
});

test('an error of its listener is in the log, each time, and it goes on', async () => {
  const server = await serverWith();
  const { relay, get } = await relayTo(server.url);
  const { listener } = relay as unknown as { listener: http.Server };
  for (const code of ['EMFILE', 'ENFILE']) listener.emit('error', Object.assign(new Error(`accept ${code}`), { code }));
  assert.deepEqual(recentLogLines(2).map((l) => /\[WARN\] relay: .*accept (\w+)/.exec(l)?.[1]), ['EMFILE', 'ENFILE']);
  assert.ok((await get()).body.equals(FILM));
});

/* ------------------- what a run waits for, and its end ------------------- */

test('a line that only drips and a converter that takes nothing are told apart', async () => {
  Object.assign(relayTiming, { windowMs: 1000, aliveMs: 200 });
  const server = await serverWith(LONG_FILM);
  const { run, to, heard, stopped, put } = await relayTo(server.url);
  server.onFilm = () => 'drips';
  assert.equal(run.waitsFor, null);
  const film = to(`${API}/media/${MEDIA}`).end();
  film.on('error', () => {}).on('response', (a) => a.on('error', () => {}).resume());
  await until('the network', () => run.waitsFor === 'network', 4000);
  assert.deepEqual(heard.filter((h) => h !== 'alive null'), ['alive network'], 'nothing is said about it before the time is full');
  await until('signs of life', () => heard.filter((h) => h === 'alive network').length > 3, 4000);
  film.destroy();

  server.onFilm = () => 'answers';
  await stopped();
  await until('the converter', () => run.waitsFor === 'converter', 4000);
  // Once it has been given all that fits on the way to it, and takes nothing.
  await atRest(() => heard.length, 800, 'signs of life of one that hangs');
  assert.equal(heard.at(-1), 'alive converter');

  // A finished part that doesn't get away.
  server.onUpload = () => ({ line: 'silent' });
  await put('seg0.ts', 'x');
  await until('the network once more', () => run.waitsFor === 'network', 4000);
});

test('sent: once the server has what the converter sent last, also when that comes a moment after its end', async () => {
  relayTiming.settleMs = 400;
  const server = await serverWith();
  let answer = () => {};
  server.ready = new Promise<void>((resolve) => (answer = resolve));
  const { run, put } = await relayTo(server.url);
  let sent = false;
  const done = run.sent().then(() => (sent = true));
  await sleep(20);
  await put('seg0.ts', 'x');
  await until('it to be under way', () => server.requests.length > 0);
  await sleep(600);
  assert.equal(sent, false);
  answer();
  await done;
  assert.deepEqual(names(server.uploads), ['seg0.ts 200']);
});

test('sent: this program was held up while the last upload came in', async () => {
  const server = await serverWith();
  const { relay, run } = await relayTo(server.url);
  const line = net.connect(Number(new URL(relay.url).port), '127.0.0.1');
  await once(line, 'connect');
  line.end(`PUT ${API}/out/${OUT}/seg0.ts HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nwhole`);
  const sent = run.sent();
  for (const end = Date.now() + 3 * relayTiming.settleMs; Date.now() < end; );
  await sent;
  assert.deepEqual(names(server.uploads), ['seg0.ts 200']);
});

test('sent: nothing is wanted of the run any more', async () => {
  const server = await serverWith();
  server.onUpload = () => ({ status: 503, error: 'not_now' });
  const { run, put } = await relayTo(server.url);
  await put('seg0.ts', 'x');
  const sent = run.sent();
  await sleep(2 * relayTiming.settleMs);
  run.close();
  await sent;
  // (One that was on its way just then can still arrive.)
  await sleep(50);
  const { length } = server.requests;
  await sleep(100);
  assert.equal(server.requests.length, length);
  assert.deepEqual(server.uploads.map((u) => u.status).filter((s) => s !== 503), []);
});

/* ------------------------------ the command ----------------------------- */

for (const base of ['http://server:8096', 'https://home.example/vibe']) {
  test(`a command goes through the relay: three addresses change and nothing else (${base})`, () => {
    // (With "-i" in the place of a value, too: what comes after that is no film.)
    const command = (at: string) => ['-hide_banner', '-ss', '10', '-preset', '-i', '-hls_segment_type', 'mpegts', '-i', `${at}${API}/media/the-film`, '-c:v', 'libx264', '-hls_segment_filename', `${at}${API}/out/the-run/seg%d.m4s`, '-hls_fmp4_init_filename', 'init.mp4', '-f', 'hls', '-method', 'PUT', `${at}${API}/out/the-run/ff.m3u8`];
    const args = command(base);
    assert.equal(validateWorkerArgs(args, `${base}/`), null);
    assert.deepEqual(throughRelay(args, `${base}/`, 'http://127.0.0.1:5000'), { args: command('http://127.0.0.1:5000'), media: 'the-film', out: 'the-run' });
    assert.deepEqual(args, command(base), 'the command that was checked stays as it is');
  });
}

/* --------------------------- the real converter -------------------------- */

for (const [kind, first, last] of [['mpegts', 'seg0.ts', 'seg9.ts'], ['fmp4', 'init.mp4', 'seg9.m4s']]) {
  test(`the real converter (${kind}): through a line that breaks all the time every file arrives as through a smooth one`, { skip: lacking('libx264') }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-relay-'));
    cleanup.push(() => removeAll(dir));
    // (With a proxy in its environment it asks that one, even for 127.0.0.1.)
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^http_proxy$/i.test(name)));
    const convert = async (args: string[]) => (await once(spawn(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'], cwd: dir, env }), 'exit'))[0] as number | null;
    const file = path.join(dir, 'film.mkv');
    assert.equal(await convert(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', file]), 0);

    const through = async (rough: boolean) => {
      const server = await serverWith(fs.readFileSync(file));
      if (rough) {
        server.onFilm = (n) => ({ line: n % 2 ? 'closed' : 'reset', after: n % 3 ? 90_000 + 7777 * n : 0 });
        server.onUpload = (n) => (n % 3 ? 'answers' : { line: n % 2 ? 'closed' : 'reset' });
      }
      const { relay, run, over } = await relayTo(server.url);
      const { args, media, out } = throughRelay(['-i', `${server.url}${API}/media/${MEDIA}`, '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_segment_type', kind, '-hls_fmp4_init_filename', 'init.mp4', '-hls_playlist_type', 'event',
        '-hls_segment_filename', `${server.url}${API}/out/${OUT}/seg%d.${kind === 'fmp4' ? 'm4s' : 'ts'}`, '-method', 'PUT', `${server.url}${API}/out/${OUT}/ff.m3u8`], server.url, relay.url);
      assert.deepEqual([media, out], [MEDIA, OUT]);
      const code = await convert(args);
      await run.sent();
      return { result: { code, over: over(), files: server.uploads.map((u) => `${u.name} ${crypto.createHash('md5').update(u.body).digest('hex')}`) }, requests: server.asked.length };
    };
    const [smooth, rough] = [await through(false), await through(true)];
    const arrived = smooth.result.files.map((f) => f.split(' ')[0]);
    assert.ok(arrived.includes(first) && arrived.includes(last), arrived.join(', '));
    assert.deepEqual(rough.result, smooth.result);
    assert.equal(rough.result.code, 0);
    assert.ok(rough.requests > 5, `the film was asked for ${rough.requests} times`);
  });
}

test('the log names no address of a run, whatever happened to it', () => {
  const lines = recentLogLines(2000).filter((l) => l.includes(' relay: '));
  assert.ok(lines.length > 50, `${lines.length} lines`);
  assert.deepEqual(lines.filter((l) => l.includes(MEDIA) || l.includes(OUT)), []);
});

/** A certificate for this name that vouches for itself (the parts of X.509 that are needed for it), and its key. */
function certificateFor(name: string): { key: string; cert: string } {
  const der = (tag: number, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
    return Buffer.concat([Buffer.from([tag, ...size]), body]);
  };
  const SEQUENCE = 0x30;
  const hex = (s: string) => Buffer.from(s, 'hex');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const signedWith = der(SEQUENCE, hex('06082a8648ce3d040302')); // ECDSA with SHA-256
  const who = der(SEQUENCE, der(0x31, der(SEQUENCE, hex('0603550403'), der(0x0c, Buffer.from(name))))); // CN
  const year = (y: number) => der(0x17, Buffer.from(`${y}0101000000Z`));
  const alsoNamed = der(SEQUENCE, hex('0603551d11'), der(0x04, der(SEQUENCE, der(0x82, Buffer.from(name))))); // subjectAltName
  const body = der(SEQUENCE, der(0xa0, hex('020102')), hex('020101'), signedWith, who, der(SEQUENCE, year(20), year(49)), who,
    publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, der(SEQUENCE, alsoNamed)));
  const signature = der(0x03, Buffer.from([0]), crypto.sign('sha256', body, privateKey));
  const cert = der(SEQUENCE, body, signedWith, signature).toString('base64').replace(/.{64}/g, '$&\n');
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: `-----BEGIN CERTIFICATE-----\n${cert}\n-----END CERTIFICATE-----\n` };
}
