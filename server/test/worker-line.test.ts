// How fast the line to each computer that helps is (workers/line.ts), by the test that a new line gets: with the real worker program behind a line of a
// known speed, and with computers of which a test only says what they say. What films show of it afterwards: worker-line-films.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { RoomView } from '../src/services/room.ts';
import type { Computer } from './worker-lines.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { joinRoom } = await import('../src/services/room.ts');
const { helperLineMbps, lineTiming } = await import('../src/services/workers/line.ts');
const reg = await import('../src/services/workers/registry.ts');
const { giveTicket } = await import('../src/services/workers/tickets.ts');
const { hasEncoder } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { cleanup } = await import('./film-jobs.ts');
const { FAKE, REMOVE, sleep, until } = await import('./film-fake.ts');
const { WORKS, convert, program, say, tested, upToDate, workerProgram } = await import('./worker-program.ts');
const { LINE, computer, filmAt, lineOf, near, requests, server, stored, times } = await import('./worker-lines.ts');

let computers = 0;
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

/* ---------------------------------- the test itself ---------------------------------- */

test('lines of 8 and of 100 Mbit/s: both ways are known to within 15 %, after 3 s for each (here in half that time), one line is tested after the other, and nothing of it goes out after that', async () => {
  assert.equal(lineTiming.ms, 3000);
  times({ afterMs: 100, lookMs: 200, ms: 1500 });
  requests.length = 0;
  const computers = await Promise.all([8, 100].map(async (mbps) => {
    const line = await lineOf(mbps);
    const id = await realComputer(line.url, { lineTest: { ms: 1500 } });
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
  for (const { ms } of requests) assert.ok(ms! > 1400 && ms! < 2500, `${ms} ms`);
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
    times({ afterMs: 100, lookMs: 200, ms: 700 });
    const line = await lineOf(8);
    const id = await realComputer(line.url, { lineTest: { ms: 700 } });
    let run: ReturnType<typeof filmAt> | undefined;
    for (const mbps of [8, 100]) {
      line.mbps = mbps;
      requests.length = 0;
      run?.kill('SIGKILL');
      await until('the test to be at work', () => requests.length === n + 1, 20_000);
      await sleep(300);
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

/** How a server answers: with this number, not at all, or by breaking the request off. */
type Answers = number | 'nothing' | 'breaks';
const NONE = { type: 'line.tested', down: null, up: null };
/**
 * The worker program with a server that answers a network test like this, else as it should. `gives`: whether it answers when it is asked for a ticket,
 * after so many requests of this test.
 */
async function atServer(says: { GET?: Answers; PUT?: Answers } = {}, { gives = () => true, ...more }: { gives?: (requests: number) => boolean } & Parameters<typeof program>[0] = {}) {
  const asked: string[] = [];
  const w = await program({
    ...upToDate(), lineTest: { ms: 300 }, env: { VIBE_LOG_LEVEL: 'debug' }, ...more, timing: { silenceMs: 60_000, ticketMs: 400 },
    onWord: (link, m) => void (m.type === 'ticket' && gives(asked.length) && say(link, { type: 'ticket', for: 'network', ticket: `T${asked.length}` })),
    onLine: (req, res) => {
      const method = req.method as 'GET' | 'PUT';
      asked.push(`${method} ${req.headers['x-worker-ticket']}`);
      req.on('error', () => {}).resume();
      const status = says[method] ?? 200;
      if (status === 'breaks') return void req.socket.destroy();
      if (status === 'nothing') return;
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
    asked.length = 0;
    const before = answers().length;
    say(link, { type: 'line.test' });
    await w.until('its answer', () => answers().length > before);
    return answers().at(-1)!;
  };
  /** What its log has said about ways without a figure, once it has said so much. (It comes by another way than the answers.) */
  const why = async (lines = 0) => {
    const said = () => w.said().match(/No figure for .*/g) ?? [];
    await w.until('its log', () => said().length >= lines);
    return said();
  };
  return { w, link, asked, tests, why };
}

test('a server that never asks hears nothing of it; one that gives no ticket hears after a while that there is no figure, as often as it asks', async () => {
  const { link, asked, tests, why } = await atServer({}, { gives: () => false });
  await sleep(500);
  assert.deepEqual(link.heard.filter((m) => m.type === 'ticket' || m.type === 'line.tested'), []);
  for (let n = 0; n < 2; n++) assert.deepEqual(await tests(), NONE);
  assert.deepEqual([asked, await why(1)], [[], ['No figure for what the server sends: no ticket came']]);
});

test('the server takes no test from there just now: that is no figure, also when half of it was done; a way that is closed for good leaves the other. The log says why, once for each reason until a test has had both figures', async () => {
  const says: { GET?: Answers; PUT?: Answers } = {};
  const { asked, tests, why } = await atServer(says);
  const [sends, isSent] = ['No figure for what the server sends: ', 'No figure for what is sent to the server: '];
  for (const [GET, PUT, methods, up, reason] of [
    [503, 200, ['GET T0'], 'none', `${sends}HTTP 503`], [401, 200, ['GET T0'], 'none', `${sends}HTTP 401`],
    [200, 503, ['GET T0', 'PUT T1'], 'none', `${isSent}HTTP 503`], [503, 200, ['GET T0'], 'none', null], [200, 401, ['GET T0', 'PUT T1'], 'none', `${isSent}HTTP 401`],
    [200, 413, ['GET T0', 'PUT T1'], null, `${isSent}HTTP 413`], [200, 200, ['GET T0', 'PUT T1'], 50, null], [503, 200, ['GET T0'], 'none', `${sends}HTTP 503`],
  ] as const) {
    Object.assign(says, { GET, PUT });
    const before = (await why()).length;
    const answer = await tests();
    assert.deepEqual(asked, methods, `${GET} ${PUT}`);
    if (up === 'none') assert.deepEqual(answer, NONE, `${GET} ${PUT}`);
    else assert.ok(near(answer.down, 80, 0.4) && answer.up === up, JSON.stringify([GET, PUT, answer]));
    // (With nothing else in it: no ticket, and no address.)
    assert.deepEqual((await why(before + (reason ? 1 : 0))).slice(before), reason ? [reason] : [], `${GET} ${PUT}`);
  }
});

test('nobody answers the way back at all, or it gets no ticket: that can be so only just now, so it is no test. After the third one in a row the way there counts alone, as it does at once when an answer doesn\'t come in time', async () => {
  const says: { GET?: Answers; PUT?: Answers } = {};
  let most = 2;
  const { asked, tests, why } = await atServer(says, { gives: (requests) => requests < most });
  for (const [PUT, tickets, up] of [['breaks', 2, 'none'], ['breaks', 1, 'none'], [200, 2, 50], ['breaks', 2, 'none'], [200, 1, 'none'], ['breaks', 2, null], ['breaks', 2, 'none'], ['nothing', 2, null]] as const) {
    says.PUT = PUT;
    most = tickets;
    const answer = await tests();
    assert.equal(asked.length, tickets);
    if (up === 'none') assert.deepEqual(answer, NONE, `${PUT}`);
    else assert.ok(near(answer.down, 80, 0.4) && answer.up === up, JSON.stringify([PUT, answer]));
  }
  const isSent = 'No figure for what is sent to the server: ';
  const reasons = (await why(5)).map((line) => line.replace(/E[A-Z]+$/, 'an error'));
  assert.deepEqual(reasons.slice(0, 2), [`${isSent}an error`, `${isSent}no ticket came`]);
  assert.equal(reasons.at(-1), `${isSent}no answer in time`);
});

test('a run that begins ends the test at the worker within 0.5 s too, when the server doesn\'t break it off. While it is converted there is none, and the log says so once', async () => {
  const { w, link, asked, tests, why } = await atServer({}, { fake: WORKS, lineTest: { ms: 3000 } });
  const answer = tests();
  await w.until('the test', () => asked.length === 1);
  const begun = performance.now();
  convert(w, link, 0);
  assert.deepEqual(await answer, { type: 'line.tested', down: null, up: null });
  assert.ok(performance.now() - begun < 500, `after ${performance.now() - begun} ms`);
  for (let n = 0; n < 2; n++) assert.deepEqual([await tests(), asked], [NONE, []]);
  assert.deepEqual(await why(1), ['No figure for the line to the server: a film is converted here']);
});

test('a test of the line and one of how fast the computer is wait for each other', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const { w, asked, tests, why } = await atServer({}, {
    report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], env: { VIBE_LOG_LEVEL: 'debug' },
    speeds: { watch: { lookMs: 50 }, timing: { film: 1000, leastMs: 2000, mostMs: 2000 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  await w.until('the picture of the speed test', () => fs.existsSync(path.join(w.data, 'cache', 'hwdetect', 'speed-fullhd-1.mp4')), 20_000);
  await sleep(300);
  for (let n = 0; n < 2; n++) assert.deepEqual([await tests(), asked], [NONE, []], 'the speed test is running');
  assert.deepEqual(await why(1), ['No figure for the line to the server: a speed test is running here']);
  const hasFigure = () => /The speed of .* is [\d.]+ times its playing speed/.test(w.said());
  assert.equal(hasFigure(), false);
  await w.until('its figure', hasFigure, 20_000);
  assert.ok(near((await tests()).down, 80, 0.4));
});

test('no speed test begins while the line is tested', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const { w, link, asked } = await atServer({}, {
    report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], lineTest: { ms: 2000 },
    speeds: { watch: { lookMs: 1000 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  say(link, { type: 'line.test' });
  await w.until('the test', () => asked.length === 1);
  const folder = path.join(w.data, 'cache', 'hwdetect');
  const begun = () => fs.existsSync(folder) && fs.readdirSync(folder).some((f) => f.startsWith('speed-'));
  await sleep(1400);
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

test('without a figure it is asked again after a while, which the log says once; one of the two ways is one, and what can\'t be true is none', async () => {
  times({ afterMs: 50, lookMs: 200, onceMs: 0 });
  const pc = computer();
  const said = () => recentLogLines(1000).filter((l) => l.includes(`The line to worker ${pc.name}: its test had no figure`)).length;
  for (const [n, [down, up]] of ([[null, null], [0, Infinity], ['94', -1], [NaN, 1e9]] as [number, number][]).entries()) {
    await until('the question', () => pc.asked() === n + 1);
    pc.answers(down, up);
    await sleep(50);
    assert.deepEqual([pc.asked(), helperLineMbps(pc.id), said()], [n + 1, null, 1]);
  }
  await until('the question', () => pc.asked() === 5);
  pc.answers(80, null);
  assert.equal(helperLineMbps(pc.id), 80);
  // Nobody has asked for this one.
  pc.answers(20);
  assert.equal(helperLineMbps(pc.id), 80);
  pc.comes();
  await until('the question', () => pc.asked() === 6);
  pc.answers(null);
  assert.deepEqual([helperLineMbps(pc.id), said()], [80, 2], 'it had one in between');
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
