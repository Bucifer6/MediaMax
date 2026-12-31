// How fast the line to each computer that helps is (workers/line.ts), by the test that a new line gets, and one whose figure keeps films away: with the real
// worker program behind a line of a known speed, and with computers of which a test only says what they say. What films show of it afterwards:
// worker-line-films.test.ts.
import { test, type TestContext } from 'node:test';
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
const { againTiming, filmShows } = await import('../src/services/deviceSpeed.ts');
const { inRuleOrder } = await import('../src/services/placing.ts');
const { joinRoom } = await import('../src/services/room.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const { arrives, helperLineMbps, lineKeepsOut, lineTiming, networkCards, serverLineMbps } = await import('../src/services/workers/line.ts');
const reg = await import('../src/services/workers/registry.ts');
const { giveTicket, takeTicket } = await import('../src/services/workers/tickets.ts');
const { filmWork, getDetectReport, hasEncoder } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { FULL_HD, card, entriesOf, processor, report, takesPlace, thisServer } = await import('./computers.ts');
const { cleanup } = await import('./film-jobs.ts');
const { FAKE, removeAll, sleep, until } = await import('./film-fake.ts');
const { WORKS, convert, program, say, tested, upToDate, workerProgram } = await import('./worker-program.ts');
const { LINE, computer, filmAt, fullDisk, lineOf, near, requests, server, stored, times } = await import('./worker-lines.ts');

let computers = 0;
/** The real worker program, which reaches this server by this address. `wants`: as for workerProgram. */
async function realComputer(reaches: string, wants: object = {}) {
  const { worker: { id }, key } = reg.createWorker(`Garage PC ${++computers}`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  const w = workerProgram(data, reaches, key, { ...upToDate(), converter: FAKE, fake: { FAKE_PART_MS: '200' }, ...wants });
  cleanup.push(async () => {
    await w.killAll();
    await removeAll(data);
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

test('the lines of these tests are as fast as they say, also when this program is held up in the middle of a test', async () => {
  times({ ms: 1500 });
  const pc = computer();
  for (const mbps of [8, 100]) {
    const { url } = await lineOf(mbps);
    const request = http.get(url + LINE, { agent: false, headers: { 'x-worker-ticket': giveTicket(pc.id, 'network') } });
    request.on('error', () => {});
    const [answer] = (await once(request, 'response')) as [http.IncomingMessage];
    setTimeout(() => {
      for (const till = performance.now() + 300; performance.now() < till;);
    }, 300);
    const figure = await arrives(answer);
    request.destroy();
    assert.ok(near(figure, mbps), `${mbps} Mbit/s: ${figure}`);
    await until('the end of its request', () => requests.at(-1)!.ms !== null);
  }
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
    // (Of the line as it is now, not as it was at first. A test as short as this one is far out where the computer stands still for part of a second; how near the
    // figure of a longer one comes is held at the top.)
    assert.ok(helperLineMbps(id)! > 3 * 8, `${helperLineMbps(id)}`);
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
  await until('the upload to be there', () => requests.at(-1)!.method === 'PUT');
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

/** How a server answers: with this number, not at all, by breaking the request off, or as behind a proxy that takes no more than 64 MB from a request. */
type Answers = number | 'nothing' | 'breaks' | 'up to 64 MB';
const NONE = { type: 'line.tested', down: null, up: null };
/**
 * The worker program with a server that answers a network test like this, else as it should: what it sends then comes at 80 Mbit/s. `gives`: whether it
 * answers when it is asked for a ticket, after so many requests of this test.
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
      if (status === 'up to 64 MB') {
        let bytes = 0;
        req.on('data', (d) => {
          bytes += d.length;
          if (bytes > 64_000_000 && !res.headersSent) res.writeHead(413).end('{}');
        }).on('end', () => void (res.headersSent || res.end('{"mbps":900}')));
        return;
      }
      res.writeHead(status, { 'content-type': 'application/json' });
      if (status !== 200) return void res.end('{}');
      if (method === 'PUT') return void setTimeout(() => res.end('{"mbps":50}'), 300);
      // (By the time that has passed: on Windows a timer comes only about every 16 ms.)
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        res.write(Buffer.alloc(Math.round((now - last) * 10_000)));
        last = now;
      }, 10);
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

test('a proxy before the server takes no more than 64 MB from a request, and the line is so fast that more would go through in the time of a test: the way back has its figure all the same', async () => {
  const { asked, tests, why } = await atServer({ PUT: 'up to 64 MB' }, { lineTest: { ms: 3000 } });
  const { down, up } = await tests();
  assert.deepEqual([typeof down, up, asked.length, await why()], ['number', 900, 2, []]);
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

test('a computer whose line is tested when its hardware test is over measures how fast it is right after that, not at the next look', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const { w, link, asked } = await atServer({}, {
    report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], lineTest: { ms: 2000 },
    speeds: { watch: { lookMs: 60_000 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  say(link, { type: 'line.test' });
  await w.until('the test', () => asked.length === 1);
  await w.until('its figure', () => /The speed of .* is [\d.]+ times its playing speed/.test(w.said()), 20_000);
  assert.ok(link.heard.some((m) => m.type === 'line.tested'));
});

test('a speed test that couldn\'t be prepared since the disk was full keeps its pause, however often the server asks about the line meanwhile', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  // (The list for its picture is written to this name: nothing can be here.)
  const list = path.join(data, 'cache', 'hwdetect', 'speed-fullhd-1.txt');
  fs.mkdirSync(list, { recursive: true });
  const { w, tests } = await atServer({ GET: 503 }, {
    data, report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [],
    speeds: { watch: { lookMs: 60_000 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  const tries = () => w.said().match(/The speed of .* can't be measured now/g)?.length ?? 0;
  assert.deepEqual(await tests(), NONE);
  await w.until('the first try, right after the test of the line', () => tries() === 1);
  for (let n = 0; n < 3; n++) {
    assert.deepEqual(await tests(), NONE);
    await sleep(500);
  }
  assert.equal(tries(), 1);
});

test('a computer that is paused tests neither how fast it is nor its line, also not for the first time, and a pause ends what is running, without a figure. When it goes on they come', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const { w, link, asked, tests, why } = await atServer({}, {
    report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], env: { VIBE_LOG_LEVEL: 'debug' }, lineTest: { ms: 2000 },
    // (A picture that keeps it busy for the whole 2 s.)
    speeds: { watch: { lookMs: 1000 }, timing: { film: 1000, leastMs: 2000, mostMs: 2000 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  const pause = async (on: boolean) => {
    say(link, { type: 'pause', on });
    await w.until('its answer', () => link.heard.findLast((m) => m.type === 'guest')?.guest?.paused === on);
  };
  const folder = path.join(w.data, 'cache', 'hwdetect');
  const begun = (what: string) => fs.existsSync(folder) && fs.readdirSync(folder).some((f) => f.startsWith(what));
  const hasFigure = () => /The speed of .* is [\d.]+ times its playing speed/.test(w.said());
  await pause(true);
  for (let n = 0; n < 2; n++) assert.deepEqual([await tests(), asked], [NONE, []]);
  await sleep(1500);
  assert.equal(begun('speed-'), false, 'no speed test, nor its picture');
  await pause(false);
  await w.until('the picture of the speed test', () => begun('speed-fullhd-1.mp4'), 20_000);
  await sleep(300);
  assert.equal(hasFigure(), false);
  await pause(true);
  await sleep(3000);
  assert.equal(hasFigure(), false, 'the test is over without one');
  await pause(false);
  await w.until('its figure', hasFigure, 20_000);

  const answer = tests();
  await w.until('the test of the line', () => asked.length === 1);
  const from = performance.now();
  await pause(true);
  assert.deepEqual(await answer, NONE);
  assert.ok(performance.now() - from < 1000, `after ${performance.now() - from} ms`);
  await pause(false);
  assert.ok(near((await tests()).down, 80, 0.4));
  assert.deepEqual(await why(1), ['No figure for the line to the server: this computer is paused']);
});

test('the server wants a device measured again: that comes when the test of the line is over, also where the last one had failed since the disk was full', { skip: !hasEncoder('libx264') && 'no libx264' }, async () => {
  const report = tested('1');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  // (What the picture is written to: nothing can be here.)
  const picture = path.join(data, 'cache', 'hwdetect', 'speed-fullhd-1.tmp.mp4');
  fs.mkdirSync(picture, { recursive: true });
  const { w, link, asked } = await atServer({}, {
    data, report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], lineTest: { ms: 2000 },
    speeds: { watch: { lookMs: 50 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] },
  });
  /** What the reports that have come say of its processor. (Each is answered, or the next one would wait.) */
  const speeds = () => w.reports.splice(0).map((answered) => (answered(), answered.report.methods[0].speed));
  let speed: ReturnType<typeof speeds>[number];
  await w.until('the test that fails', () => (speed = speeds().at(-1) ?? speed) !== undefined, 20_000);
  assert.deepEqual(speed, { fullHd: null });
  fs.rmSync(picture, { recursive: true });
  /** Another test has begun. (Its picture stays.) */
  const begun = () => fs.readdirSync(path.dirname(picture)).some((f) => f.endsWith('.mp4'));
  // It has nothing to do with these.
  for (const devices of [['pci:0000:01:00.0'], [], undefined]) say(link, { type: 'speeds.test', devices });
  await sleep(300);
  assert.equal(begun(), false);
  say(link, { type: 'line.test' });
  await w.until('the test of the line', () => asked.length === 1);
  say(link, { type: 'speeds.test', devices: ['cpu'] });
  await sleep(1000);
  assert.deepEqual([asked.length, begun()], [1, false], 'the line is still being tested');
  await w.until('its figure', () => !!(speed = speeds().at(-1) ?? speed)?.fullHd, 20_000);
  assert.ok(link.heard.some((m) => m.type === 'line.tested'));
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

for (const [what, happens, isOver] of [
  ['is never to help', (pc: Computer) => setUse(pc.id, 'never'), (pc: Computer) => setUse(pc.id, 'auto')],
  ['is paused', (pc: Computer) => pc.isNow({ paused: true }), (pc: Computer) => pc.isNow({})],
  ['runs on battery', (pc: Computer) => pc.isNow({ battery: true }), (pc: Computer) => pc.isNow({})],
  ['has a program on its whole screen', (pc: Computer) => pc.isNow({ fullScreen: true }), (pc: Computer) => pc.isNow({})],
] as const) {
  test(`the line of a computer that ${what} isn't tested, be it new or too slow by its figure, but once that is over`, async () => {
    times({ afterMs: 100, lookMs: 100 });
    // (One for which nobody has chosen yet when it is to help: its line is tested.)
    const pc = computer();
    happens(pc);
    await sleep(500);
    assert.equal(pc.asked(), 0);
    isOver(pc);
    await until('the question', () => pc.asked() === 1);
    pc.answers(20);
    happens(pc);
    lineKeepsOut(pc.id, 0);
    await sleep(500);
    assert.equal(pc.asked(), 1);
    isOver(pc);
    await until('the question', () => pc.asked() === 2);
  });
}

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

/** The clock stands still here, and what this answers puts it on by so many hours. (Nothing else waits by it.) */
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return (hours: number) => t.mock.timers.setTime(Date.now() + hours * 3_600_000);
}
/** Long enough for some looks. */
const someLooks = () => sleep(300);
/** A computer with this device, and a film that starts now: this server or that one converts it. `here`: as for computer. */
function withDevice(its: Parameters<typeof report>[0][number], here?: string) {
  const pc = computer({ here });
  reg.saveReport(pc.id, report([its]));
  const entries = () => entriesOf(reg.workerReport(pc.id)!, pc.id);
  return { ...pc, entries, filmStarts: () => void inRuleOrder([...entriesOf(getDetectReport(false)!), ...entries()], { opts: FULL_HD, room: 'yes' }) };
}

const withCard = (fullHd: number, here?: string) => withDevice(card({ fullHd }), here);

test('films have lowered the line to 40 Mbit/s, with one film there each evening: it is tested again after 24 h, without a new line, and not while a film is converted there', async (t) => {
  assert.equal(againTiming.lineMs, 86_400_000);
  times({ afterMs: 60_000, lookMs: 50 });
  const later = clock(t);
  thisServer(t, [processor({ fullHd: 4 })]);
  const pc = withCard(10);
  pc.wasTested(100, 0, 40);
  // (That leaves 1.1 for another one, and without the line it would be 5.)
  takesPlace(t, pc.entries()[0]);
  const run = filmAt(pc.id);
  later(23.9);
  pc.filmStarts();
  run.kill('SIGSTOP');
  await someLooks();
  assert.equal(pc.asked(), 0, 'not within a day');
  run.kill('SIGCONT');
  later(0.1);
  pc.filmStarts();
  await someLooks();
  assert.equal(pc.asked(), 0, 'a film is converted there');
  run.kill('SIGKILL');
  await someLooks();
  assert.deepEqual([pc.asked(), helperLineMbps(pc.id)], [1, 40], 'the last figure counts until then');
  pc.filmStarts();
  await someLooks();
  assert.equal(pc.asked(), 1);
  pc.answers(94);
  assert.equal(helperLineMbps(pc.id), 94);
});

test('by its test a line is too slow: tested again once a day, and not in the moment in which a film starts. No figure is no test, and one of the two ways is one', async (t) => {
  times({ afterMs: 60_000, lookMs: 50 });
  const later = clock(t);
  thisServer(t, [processor({ fullHd: 4 })]);
  const pc = withCard(10);
  pc.wasTested(20);
  /** Whether it is asked when a film starts. That another one starts meanwhile doesn't put it off. */
  const isAsked = async () => {
    const before = pc.asked();
    pc.filmStarts();
    assert.equal(pc.asked(), before, 'at once');
    for (let i = 0; i < 10; i++) {
      await sleep(30);
      pc.filmStarts();
    }
    return pc.asked() > before;
  };
  assert.equal(await isAsked(), false);
  later(24);
  assert.equal(await isAsked(), true);
  pc.answers(null);
  await someLooks();
  assert.equal(pc.asked(), 2, 'by itself');
  pc.answers(20, null);
  assert.equal(await isAsked(), false);
  later(23.9);
  assert.equal(await isAsked(), false);
  later(0.1);
  assert.equal(await isAsked(), true);
  pc.answers(94);
  later(48);
  assert.equal(await isAsked(), false, 'with 94 Mbit/s nothing keeps films from it');
});

test('the device is too slow by its figure, and so is the line: neither alone would change anything, so the line is tested, once a day. When that is good the device stands alone', async (t) => {
  times({ afterMs: 60_000, lookMs: 50 });
  const later = clock(t);
  thisServer(t, [processor({ fullHd: 4 })]);
  const pc = withCard(0.9);
  // (A film needs 18 there and back.)
  pc.wasTested(16);
  /** How often each of the two was asked for, so many hours later. */
  const after = async (hours: number) => {
    later(hours);
    pc.filmStarts();
    await someLooks();
    return [pc.asked(), pc.toMeasure()];
  };
  // (The device was tested more than a week ago by then.)
  assert.deepEqual([await after(23.9), await after(240)], [[0, 0], [1, 0]]);
  pc.answers(16);
  assert.deepEqual([await after(23.9), await after(0.1)], [[1, 0], [2, 0]]);
  pc.answers(94);
  assert.deepEqual([await after(0), await after(48)], [[2, 1], [2, 1]]);
});

test('a line isn\'t tested again where that would change nothing: the device wouldn\'t do it well enough by any figure, or does it comfortably as it is, or this server\'s own line is as slow', async (t) => {
  times({ afterMs: 60_000, lookMs: 50 });
  const later = clock(t);
  thisServer(t, [processor({ fullHd: 4 })]);
  // (Without a figure a processor with one thread counts 0.5. Films have shown that the last one is faster than that, so there it is the line.)
  const one = processor({ threads: 1, fullHd: 0.4 });
  const [slow, good, shown] = [withDevice(one), withCard(10), withDevice(one)];
  const [its] = shown.entries();
  filmShows(its, filmWork(FULL_HD, its), 2, '/films/a film.mkv');
  slow.wasTested(16);
  good.wasTested(30);
  shown.wasTested(16);
  later(240);
  for (const pc of [slow, good, shown]) pc.filmStarts();
  await someLooks();
  assert.deepEqual([slow, good, shown].map((pc) => pc.asked()), [0, 0, 1]);
  shown.answers(16);
  const { speed } = networkCards;
  cleanup.push(() => void (networkCards.speed = speed));
  networkCards.speed = async () => 20;
  const pc = withCard(10, '192.168.1.24');
  pc.wasTested(20);
  await someLooks();
  assert.equal(serverLineMbps(pc.id), 20);
  later(48);
  pc.filmStarts();
  await someLooks();
  assert.equal(pc.asked(), 0);
});

test('an older worker doesn\'t know the question: it is asked once a day all the same', async (t) => {
  times({ afterMs: 50, lookMs: 50, answerMs: 100 });
  const later = clock(t);
  thisServer(t, [processor({ fullHd: 4 })]);
  const old = withCard(10);
  old.wasTested(20, 25 * 3_600_000);
  await someLooks();
  assert.equal(old.asked(), 1, 'its line is new');
  for (const [hours, asked] of [[0, 1], [23.9, 1], [0.1, 2], [0, 2]]) {
    later(hours);
    old.filmStarts();
    await someLooks();
    assert.equal(old.asked(), asked);
  }
});

for (const [what, goes, why] of [
  ['says goodbye', (pc: Computer) => pc.says({ type: 'goodbye', why: 'shutdown' }), 'goodbye'],
  ['loses its line', (pc: Computer) => pc.leaves(), 'line'],
] as const) {
  test(`the disk is full when a computer ${what}: only the log says so. Its film hears of it, its ticket is good no more, and the next computer has its test; and so it is when it comes back`, async () => {
    times({ afterMs: 50, lookMs: 100 });
    const pc = computer();
    const run = filmAt(pc.id);
    run.kill('SIGSTOP');
    await until('the question', () => pc.asked() === 1);
    const ticket = giveTicket(pc.id, 'network');
    const { thereIsRoom, said } = fullDisk(pc);
    goes(pc);
    assert.deepEqual([reg.workerOnline(pc.id), run.away, run.exited, takeTicket(ticket, 'network', '127.0.0.1')], [false, why, false, null]);
    if (why === 'goodbye') pc.leaves();
    assert.equal(said(), 2, 'when it was here last, and since when it is gone');
    const welcomes = pc.welcomes();
    pc.comes([run.jobId]);
    assert.deepEqual([reg.workerOnline(pc.id), run.away, run.exited, pc.welcomes() - welcomes, said()], [true, null, false, 1, 3]);
    pc.leaves();
    thereIsRoom();
    const next = computer();
    await until('the question to the next one', () => next.asked() === 1);
    next.answers(94);
  });
}

test('the disk is full when a line has been tested: the figure counts all the same, and only the log says that it isn\'t stored', async () => {
  times({ afterMs: 50, lookMs: 100 });
  const pc = computer();
  await until('the question', () => pc.asked() === 1);
  const { said } = fullDisk(pc);
  pc.answers(94);
  assert.deepEqual([helperLineMbps(pc.id), reg.storedLine(pc.id), said()], [94, undefined, 1]);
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
