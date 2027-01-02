// Remote worker sockets: a connection that never says hello with a valid key is dropped after the hello deadline,
// whatever else it sends; a paired worker that answers pings stays. On the other side, the worker program (worker-program.ts) gives up a
// server that goes silent, pauses its converter when the server says so, stands between the two with its relay, has its converters give way
// to the other programs of its computer, and says how that one is and how fast. Near the end it is started by startWorker instead of the command. What
// becomes of them while the connection is gone: worker-reconnect.test.ts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { HwDetectReport, HwDevice } from '@mediamax/shared';

const { buildApp } = await import('../src/app.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { createWorker, deleteWorker, onWorkerChange, startRemoteJob, workerGuest, workerOnline } = await import('../src/services/workers/registry.ts');
const { takeTicket } = await import('../src/services/workers/tickets.ts');
const { ffmpegAvailable } = await import('../src/services/transcoder.ts');
const { lacking, removeAll, sleep, until } = await import('./film-fake.ts');
const { WebSocket, WebSocketServer } = await import('ws');
const { raiseToNormal } = await import('../src/worker/main.ts');
const { Guest } = await import('../src/worker/guest.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { db } = await import('../src/db.ts');
const { freeMemoryOf } = await import('../src/util/freeMemory.ts');
const { belowNormal } = await import('../src/util/lowPriority.ts');
const {
  BACKOFF, CARDS, FAILS, SILENCE, WORKS, about, command, convert, converter, converting, detection, endAll, ended, ends, goesOn, hello, letIn, named, partsAt, partsOf, pings, program, say,
  signal, standsStill, tested, unplug, upToDate, usual, welcome, within,
} = await import('./worker-program.ts');
type Link = import('./worker-program.ts').Link;
type Program = import('./worker-program.ts').Program;

workerSocketTiming.pingMs = 50;
workerSocketTiming.quietMs = 400;
workerSocketTiming.identifyMs = 400;
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/workers/connect`;
const sockets: InstanceType<typeof WebSocket>[] = [];
after(async () => {
  for (const s of sockets) s.terminate();
  await app.close();
});

async function open() {
  const ws = new WebSocket(url);
  sockets.push(ws);
  await once(ws, 'open');
  const closed = once(ws, 'close').then(() => Date.now());
  return { ws, closed };
}

test('a socket that keeps sending but never says hello is dropped after the hello deadline', async () => {
  const { ws, closed } = await open();
  const opened = Date.now();
  const chatter = setInterval(() => ws.readyState === 1 && ws.send('{}'), 30);
  try {
    const at = await within(closed, 3000);
    assert.ok(at, 'still open 3 s later');
    // The server's clock starts when the socket connects, a moment before 'open' reaches the test (a few ms under load).
    assert.ok(at - opened >= 300, `closed after ${at - opened} ms`);
  } finally {
    clearInterval(chatter);
  }
});

test('a paired worker whose hello has an odd host is let in all the same', async () => {
  for (const host of [{ toString: 1 }, ['h'], 7, null]) {
    const { ws } = await open();
    const welcome = new Promise((done) => ws.on('message', (m: Buffer) => JSON.parse(String(m)).type === 'welcome' && done('welcome')));
    ws.send(JSON.stringify({ type: 'hello', key: createWorker('Odd host').key, version: 't', host, platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }));
    assert.equal(await within(welcome, 1500), 'welcome', JSON.stringify(host));
    ws.close();
  }
});

test('a paired worker that answers pings stays connected past the deadline', async () => {
  const { key } = createWorker('Socket test');
  const { ws, closed } = await open();
  const got: string[] = [];
  let takes: unknown;
  ws.on('message', (m: Buffer) => {
    const msg = JSON.parse(String(m));
    got.push(msg.type);
    if (msg.type === 'welcome') takes = msg.partReports;
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
  });
  ws.send(JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }));
  assert.equal(await within(closed, 1500), null, 'dropped');
  assert.ok(got.includes('welcome'));
  assert.equal(takes, true, 'it takes reports from the middle of a hardware test');
  ws.close();
});

test('a removed worker: its line is cut, not asked to close, and no other line of it gets in', async (t) => {
  // No line is to end because it was silent.
  timing(t, { quietMs: 10_000, identifyMs: 10_000 });
  const { worker, key } = createWorker('Removed');
  const hello = JSON.stringify({ type: 'hello', key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' });
  const line = async (address = url) => {
    const ws = new WebSocket(address);
    sockets.push(ws);
    const heard: string[] = [];
    ws.on('message', (m: Buffer) => void heard.push(JSON.parse(String(m)).type));
    await once(ws, 'open');
    return { ws, heard, code: once(ws, 'close').then(([code]) => code as number) };
  };
  const welcomed = async () => {
    const l = await line();
    l.ws.send(hello);
    await until('the welcome', () => l.heard.includes('welcome'));
    return l;
  };
  const replaced = await welcomed();
  const present = await welcomed();
  assert.equal(await replaced.code, 4003, 'one that is replaced is asked to close, and told why');
  // This one has shown its key, and hasn't said hello yet.
  const waiting = await line(`${url}?key=${key}`);

  assert.equal(deleteWorker(worker.id), true);
  assert.equal(await present.code, 1006, 'cut');
  waiting.ws.send(hello);
  assert.equal(await waiting.code, 4001);
  assert.equal(workerOnline(worker.id), false);
});

/** Until the end of the test: how often workers are asked, and when they are given up. */
function timing(t: { after(f: () => void): void }, o: Partial<typeof workerSocketTiming>) {
  const usual = { ...workerSocketTiming };
  t.after(() => void Object.assign(workerSocketTiming, usual));
  Object.assign(workerSocketTiming, o);
}
/** A line of a worker that has been let in. `runs`: it can keep its runs. It answers when it is asked, or never says another word. */
async function welcomed(o: { key?: string; runs?: string[]; answers: boolean; guest?: object }) {
  const { ws, closed } = await open();
  const heard: { type: string; runs?: unknown }[] = [];
  ws.on('message', (m: Buffer) => {
    heard.push(JSON.parse(String(m)));
    if (o.answers && heard.at(-1)!.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
  });
  const at = Date.now();
  ws.send(JSON.stringify({ type: 'hello', key: o.key ?? createWorker('Line').key, version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', ...(o.runs && { runs: o.runs }), ...(o.guest && { guest: o.guest }) }));
  await until('the welcome', () => heard.length > 0);
  assert.equal(heard[0].type, 'welcome');
  return { ws, closed, heard, at, asked: () => heard.filter((m) => m.type === 'ping').length };
}

test('a worker that can keep its runs is asked more often and given up sooner', async (t) => {
  timing(t, { pingMs: 20_000, quietMs: 60_000, keeps: { pingMs: 50, quietMs: 200 } });
  const [there, older] = [await welcomed({ runs: [], answers: true }), await welcomed({ answers: false })];
  const silent = await welcomed({ runs: [], answers: false });
  const at = await within(silent.closed, 3000);
  assert.ok(at, 'still open 3 s later');
  assert.ok(at - silent.at >= 190, `closed after ${at - silent.at} ms`);
  assert.ok(silent.asked() > 0);
  assert.equal(await within(Promise.race([there.closed, older.closed]), 1000), null, 'one that answers, and an older one, stay');
  assert.ok(there.asked() >= 5, `asked ${there.asked()} times`);
  assert.equal(older.asked(), 0);
});

test('one that hears of a worker fails at it: the others hear all the same, and the worker is gone once its line has closed', async (t) => {
  const { worker, key } = createWorker('Heard of');
  const heard: boolean[] = [];
  t.after(onWorkerChange(() => {
    throw new Error('it can\'t deal with that');
  }));
  t.after(onWorkerChange(() => void heard.push(workerOnline(worker.id))));
  const { ws, closed } = await welcomed({ key, answers: true });
  assert.equal(heard.at(-1), true);
  ws.close();
  await closed;
  await until('the word that it is gone', () => heard.at(-1) === false);
  assert.equal(workerOnline(worker.id), false);
  const lines = recentLogLines(5000).filter((l) => /\[WARN\] workers: .*: it can't deal with that$/.test(l));
  assert.ok(lines.length >= 2, `${lines.length} lines in the log`);
});

test('a server that stood still doesn\'t give up a worker that is there', async (t) => {
  timing(t, { keeps: { pingMs: 50, quietMs: 200 } });
  const lines = [await welcomed({ runs: [], answers: true }), await welcomed({ answers: true })];
  for (let i = 0; i < 3; i++) {
    // Longer than either of them may be silent.
    for (const end = Date.now() + 500; Date.now() < end; );
    assert.equal(await within(Promise.race(lines.map((l) => l.closed)), 300), null);
  }
});

test('a new line of a worker takes the place of its old one: its run goes on, and what comes late on the old one shows that it is alive, but a goodbye no longer counts, nor what the run waited for', async () => {
  const { worker, key } = createWorker('Two lines');
  const old = await welcomed({ key, runs: [], answers: true });
  const film = { complete: () => false, has: () => false, tooLate: () => null, nameFor: (file: string) => file, arrived: () => {} };
  const run = startRemoteJob(worker.id, 'film-lines', ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t', film });
  await until('the run to be there', () => old.heard.some((m) => m.type === 'job.start'));
  // It doesn't hear any more that its old line is being closed.
  old.ws.pause();
  const present = await welcomed({ key, runs: [run.jobId], answers: true });
  assert.deepEqual(present.heard[0].runs, [{ jobId: run.jobId, do: 'keep' }]);
  const { heardAt } = run;
  old.ws.send(JSON.stringify({ type: 'goodbye' }));
  old.ws.send(JSON.stringify({ type: 'job.alive', jobId: run.jobId, waitsFor: 'network' }));
  await until('what comes on the old line', () => run.heardAt > heardAt);
  assert.deepEqual([run.exited, run.away, run.waitsFor, workerOnline(worker.id)], [false, null, null, true]);
  present.ws.send(JSON.stringify({ type: 'job.alive', jobId: run.jobId, waitsFor: 'converter' }));
  await until('the word on the present one', () => run.waitsFor === 'converter');
  present.ws.send(JSON.stringify({ type: 'goodbye' }));
  await until('the goodbye to arrive', () => !workerOnline(worker.id));
  assert.equal(run.away, 'goodbye');
  run.kill('SIGKILL');
});

test('after a goodbye nothing more is said on the line, and one that is left open is cut, whatever still comes on it', async (t) => {
  timing(t, { keeps: { pingMs: 50, quietMs: 200 } });
  const { worker, key } = createWorker('Hangs while it closes');
  const line = await welcomed({ key, runs: [], answers: true });
  await until('a ping', () => line.asked() > 0);
  // It goes on as if it were there.
  const chatter = setInterval(() => line.ws.readyState === 1 && line.ws.send(JSON.stringify({ type: 'pong' })), 20);
  t.after(() => clearInterval(chatter));
  const at = Date.now();
  line.ws.send(JSON.stringify({ type: 'goodbye' }));
  await until('the goodbye to arrive', () => !workerOnline(worker.id));
  // What was said before that is here when this is answered.
  line.ws.ping();
  await once(line.ws, 'pong');
  const { length } = line.heard;
  const cut = await within(line.closed, 3000);
  assert.deepEqual(line.heard.slice(length), []);
  assert.ok(cut, 'still open 3 s later');
  assert.ok(cut - at >= 190, `closed after ${cut - at} ms`);
});

test('a worker that asks for a ticket gets one on its line, another one each time; for what this server doesn\'t know it hears nothing', async () => {
  const { worker, key } = createWorker('Asks for tickets');
  const line = await welcomed({ key, runs: [], answers: true });
  for (const purpose of ['network', 'something else', undefined, 'network']) line.ws.send(JSON.stringify({ type: 'ticket', for: purpose }));
  const answers = () => line.heard.filter((m) => m.type === 'ticket') as { type: string; for?: string; ticket?: string }[];
  await until('two tickets', () => answers().length === 2);
  // What was asked before that is answered when this is.
  line.ws.ping();
  await once(line.ws, 'pong');
  assert.deepEqual(answers().map((m) => m.for), ['network', 'network']);
  const [first, second] = answers().map((m) => m.ticket);
  assert.notEqual(first, second);
  assert.deepEqual([first, second].map((ticket) => takeTicket(ticket, 'network', '127.0.0.1')), [worker.id, worker.id]);
});

test('the disk is full when somebody pauses a computer there: that counts all the same, only the log says that it isn\'t stored, and what the worker says after that is heard', async (t) => {
  const { worker, key } = createWorker('Paused on a full disk');
  const line = await welcomed({ key, runs: [], answers: true, guest: { paused: false } });
  db.exec("CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = 'transcodeWorkers' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  t.after(() => db.exec('DROP TRIGGER IF EXISTS disk_full'));
  let heard = 0;
  t.after(onWorkerChange(() => void heard++));
  line.ws.send(JSON.stringify({ type: 'guest', guest: { paused: true } }));
  line.ws.send(JSON.stringify({ type: 'ticket', for: 'network' }));
  await until('the answer to the next word', () => line.heard.some((m) => m.type === 'ticket'));
  assert.deepEqual([workerGuest(worker.id)!.paused, heard], [true, 1]);
  assert.equal(recentLogLines(1000).filter((l) => /\[WARN\] workers: .*Paused on a full disk: database or disk is full$/.test(l)).length, 1);
});

/* ---------------------------- a silent server ---------------------------- */

const noFfmpeg = !ffmpegAvailable() && 'ffmpeg not installed';

test('a server that goes silent: the worker ends its converter and connects again, once, however late the old connection closes', { skip: noFfmpeg }, async () => {
  const w = await program({ onHello: (link, n) => n > 0 && pings(link) });
  await w.until('the hello', () => w.links[0].ws !== null);
  const silent = pings(w.links[0]);
  convert(w, w.links[0], 0);
  await w.until('the converter', () => w.links[0].converter !== null);
  // Long enough with nothing but pings.
  await sleep(2 * SILENCE);
  assert.deepEqual([w.links.length, w.links[0].converter!.destroyed], [1, false], 'a server that pings is there');

  silent();
  unplug(w.links[0]);
  const t = Date.now();
  await w.until('the converter to be ended', () => w.links[0].converter!.destroyed);
  const over = Date.now() - t;
  assert.ok(over > SILENCE - 250 && over < SILENCE + 700, `after ${over} ms`);
  await w.until('the second connection', () => w.links.length === 2);
  const again = Date.now() - t - over;
  assert.ok(again > BACKOFF - 100 && again < BACKOFF + 700, `${again} ms later`);

  await w.until('its hello', () => w.links[1].ws !== null);
  convert(w, w.links[1], 1);
  await w.until('the second converter', () => w.links[1].converter !== null);
  // What the old connection still has to say comes now, with a job, and then it closes.
  assert.equal(w.links[0].closed, false);
  convert(w, w.links[0], 0);
  w.links[0].converter = null;
  w.links[0].raw.resume();
  await sleep(300);
  w.links[0].raw.destroy();
  await sleep(BACKOFF + SILENCE);
  assert.deepEqual([w.links.length, w.links[1].closed, w.links[1].converter!.destroyed, w.links[0].converter], [2, false, false, null]);
});

test('a server address that redirects to another host doesn\'t get the worker\'s key', async () => {
  const seen: http.IncomingHttpHeaders[] = [];
  const other = http.createServer((req, res) => {
    seen.push(req.headers);
    res.end('{}');
  });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  try {
    const w = await program({ report: { methods: [] }, reportTo: `http://127.0.0.1:${(other.address() as AddressInfo).port}/`, onHello: welcome });
    await w.until('the report to be over', () => detection(w.links[0]).length > 0);
    assert.deepEqual(seen, []);
    assert.match(w.said(), /Could not send the hardware report: The address redirects elsewhere/);
  } finally {
    other.close();
  }
});

const noOther = process.platform === 'darwin' && 'macOS has only 127.0.0.1';

test('the report comes from the line\'s address, with the key', { skip: noOther }, async () => {
  const w = await program({ ...upToDate(), from: '127.0.0.2', onHello: welcome });
  await w.until('the report', () => w.reports.length === 1);
  const [{ from, headers }] = w.reports;
  assert.deepEqual([w.links[0].raw.remoteAddress, from, headers['x-worker-key']], ['127.0.0.2', '127.0.0.2', 'vw_a-key-for-this-test']);
});

test('a report that can\'t go out from the line\'s address any more goes out without it', async () => {
  // (Set aside for examples: no computer has it.)
  const w = await program({ ...upToDate(), from: '127.0.0.1', hadAddress: '192.0.2.1', onHello: welcome });
  await w.until('the report', () => w.reports.length === 1);
  assert.doesNotMatch(w.said(), /Could not send/);
});

for (const status of [301, 302, 303, 307, 308]) {
  test(`a report that is answered with ${status} goes nowhere else, not on the same server either, and the log says so`, async () => {
    const w = await program({ ...upToDate(), reportTo: '/api/v1/elsewhere/workers/report', reportStatus: status, onHello: welcome });
    await w.until('the report to be over', () => detection(w.links[0]).length > 0);
    assert.ok(w.said().includes(`Could not send the hardware report: The address redirects elsewhere, to ${new URL(w.base).host}. The key was not sent there.`), w.said());
    assert.equal(w.reports.length, 0);
  });
}

test('a connection that never gets through its handshake is given up as well', async () => {
  const w = await program({ handshake: (n) => n > 0, timing: { idleOpenMs: 3000 } });
  await w.until('the second connection', () => w.links.length === 2);
  const after0 = w.links[1].at - w.links[0].at;
  assert.ok(after0 > SILENCE && after0 < SILENCE + BACKOFF + 1200, `after ${after0} ms`);
  assert.match(w.said(), /\(no answer\); reconnecting now/);
});

test('a computer that was asleep connects again as soon as it wakes up', async () => {
  const w = await program({});
  await w.until('the hello', () => w.links[0].ws !== null);
  await sleep(200);
  unplug(w.links[0]);
  const t = Date.now();
  w.sleep(3_600_000);
  await w.until('the second connection', () => w.links.length === 2);
  assert.ok(Date.now() - t < BACKOFF + SILENCE / 2, `${Date.now() - t} ms`);
  assert.match(w.said(), /nothing heard from it for 360\d s/);
});

test('a clock that is set back gives a silent server no more time', async () => {
  const w = await program({});
  await w.until('the hello', () => w.links[0].ws !== null);
  await sleep(200);
  w.sleep(-3_600_000);
  unplug(w.links[0]);
  await w.until('the second connection', () => w.links.length === 2, SILENCE + BACKOFF + 1200);
});

test('a worker that is stopped ends, also while it waits to connect again and with a connection that never closes', async () => {
  const w = await program({});
  await w.until('the hello', () => w.links[0].ws !== null);
  unplug(w.links[0]);
  await w.until('the connection to be given up', () => /nothing heard/.test(w.said()));
  w.stop();
  assert.ok(await within(w.ended, 4000), 'it still runs');
  assert.equal(w.links.length, 1);
  const w2 = await program({});
  await w2.until('the hello', () => w2.links[0].ws !== null);
  const t = Date.now();
  w2.stop();
  assert.ok((await within(w2.ended, 4000))! - t < 1500, 'at once when the server answers');
});

test('a hardware report that the server never answers: the worker runs the tests again when it is asked to, and can be stopped', async () => {
  // (Without a converter the tests are over at once. The second report waits until the first one is given up.)
  const w = await program({ ffmpeg: path.join(os.tmpdir(), 'no-such-converter'), cards: [], timing: { reportMs: 3000 }, onHello: welcome });
  await w.until('the report', () => w.reports.length === 1, 60_000);
  say(w.links[0], { type: 'detect' });
  await w.until('the second report', () => w.reports.length === 2, 60_000);
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  assert.equal(w.links[1].heard[0].detecting, false, 'the tests are over');
  await w.until('the report once more', () => w.reports.length === 3);
  const t = Date.now();
  w.stop();
  const at = await within(w.ended, 5000);
  assert.ok(at && at - t < 3000, at ? `after ${at - t} ms` : 'it still runs');
});

// (Windows ends a program at once, without asking it, and doesn't start a script like one.)
if (process.platform !== 'win32') {
  test('a worker that is stopped while a hardware test hangs ends at once and takes the converter with it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-hangs-'));
    const [ffmpeg, number] = ['ffmpeg', 'number'].map((name) => path.join(dir, name));
    fs.writeFileSync(ffmpeg, `#!/bin/sh
case "$*" in
  *-version) echo 'ffmpeg version 8.0-test Copyright';;
  *-encoders) echo ' V....D libx264  H.264';;
  *testsrc2*) echo $$ > '${number}.new'; mv '${number}.new' '${number}'; exec sleep 60;;
esac
`, { mode: 0o755 });
    const converter = () => Number(fs.readFileSync(number, 'utf8'));
    const there = () => {
      try {
        return process.kill(converter(), 0);
      } catch {
        return false;
      }
    };
    after(async () => {
      // (Nothing else would end it when the test fails.)
      if (there()) process.kill(converter(), 'SIGKILL');
      await removeAll(dir);
    });
    const w = await program({ ffmpeg, onHello: welcome });
    await w.until('the hardware test', () => fs.existsSync(number), 30_000);
    assert.ok(there());
    w.stop();
    assert.ok(await within(w.ended, 4000), 'it still runs');
    await until('the converter to be gone', () => !there());
  });
}

test('the server hears that hardware detection is over when it has the report, or when that has been given up', { skip: noFfmpeg }, async () => {
  const w = await program({ cards: [], timing: { silenceMs: 30_000, reportMs: 1500 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the report', () => w.reports.length === 1, 60_000);
  assert.deepEqual(detection(link), [true], 'the server doesn\'t have it yet');
  // The server takes a report for the end of a detection. By then the admin has asked for another one.
  say(link, { type: 'detect' });
  await w.until('the next tests', () => detection(link).length === 2);
  w.reports[0]();
  await w.until('a word about them', () => detection(link).length === 3);
  assert.deepEqual([detection(link), w.reports.length], [[true, true, true], 1], 'they are still running');
  await w.until('their report', () => w.reports.length === 2, 60_000);
  const t = Date.now();
  await w.until('it to be given up', () => detection(link).length === 4);
  assert.ok(Date.now() - t > 1000, `after ${Date.now() - t} ms`);
  assert.equal(detection(link)[3], false);
  assert.match(w.said(), /Could not send the hardware report/);
});

test('a worker sends its results one after the other, the newest last', { skip: noFfmpeg || (process.platform === 'darwin' && 'macOS has no cards to choose from') || lacking('h264_nvenc') }, async () => {
  // (So much time for a report that the tests are over first, also on a slow computer.)
  const w = await program({ cards: CARDS, timing: { silenceMs: 60_000, reportMs: 120_000 }, onHello: (link) => {
    pings(link);
    say(link, { type: 'welcome', name: 'Shed', partReports: true });
  } });
  const [link] = w.links;
  await w.until('the first result', () => w.reports.length === 1, 60_000);
  const works = (n: number) => w.reports[n].report.methods.filter((m) => m.works).map((m) => m.hwAccel);
  assert.deepEqual([w.reports[0].report.incomplete, works(0)], [true, ['none']], 'the processor\'s');
  await w.until('the end of the tests', () => /Hardware detection: /.test(w.said()), 60_000);
  await sleep(300);
  assert.equal(w.reports.length, 1, 'the others wait while it is on its way');
  w.reports[0]();
  await w.until('the last one', () => w.reports.length === 2);
  const { report } = w.reports[1];
  assert.deepEqual([report.incomplete, report.methods.filter((m) => m.hwAccel === 'nvenc').map((m) => [m.available, m.incomplete])], [undefined, [[true, undefined], [true, undefined]]]);
  assert.deepEqual(detection(link), [true, true], 'the server doesn\'t have it yet');
  w.reports[1]();
  await w.until('the word that it is over', () => detection(link).length === 3);
  await sleep(300);
  assert.deepEqual([detection(link)[2], w.reports.length], [false, 2], 'those in between are out of date');

  // The connection is lost while a report is on its way: on the next one the newest goes out at once.
  say(link, { type: 'detect' });
  await w.until('the next first result', () => w.reports.length === 3, 60_000);
  link.raw.destroy();
  await w.until('the newest', () => w.reports.length === 4, 20_000);
  assert.equal(w.links.length, 2);
});

test('a server that takes no reports from the middle of a test gets only the last one, also when the worker connects', { skip: noFfmpeg }, async () => {
  // Its last test was broken off before a card's turn came: that one still has its result from the test before.
  const passed = { works: true, error: null, fps: 100 };
  const card = { id: 'nvenc:0', hwAccel: 'nvenc', gpuIndex: 0, deviceKey: 'pci:0000:00:00.0', available: true, works: true, encode: { h264: passed, hevc: passed, av1: passed }, toneMapping: { path: null, tried: [] }, notes: [] };
  const w = await program({ report: { incomplete: true, part: true, methods: [card] }, cards: CARDS, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('its report', () => w.reports.length === 1, 60_000);
  assert.deepEqual([w.reports[0].report.incomplete, w.reports[0].report.methods.some((m) => m.incomplete)], [undefined, false]);
  assert.deepEqual(detection(w.links[0]), [true]);
  // While it tests again, the connection is lost: nothing until the test is over.
  w.reports[0]();
  await w.until('the word that it is over', () => detection(w.links[0]).length === 2);
  say(w.links[0], { type: 'detect' });
  await w.until('the next test', () => detection(w.links[0]).length === 3);
  w.links[0].raw.destroy();
  await w.until('the next report', () => w.reports.length === 2, 60_000);
  assert.deepEqual([w.reports[1].report.incomplete, w.reports[1].report.ranAt !== w.reports[0].report.ranAt], [undefined, true]);
});

test('such a server also gets the last report of a test in which a card has hung, and that is no reason for a new test', { skip: noFfmpeg || (process.platform === 'darwin' && 'macOS has no cards to choose from') || lacking('h264_qsv', process.platform === 'win32' ? 'h264_nvenc' : 'h264_vaapi') }, async () => {
  // A card with more than one method: the others aren't tested then. (On Windows one whose maker isn't known.)
  const windows = process.platform === 'win32';
  const card: HwDevice = windows ? { kind: 'windows-gpu', path: null, name: 'Some display', driver: null, vendor: 'unknown', index: 0, pci: 'PCI\\VEN_0000&DEV_0000\\1' }
    : { kind: 'dri', path: '/dev/dri/renderD128', name: 'Intel iHD driver', driver: 'i915', vendor: 'intel', index: null, pci: '0000:00:02.0' };
  const w = await program({ cards: [card], hangs: windows ? 'h264_nvenc' : 'h264_vaapi', timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('its report', () => w.reports.length === 1, 60_000);
  const { report } = w.reports[0];
  assert.deepEqual(report.methods.filter((m) => m.available && m.hwAccel !== 'none').map((m) => m.error).slice(0, 2), ['Timed out after 20s', 'not tested']);
  w.reports[0]();
  await w.until('the word that it is over', () => detection(w.links[0]).length === 2);
  assert.deepEqual(detection(w.links[0]), [true, false]);

  w.links[0].raw.destroy();
  await w.until('the report once more', () => w.reports.length === 2, 60_000);
  assert.deepEqual([w.reports[1].report.ranAt, detection(w.links[1])], [report.ranAt, []]);
});

const noMemory = process.platform === 'darwin' && 'on macOS a worker doesn\'t say how much memory is free';
const askedForCards = (w: Program) => w.said().split('Asked for its cards').length - 1;

/** A worker that measures how fast its processor is: that is all that its last hardware test knows. The converter is the real one, its picture a tiny one. */
const measures = () => {
  const report = tested('1');
  return { report: { ...report, devices: [], methods: report.methods.slice(-1) }, cards: [], timing: { silenceMs: 60_000 }, env: { VIBE_LOG_LEVEL: 'debug' },
    speeds: { watch: { lookMs: 50 }, timing: { film: 1, leastMs: 0 }, picture: ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast'] } };
};
const processorIn = ({ report }: { report: HwDetectReport }) => report.methods.find((m) => m.hwAccel === 'none')!;

test('how fast a worker\'s processor is comes in a report of its own after the one it has, not while it converts, and is no hardware test', { skip: noFfmpeg }, async () => {
  const w = await program(measures());
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  convert(w, link, 0);
  say(link, { type: 'welcome', name: 'Shed', partReports: true });
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await sleep(500);
  const begun = fs.readdirSync(path.join(w.data, 'cache', 'hwdetect')).filter((f) => f.startsWith('speed-'));
  assert.deepEqual([w.reports.length, begun], [1, []], 'its converter is at work');
  signal(link, 0, 'SIGKILL');
  await w.until('its figure', () => w.reports.length === 2, 30_000);
  const { speed, cores, ...result } = processorIn(w.reports[1]);
  assert.ok(speed!.fullHd!.times >= 0.01 && !('hdr4k' in speed!), JSON.stringify(speed));
  assert.ok(cores === undefined || cores >= 1, `${cores}`);
  assert.deepEqual([result, w.reports[1].report.ranAt], [processorIn(w.reports[0]), w.reports[0].report.ranAt], 'everything else is as it was');
  w.reports[1]();
  await sleep(300);
  assert.deepEqual([w.reports.length, detection(link).includes(true)], [2, false]);
});

test('a worker that is stopped during a speed test, or whose terminal is closed, leaves no note of that. One that is ended hard does, but its processor is tested again at the next start, unless its computer has started since: then only when the server wants its hardware tested', { skip: noFfmpeg }, async () => {
  const notes = (w: Program) => fs.readdirSync(w.data).filter((f) => f.startsWith('speed-test-')).length;
  const noteOf = (w: Program) => path.join(w.data, 'speed-test-cpu.json');
  const { speeds, ...more } = measures();
  /** One whose test goes on for some seconds, to the end of its list. */
  const busy = async () => {
    const w = await program({ ...more, onHello: welcome, speeds: { ...speeds, timing: { film: 1000, leastMs: 20_000, mostMs: 20_000 }, picture: speeds.picture.map((a) => a.replace('64x64', '640x360')) } });
    // (The making of its picture has a note of its own, which goes before the test has one.)
    await w.until('the note of the test itself', () => {
      try {
        const { at } = JSON.parse(fs.readFileSync(noteOf(w), 'utf8')) as { at: string };
        return Date.parse(at) > fs.statSync(path.join(w.data, 'cache', 'hwdetect', 'speed-fullhd-1.mp4')).mtimeMs;
      } catch {
        return false;
      }
    }, 20_000);
    return w;
  };
  for (const name of ['SIGTERM', 'SIGHUP'] as const) {
    const w = await busy();
    w.signal(name);
    assert.ok(await within(w.ended, 5000), 'it still runs');
    assert.equal(notes(w), 0, name);
  }
  const hasFigure = (w: Program) => /The speed of .* is [\d.]+ times its playing speed/.test(w.said());
  const first = await busy();
  await first.killAll();
  assert.equal(notes(first), 1);
  const its = JSON.parse(fs.readFileSync(noteOf(first), 'utf8')) as object;
  const again = await program({ ...more, onHello: welcome, speeds, data: first.data });
  await again.until('its figure', () => hasFigure(again), 60_000);
  await again.until('the end of the test', () => notes(again) === 0);
  assert.match(again.said(), /DEBUG.* Vibe was ended hard while .* was being tested/);
  assert.doesNotMatch(again.said(), /This computer went down/);
  again.signal('SIGTERM');
  await again.ended;

  // As if it had been written before this computer was started.
  fs.writeFileSync(noteOf(first), JSON.stringify({ ...its, at: new Date(Date.now() - os.uptime() * 1000 - 60_000).toISOString() }));
  const w = await program({ ...more, onHello: welcome, speeds, data: first.data });
  await w.until('the word about it', () => /This computer went down/.test(w.said()));
  await sleep(1000);
  assert.deepEqual([hasFigure(w), notes(w)], [false, 1]);
  say(w.links[0], { type: 'detect' });
  await w.until('its figure', () => hasFigure(w), 60_000);
  await w.until('the end of the test', () => notes(w) === 0);
  assert.equal(w.said().split('This computer went down').length, 2, 'once');
});

test('a server that takes no reports from the middle of a test gets a figure with the next connection', { skip: noFfmpeg }, async () => {
  const w = await program({ ...measures(), onHello: welcome });
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('its figure', () => /The speed of .* is [\d.]+ times its playing speed/.test(w.said()), 30_000);
  await sleep(300);
  assert.deepEqual([w.reports.length, processorIn(w.reports[0]).speed], [1, undefined]);
  w.links[0].raw.destroy();
  await w.until('the report once more', () => w.reports.length === 2);
  assert.ok(processorIn(w.reports[1]).speed!.fullHd);
});

test('a worker with a stored report compares its cards once, not at each connection', async () => {
  const report = tested('1');
  const w = await program({ report, cards: report.devices, timing: { silenceMs: 60_000 } });
  await w.until('the hello', () => w.links[0].heard.length > 0);
  await sleep(300);
  assert.equal(askedForCards(w), 0, 'not before the server has let it in');
  welcome(w.links[0]);
  await w.until('the report', () => w.reports.length === 1);
  await w.until('the look', () => askedForCards(w) === 1);
  w.reports[0]();
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  welcome(w.links[1]);
  await w.until('the report once more', () => w.reports.length === 2);
  await sleep(500);
  assert.deepEqual([askedForCards(w), w.links.flatMap(detection).includes(true)], [1, false], 'and nothing was tested');
});

test('asked about one card, a worker tries that one, answers, and sends no report', async () => {
  const report = tested('1');
  const answer = { error: null, fps: null, timedOut: false };
  const [NO, FULL] = ['Cannot load the driver', '[h264_nvenc @ 0x55] OpenEncodeSessionEx failed: out of memory (10): (no details)'];
  const tries = { 'cuda=cu:0': { ...answer, ok: false, error: NO, stderr: NO }, 'cuda=cu:1': { ...answer, ok: true } };
  const w = await program({ report, cards: report.devices, tries, timing: { silenceMs: 60_000 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('the look at its cards', () => askedForCards(w) === 1);
  const [broken, works] = report.methods.map(({ hwAccel, deviceKey }) => ({ hwAccel, deviceKey }));
  const gone = { ...works, deviceKey: 'pci:0000:09:00.0' };
  const said = () => link.heard.filter((m) => m.type === 'card.tested').map(({ type: _type, ...m }) => m);
  const tried = () => [...w.said().matchAll(/^Tries .*(cuda=cu:\d).* -c:v (\w+)/gm)].map(([, on, encoder]) => [on, encoder]);
  say(link, { type: 'detect', card: works });
  await w.until('its answer', () => said().length === 1);
  assert.deepEqual([said()[0], tried()], [{ card: works, result: 'works', error: null }, [['cuda=cu:1', 'h264_nvenc']]]);
  say(link, { type: 'detect', card: broken });
  // One that its last hardware test doesn't know, and what names no card.
  say(link, { type: 'detect', card: gone });
  say(link, { type: 'detect', card: { hwAccel: 'nvenc', deviceKey: null } });
  say(link, { type: 'detect', card: { hwAccel: 'nvenc', deviceKey: '' } });
  await w.until('its answers', () => said().length === 3);
  await sleep(500);
  assert.deepEqual(said().slice(1), [{ card: broken, result: 'fails', error: NO }, { card: gone, result: 'fails', error: 'It isn\'t among the cards of the last hardware test' }]);
  assert.deepEqual(tried().slice(1), [['cuda=cu:0', 'h264_nvenc']]);
  assert.deepEqual([w.reports.length, detection(link)], [1, [false]], 'no report, and no word of a hardware test');

  // No free place on it: that says nothing about the card.
  const full = await program({ report, cards: report.devices, tries: { 'cuda=cu:1': { ...answer, ok: false, error: 'Conversion failed!', stderr: FULL } }, timing: { silenceMs: 60_000 }, onHello: welcome });
  await full.until('the report it has', () => full.reports.length === 1);
  say(full.links[0], { type: 'detect', card: works });
  await full.until('its answer', () => full.links[0].heard.some((m) => m.type === 'card.tested'));
  assert.deepEqual(full.links[0].heard.find((m) => m.type === 'card.tested'), { type: 'card.tested', card: works, result: 'busy', error: null });
});

test('its startId stays the same over connections', async () => {
  const w = await program({ timing: { silenceMs: 60_000 } });
  await w.until('the hello', () => w.links[0].heard.length > 0);
  w.links[0].raw.destroy();
  await w.until('its next hello', () => w.links[1]?.heard.length > 0);
  const [first, second] = w.links.map((l) => l.heard[0]);
  assert.match(first.startId!, /^[\w-]{16,}$/);
  assert.deepEqual([second.startId, first.cardTests, second.cardTests], [first.startId, true, true]);
  const again = await program({ timing: { silenceMs: 60_000 } });
  await again.until('the hello', () => again.links[0].heard.length > 0);
  assert.notEqual(again.links[0].heard[0].startId, first.startId, 'another one at the next start');
});

const noCards = noFfmpeg || (process.platform === 'darwin' && 'macOS has no cards to choose from') || lacking('h264_nvenc');

test('a worker whose card has another driver tests that one by itself; an older server gets the last report of that', { skip: noCards }, async () => {
  const report = tested('1');
  const cards = report.devices.map((d, i) => (i ? { ...d, driverVersion: '2' } : d));
  const w = await program({ report, cards, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('the report it has', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('the next one', () => w.reports.length === 2, 60_000);
  const now = w.reports[1].report;
  assert.deepEqual([now.ranAt, now.incomplete, now.part], [report.ranAt, undefined, undefined]);
  const [kept, again] = now.methods.filter((m) => m.hwAccel === 'nvenc');
  assert.deepEqual([kept.driverVersion, again.driverVersion], ['1', '2']);
  assert.deepEqual([kept.encode.h264.fps, again.encode.h264.fps === 100], [100, false], 'the other one keeps its result');
  w.reports[1]();
  await w.until('the word that it is over', () => detection(w.links[0]).at(-1) === false && detection(w.links[0]).includes(true));
  assert.equal(w.reports.length, 2, 'nothing from the middle of it');
});

test('a server that asks for a hardware test during such a one gets a whole one', { skip: noCards }, async () => {
  const report = tested('1');
  const cards = report.devices.map((d, i) => (i ? { ...d, driverVersion: '2' } : d));
  const w = await program({ report, cards, timing: { silenceMs: 60_000 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the test of its card', () => detection(link).includes(true), 60_000);
  say(link, { type: 'detect' });
  await w.until('the report it had', () => w.reports.length === 1);
  w.reports[0]();
  await w.until('its next report', () => w.reports.length === 2, 60_000);
  assert.notEqual(w.reports[1].report.ranAt, report.ranAt);
});

// (Node stands for an ffmpeg that is there and doesn't say what it can do: every system starts it, and it knows none of the questions.)
test('a worker whose ffmpeg doesn\'t say what it can do has no report from its first test, and doesn\'t test again at once; it does when the server asks', async () => {
  const w = await program({ ffmpeg: process.execPath, cards: [], timing: { silenceMs: 60_000 }, onHello: welcome });
  const [link] = w.links;
  await w.until('the end of its first test', () => detection(link).length === 2, 30_000);
  await w.until('the look that has waited for it', () => askedForCards(w) === 2);
  await sleep(500);
  assert.deepEqual([detection(link), askedForCards(w), w.reports.length], [[true, false], 2, 0]);
  assert.match(w.said(), /Hardware detection failed: ffmpeg hasn't said what it can do/);
  say(link, { type: 'detect' });
  await w.until('its report', () => w.reports.length === 1, 30_000);
  assert.deepEqual(w.reports[0].report.methods.filter((m) => m.works), []);
});

test('a server that asks for a hardware test while that first one is at it gets a report as well', async () => {
  const w = await program({ ffmpeg: process.execPath, cards: [], cardsMs: 1500, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('the last question of its first test', () => askedForCards(w) === 1, 30_000);
  say(w.links[0], { type: 'detect' });
  await w.until('its report', () => w.reports.length === 1, 30_000);
});

test('a worker that is stopped while it asks for its cards ends at once', async () => {
  const w = await program({ report: tested('1'), cards: [], cardsMs: 30_000, timing: { silenceMs: 60_000 }, onHello: welcome });
  await w.until('the question', () => askedForCards(w) === 1, 30_000);
  await sleep(300);
  const t = Date.now();
  w.stop();
  const at = await within(w.ended, 5000);
  assert.ok(at && at - t < 1500, at ? `after ${at - t} ms` : 'it still runs');
});

/* --------------------------------- pausing ------------------------------- */

// (Windows has no signals to pause with.)
for (const platform of process.platform === 'win32' ? ['win32'] : ['win32', 'linux']) {
  test(`a worker on ${platform} pauses its converter when the server says so, lets it go on, and ends it while it is paused`, async () => {
    const w = await program({ platform, fake: { ...FAILS, FAKE_HOLD_MS: '60' }, timing: { silenceMs: 60_000 } });
    const [link] = w.links;
    await w.until('the hello', () => link.heard.length > 0);
    convert(w, link, 0);
    await w.until('the converter', () => w.started.length === 1);
    const [{ args, stdin }] = w.started;
    assert.deepEqual([args.includes('-nostdin'), stdin], platform === 'win32' ? [false, 'pipe'] : [true, 'ignore']);
    signal(link, 0, 'SIGSTOP');
    signal(link, 0, 'SIGSTOP');
    await sleep(3000);
    assert.deepEqual([about(link, 0, 'job.exit'), about(link, 0, 'job.stderr')], [[], []], 'it stands still');
    signal(link, 0, 'SIGCONT');
    await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
    assert.equal(about(link, 0, 'job.stderr').map((m) => m.data).join('').trim(), 'Error while opening encoder', 'no word about the pause');
    assert.deepEqual(w.keys(), platform === 'win32' ? ['p', 'u'] : []);

    convert(w, link, 1);
    await w.until('the second converter', () => w.started.length === 2);
    signal(link, 1, 'SIGSTOP');
    await sleep(1000);
    signal(link, 1, 'SIGKILL');
    await w.until('its end', () => about(link, 1, 'job.exit').length === 1, 1000);
    assert.equal(about(link, 1, 'job.exit')[0].signal, 'SIGKILL');
    assert.doesNotMatch(w.said(), /can't be paused/);
  });
}

test('a converter that doesn\'t know the pause key: the worker is sure of it only when the server says that the run was at work', async () => {
  const w = await program({ platform: 'win32', fake: { FAKE_NO_KEYS: '1', FAKE_FIRST_MS: '60000' }, answer: { ms: 300, afterStartMs: 300 }, timing: { silenceMs: 60_000 } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  // Its source may not be open yet. (An older server doesn't say so.)
  for (const [n, more] of [{}, { atWork: false }, { atWork: true }].entries()) {
    convert(w, link, n);
    await w.until('the converter', () => w.started.length === n + 1);
    assert.deepEqual([w.started[n].args.includes('-nostdin'), w.started[n].stdin], [false, 'pipe'], 'it is asked');
    assert.doesNotMatch(w.said(), /can't be paused/);
    signal(link, n, 'SIGSTOP', more);
    await w.until('the worker to give up', () => w.keys().length === 2 * (n + 1), 10_000);
  }
  await w.until('the word about it', () => /can't be paused/.test(w.said()));
  convert(w, link, 3);
  await w.until('the last converter', () => w.started.length === 4);
  assert.deepEqual([w.started[3].args.includes('-nostdin'), w.started[3].stdin], [true, 'ignore']);
  assert.deepEqual([w.keys(), w.said().split('can\'t be paused').length - 1], [['p', 'u', 'p', 'u', 'p', 'u'], 1]);
  for (let n = 0; n < 4; n++) signal(link, n, 'SIGKILL');
  await w.until('their ends', () => link.heard.filter((m) => m.type === 'job.exit').length === 4);
});

test('a card is named by its place among all of the computer\'s: its converter gets the number that NVIDIA gives it', async () => {
  // As on a PC whose first card is Intel's.
  const nvidia = (gpuIndex: number, cudaIndex: number) => ({ hwAccel: 'nvenc', gpuIndex, cudaIndex, deviceName: `NVIDIA GeForce RTX 306${gpuIndex}` });
  const report = { methods: [{ hwAccel: 'qsv', gpuIndex: 0 }, nvidia(1, 0), nvidia(2, 1)] };
  const w = await program({ fake: FAILS, report, timing: { silenceMs: 60_000 } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  // (No card is at place 3.)
  for (const [n, [place, number]] of [[1, 0], [2, 1], [3, 3]].entries()) {
    convert(w, link, n, '-init_hw_device', `cuda=cu:${place}`, '-filter_hw_device', 'cu');
    await w.until('the converter', () => w.started.length === n + 1);
    const { args } = w.started[n];
    assert.equal(args[args.indexOf('-init_hw_device') + 1], `cuda=cu:${number}`);
  }
  // (They outlive a worker that is killed, and write into the folder that is removed after the test.)
  for (let n = 0; n < 3; n++) signal(link, n, 'SIGKILL');
  await w.until('their ends', () => link.heard.filter((m) => m.type === 'job.exit').length === 3);
});

test('a command is refused in which -nostdin stands in the place of a value: without it, others would mean something else', async () => {
  const w = await program({ platform: 'win32', fake: FAILS, timing: { silenceMs: 60_000 } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length > 0);
  // Each option has a value that it may have. Without -nostdin the last one is a file that is written.
  convert(w, link, 0, '-preset', '-nostdin', '-tune', '-vstats_file', '-preset', 'x');
  await w.until('its refusal', () => about(link, 0, 'job.error').length === 1);
  assert.match(about(link, 0, 'job.error')[0].message!, /The worker refused the command/);
  assert.equal(w.started.length, 0);
});

/* ------------------------------- the relay ------------------------------- */

test('the converter talks to the worker, not to the server', async () => {
  const { w, link } = await converting({ fake: FAILS });
  await w.until('the converter', () => w.started.length === 1);
  const addresses = w.started[0].args.filter((a) => a.startsWith('http://'));
  const { origin } = new URL(addresses[0]);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(origin, w.base);
  assert.deepEqual(addresses, ['out/T0/seg%d.ts', 'media/T0', 'out/T0/ff.m3u8'].map((at) => `${origin}/api/v1/workers/${at}`));
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('a proxy in the environment doesn\'t come between them', { skip: noFfmpeg }, async () => {
  // Nobody is at its address. (Windows takes every spelling of a name for the same. An exception for this computer would hide the proxy.)
  const { w, link } = await converting({ env: { [process.platform === 'win32' ? 'Http_Proxy' : 'http_proxy']: 'http://127.0.0.1:9', no_proxy: '' } });
  await w.until('the film to be asked for', () => link.converter !== null);
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('the converter\'s film comes from the address that the connection has reached, and its parts go there, also when nobody knows the name any more', async () => {
  const { w, link } = await converting({ name: 'server.test', fake: { FAKE_PART_MS: '200', FAKE_READS: '1' } });
  await w.until('the film to be asked for', () => link.converter !== null);
  await w.until('a part', () => w.uploads.length > 0);
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('the converter\'s film and its parts go out from the address that the connection has at this computer, and the hello says so, and its port', { skip: process.platform === 'darwin' && 'macOS has only 127.0.0.1' }, async () => {
  const { w, link } = await converting({ from: '127.0.0.2', fake: { FAKE_PART_MS: '200', FAKE_READS: '1' } });
  assert.deepEqual([link.raw.remoteAddress, link.heard[0].oneAddress, link.heard[0].port], ['127.0.0.2', true, link.raw.remotePort]);
  await w.until('the film to be asked for, and a part', () => link.converter !== null && w.uploads.length > 0);
  assert.deepEqual([...new Set(w.from)], ['127.0.0.2']);
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('the word that a run is over comes after its last part', async () => {
  let answer: (() => void) | null = null;
  // A film of one part: that, the list, and the list once more with its end.
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, onUpload: (n) => (n === 2 ? new Promise((r) => (answer = r)) : undefined) });
  await w.until('the last upload and the converter\'s end', () => !!answer && ended(w) === 1);
  await sleep(500);
  assert.deepEqual(about(link, 0, 'job.exit'), [], 'the server hasn\'t said yet that it has everything');
  answer!();
  await w.until('the word', () => about(link, 0, 'job.exit').length === 1);
  assert.deepEqual([about(link, 0, 'job.exit')[0].code, w.uploads], [0, ['T0/seg0.ts', 'T0/ff.m3u8', 'T0/ff.m3u8']]);
});

test('a run whose converter is done and whose parts are still on their way is over when the server says so', async () => {
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, onUpload: () => new Promise(() => {}) });
  for (const [n, name] of ['SIGKILL', 'SIGTERM'].entries()) {
    if (n) convert(w, link, n, ...partsOf(w, n));
    await w.until('the converter\'s end', () => ended(w) === n + 1);
    await sleep(300);
    assert.deepEqual(about(link, n, 'job.exit'), []);
    signal(link, n, name);
    await w.until('the word', () => about(link, n, 'job.exit').length === 1);
  }
  assert.deepEqual(w.uploads, ['T0/seg0.ts', 'T1/seg0.ts'], 'what was waiting isn\'t sent any more');
});

test('a run that the server doesn\'t know any more is ended', async () => {
  const { w, link } = await converting({ fake: { FAKE_PART_MS: '200' }, onUpload: () => ({ status: 404, error: 'not_found', message: 'No such job' }) });
  await w.until('the word about it', () => about(link, 0, 'job.error').length === 1);
  assert.equal(about(link, 0, 'job.error')[0].message, 'No such job');
  const { pid } = w.log()[0];
  await w.until('the converter to be gone', () => {
    try {
      return !process.kill(pid, 0);
    } catch {
      return true;
    }
  });
  assert.equal(ended(w), 0, 'and not by itself');
  await sleep(300);
  assert.deepEqual([about(link, 0, 'job.error').length, about(link, 0, 'job.exit')], [1, []], 'that was the last word about it');
});

test('a converter that can\'t be started: the server hears that once, and nothing more of the run', async () => {
  const { w, link } = await converting({ ffmpeg: path.join(os.tmpdir(), 'there-is-no-such-converter'), relay: { aliveMs: 100, windowMs: 500 } });
  await w.until('the word about it', () => about(link, 0, 'job.error').length === 1);
  assert.match(about(link, 0, 'job.error')[0].message!, /ENOENT/);
  // A run that is still open says at least once what it waits for.
  await sleep(1500);
  assert.deepEqual(link.heard.filter((m) => m.jobId).map((m) => m.type), ['job.started', 'job.error']);
});

test('a converter that can\'t be started just now is tried once more a moment later; when that fails too, the server hears why', async () => {
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, busy: [0, 1, 2] });
  const t = Date.now();
  const words = (n: number) => link.heard.filter((m) => m.jobId === `job-${n}` && m.type !== 'job.alive').map((m) => m.message ?? m.type);
  await w.until('the word about it', () => about(link, 0, 'job.error').length === 1);
  const ms = Date.now() - t;
  assert.ok(ms > 400 && ms < 3000, `after ${ms} ms`);
  assert.deepEqual([w.started.length, words(0)], [2, ['spawn EBUSY']]);

  convert(w, link, 1, ...partsOf(w, 1));
  await w.until('its end', () => about(link, 1, 'job.exit').length === 1);
  assert.deepEqual([w.started.length, words(1), partsAt(w, 1)], [4, ['job.started', 'job.exit'], [0]]);
  await sleep(700);
  assert.deepEqual([w.started.length, words(0)], [4, ['spawn EBUSY']], 'that was the last word about it');
});

test('before a converter is tried once more: its run can be ended, be told to stand still, or be lost with the connection', async () => {
  const w = await program({ ...upToDate(), ...usual, fake: WORKS, busy: [0, 1, 3] });
  const link = await hello(w, 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  signal(link, 0, 'SIGKILL');
  await sleep(700);
  assert.equal(w.started.length, 1, 'nobody wants it any more');

  convert(w, link, 1, ...partsOf(w, 1));
  signal(link, 1, 'SIGSTOP');
  await w.until('its converter', () => w.started.length === 3);
  await standsStill(w);
  signal(link, 1, 'SIGCONT');
  await goesOn(w, 1);

  convert(w, link, 2, ...partsOf(w, 2));
  link.ws!.close();
  const second = await hello(w, 1);
  assert.deepEqual(named(second), ['job-1'], 'of the other one there is nothing to keep');
  letIn(second, { 1: 'keep' });
  await sleep(700);
  assert.deepEqual([w.started.length, link.heard.filter((m) => m.type === 'job.error')], [4, []]);
  await endAll(w, second, 1);
});

test('a job id that is used again: what waited of its first run isn\'t sent any more, and only the second one says how it ended', async () => {
  let answer: (() => void) | null = null;
  const { w, link } = await converting({ fake: { FAKE_SECONDS: '2' }, onUpload: (n) => (n ? undefined : new Promise((r) => (answer = r))) });
  await w.until('the first converter\'s end, and a part that waits', () => !!answer && ended(w) === 1);
  say(link, { type: 'job.start', jobId: 'job-0', args: command(w, 1, ...partsOf(w, 1)) });
  await w.until('the second converter', () => w.started.length === 2);
  answer!();
  await w.until('its end', () => about(link, 0, 'job.exit').length > 0);
  await sleep(500);
  assert.deepEqual([about(link, 0, 'job.exit').map((m) => m.code), about(link, 0, 'job.error')], [[0], []]);
  assert.deepEqual(w.uploads, ['T0/seg0.ts', 'T1/seg0.ts', 'T1/ff.m3u8', 'T1/ff.m3u8']);
});

test('signs of life: they come while a converter works, and none while it hangs', async () => {
  // The second run begins two parts before the one at which a converter hangs, the first one doesn't get there.
  const { w, link } = await converting({ fake: { FAKE_PART_MS: '200', FAKE_HANG_AT: '1000' }, relay: { aliveMs: 300, windowMs: 1000 } });
  convert(w, link, 1, '-start_number', '998', ...partsOf(w, 1));
  try {
    const signs = (n: number) => about(link, n, 'job.alive');
    await w.until('its last part', () => w.uploads.includes('T1/seg999.ts'));
    // One more for that, and one when it is known what it waits for.
    await sleep(2000);
    const [works, hangs] = [signs(0).length, signs(1).length];
    await w.until('more signs of the first one', () => signs(0).length >= works + 4);
    assert.ok(hangs > 0, 'it worked before');
    assert.equal(signs(1).length, hangs);
    assert.equal(signs(0).at(-1)!.waitsFor, 'converter');
  } finally {
    // (Nothing else would end the one that hangs when the test fails.)
    for (const n of [0, 1]) signal(link, n, 'SIGKILL');
    await w.until('their ends', () => link.heard.filter((m) => m.type === 'job.exit').length === 2);
  }
});

test('a converter that doesn\'t know the pause key, and has sent something: the worker is sure of it without the server\'s word', async () => {
  const { w, link } = await converting({ platform: 'win32', fake: { FAKE_NO_KEYS: '1', FAKE_PART_MS: '200' }, answer: { ms: 300, afterStartMs: 300 } });
  await w.until('its first part', () => w.uploads.length > 0);
  signal(link, 0, 'SIGSTOP');
  await w.until('the word about it', () => /can't be paused/.test(w.said()));
  signal(link, 0, 'SIGKILL');
  await w.until('its end', () => about(link, 0, 'job.exit').length === 1);
});

test('a connection that takes longer to open than the server may be silent isn\'t given up', async () => {
  const w = await program({ timing: { silenceMs: 500 }, handshake: () => sleep(1200).then(() => true), onHello: pings });
  await w.until('the hello', () => w.links.some((l) => l.heard.length > 0));
  assert.equal(w.links.length, 1);
});

test('a server address that redirects the connection to another host isn\'t followed there', async () => {
  let asked = 0;
  const other = http.createServer().on('connection', (s) => {
    asked++;
    s.destroy();
  });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  try {
    const w = await program({ ...usual, handshake: (n) => n > 0 });
    w.links[0].raw.end(`HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:${(other.address() as AddressInfo).port}/\r\nContent-Length: 0\r\n\r\n`);
    await w.until('its next try', () => w.links[1]?.heard.length > 0);
    assert.equal(asked, 0);
  } finally {
    other.close();
  }
});

test('the log says why a connection failed, also when the server hasn\'t', async () => {
  const w = await program({ ...usual, handshake: (n) => n !== 1 });
  await w.until('the hello', () => w.links[0].heard.length > 0);
  // More than any message of a server.
  w.links[0].ws!.send('x'.repeat(1024 * 1024 + 1));
  await w.until('the second connection', () => w.links.length === 2);
  w.links[1].raw.end('HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n');
  await w.until('the third connection', () => w.links.length === 3);
  assert.deepEqual([...w.said().matchAll(/Disconnected from \S+ \((.+)\);/g)].map((m) => m[1]), ['Max payload size exceeded', 'Unexpected server response: 503']);
});

/* ------------------- a program that can be told things ------------------- */

/** One that is started by startWorker, with this way in. */
const told = (way: NonNullable<Parameters<typeof program>[0]['way']>, more: Parameters<typeof program>[0] = {}) => program({ ...usual, ...upToDate(), way, ...more });
const types = (link: Link) => link.heard.map((m) => m.type);

/** Another server than the worker's own, at another port: what it hears, by the line, and what is asked of it besides. */
async function another(t: { after(f: () => void): void }) {
  const lines: { ws: InstanceType<typeof WebSocket>; heard: Link['heard'] }[] = [];
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    // (A film stays without an answer, as at the worker's own.)
    if (req.method !== 'GET') req.resume().on('end', () => res.end('{}'));
  });
  new WebSocketServer({ server }).on('connection', (ws) => {
    const line = { ws, heard: [] as Link['heard'] };
    lines.push(line);
    ws.on('error', () => {}).on('message', (m: Buffer) => void line.heard.push(JSON.parse(String(m))));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    for (const { ws } of lines) ws.terminate();
    server.close();
  });
  return { lines, asked, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test('a way in that takes 300 ms: only its own words go out before that, also when free memory changes and a hardware test begins; what has changed is said right after its hello', { skip: noMemory }, async () => {
  const w = await told({ waits: true, says: { host: 'Garage PC' } }, { ffmpeg: process.execPath, cardsMs: 8000, freeMemory: 8e9, guest: { lookMs: 20, restMs: 0 } });
  const [link] = w.links;
  await w.until('its own word', () => link.heard.length > 0);
  w.freeMemory(2e9);
  w.tell({ hardwareTest: true });
  await w.until('the hardware test', () => w.own.now?.testing === true);
  await sleep(300);
  assert.deepEqual(link.heard, [{ type: 'knock', dialled: new URL(w.base).host }]);
  assert.deepEqual(w.own.now!.link, { state: 'connecting' });
  // What comes before the hello, and isn't what the way in waits for, is heard after it.
  for (const m of [{ type: 'go' }, { type: 'pause', on: true }]) say(link, m);
  await w.until('its answer', () => link.heard.some((m) => m.guest?.paused && m.type === 'guest'));
  const [, hello, guest, detecting] = link.heard;
  assert.deepEqual(types(link).slice(0, 4), ['knock', 'hello', 'guest', 'detecting']);
  assert.deepEqual([hello.detecting, hello.guest!.freeMemory, (hello as { host?: string }).host], [false, 8e9, 'Garage PC']);
  assert.deepEqual([guest.guest!.freeMemory, detecting.running], [2e9, true]);
  assert.deepEqual(w.own.tried, [], 'the server hasn\'t let it in yet');
  letIn(link);
  await w.until('the word that it is let in', () => w.own.changed.at(-1)?.link.state === 'connected');
  assert.deepEqual([w.own.tried, w.own.now!.lostMs], [[[w.base, 'in']], null]);
});

test('a way in that throws: the relay asks for nothing at that server, the run goes on where it was, and moves once a server is believed', async (t) => {
  const other = await another(t);
  const w = await told({ refuses: { 1: ['changed', 200], 2: ['otherAddress', 1500, '192.168.1.20:8484'] } }, { fake: { ...WORKS, FAKE_READS: '1' } });
  const link = await hello(w, 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  await goesOn(w);
  w.tell({ serverIsAt: other.url });
  link.raw.destroy();
  // (It says how a try has ended, and only then what has changed.)
  const refused = () => w.own.changed.map((c) => c.link).filter(({ state }) => state === 'refused');
  await w.until('two tries that end so', () => w.own.tried.length === 3 && refused().length === 2 && other.lines.length === 2 && other.lines.every((l) => l.heard.length > 0));
  assert.deepEqual(w.own.tried.slice(1), [[other.url, 'refused'], [other.url, 'refused']]);
  assert.deepEqual(refused(), [{ state: 'refused', why: 'changed' }, { state: 'refused', why: 'otherAddress', says: '192.168.1.20:8484' }]);
  assert.deepEqual([other.lines.map((l) => l.heard.map((m) => m.type)), other.asked], [[['knock'], ['knock']], []]);

  // The next one is believed: the same run goes on there.
  await w.until('its hello', () => other.lines[2]?.heard.length === 2);
  assert.deepEqual(other.lines[2].heard[1].runs, ['job-0']);
  other.lines[2].ws.send(JSON.stringify({ type: 'welcome', name: 'Shed', partReports: true, runs: [{ jobId: 'job-0', do: 'keep' }] }));
  await w.until('its film and two parts', () => other.asked.includes('GET /api/v1/workers/media/T0') && other.asked.filter((a) => a.includes('/out/T0/seg')).length >= 2);
  assert.equal(w.started.length, 1);
  other.lines[2].ws.send(JSON.stringify({ type: 'job.signal', jobId: 'job-0', signal: 'SIGKILL' }));
  await w.until('its end', () => other.lines[2].heard.some((m) => m.type === 'job.exit'));
});

test('whoever answers with one word after the other before the greeting is through, isn\'t listened to for long: that is an ordinary loss', async () => {
  let words = 100;
  const w = await told({ takesMs: 5000 }, { onWord: (link, m) => {
    if (m.type === 'knock') for (let n = 0; n < words; n++) say(link, { type: 'pause', on: true });
  } });
  // (It says how a try has ended, and only then what has changed.)
  await w.until('the end of that try', () => w.own.tried.length === 1 && !!w.own.now, 4000);
  assert.deepEqual([w.own.tried, w.own.now!.link, w.own.now!.paused], [[[w.base, 'unreachable']], { state: 'lost' }, false]);
  // A few are kept until then.
  words = 5;
  await w.until('its hello', () => !!w.links.at(-1)!.heard.some(({ type }) => type === 'hello'), 15_000);
  await w.until('what was said before that', () => w.own.now!.paused);
});

test('a server that is never tried again by itself: the log says so', async () => {
  const w = await told({ refuses: { 0: ['removed', null] } });
  await w.until('its word about that', () => w.own.changed.some((c) => c.link.state === 'refused'));
  // It stands there before anybody hears of it.
  assert.match(w.own.changed.find((c) => c.link.state === 'refused')!.logged, /\(not let in: removed\).*not tried again/);
});

test('a second start while the hardware test of the first one still runs: it says so, and hears of its end', async () => {
  const w = await told({}, { ffmpeg: process.execPath, cardsMs: 6000 });
  await w.until('the hello', () => w.links[0].heard.length === 2);
  w.tell({ hardwareTest: true });
  await w.until('the hardware test', () => w.own.now?.testing === true);
  w.tell({ stop: 'stop' });
  await w.until('its end', () => w.own.stopped === 1);
  w.tell({ start: true });
  await w.until('the second hello', () => w.links[1]?.heard.length === 2);
  assert.deepEqual([w.links[1].heard[1].detecting, w.own.now!.testing], [true, true]);
  letIn(w.links[1]);
  await w.until('the end of the test', () => w.own.now!.testing === false, 40_000);
  // (That comes once the server has all its reports.)
  await w.until('the word about it', () => {
    for (const answers of w.reports.splice(0)) answers();
    return detection(w.links[1]).at(-1) === false;
  });
});

test('a way in that throws at the address where the film is: the run ends, and nothing more is asked for there', async () => {
  const w = await told({ refuses: { 1: ['changed', 1500] } }, { fake: WORKS });
  const link = await hello(w, 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  await goesOn(w);
  const pid = await converter(w);
  link.raw.destroy();
  await w.until('the try that ends so', () => w.own.tried.at(-1)?.[1] === 'refused');
  // (One that was on its way just then can still arrive.)
  await sleep(300);
  const { length } = w.uploads;
  await w.until('the converter to be gone', () => {
    try {
      return !process.kill(pid, 0);
    } catch {
      return true;
    }
  });
  await w.until('the next hello', () => w.links[2]?.heard.length === 2);
  assert.deepEqual([types(w.links[1]), named({ ...w.links[2], heard: w.links[2].heard.slice(1) }), w.uploads.length], [['knock'], [], length]);
});

test('`stop` leaves the process alive, and another one starts in it', async () => {
  const w = await told({}, { fake: WORKS });
  const [first] = w.links;
  await w.until('the hello', () => first.heard.length === 2);
  letIn(first);
  convert(w, first, 0, ...partsOf(w, 0));
  await goesOn(w);
  const pid = await converter(w);
  const relay = new URL(w.started[0].args.find((a) => a.startsWith('http://'))!).origin;
  const answers = () => fetch(relay).then((r) => r.status, () => null);
  assert.equal(await answers(), 404, 'its relay listens');
  w.tell({ stop: 'update' });
  await w.until('its end', () => w.own.stopped === 1);
  assert.deepEqual(first.heard.at(-1), { type: 'goodbye', why: 'update' });
  assert.deepEqual([w.own.now!.link, w.own.now!.runs, await answers()], [{ state: 'left' }, [], null]);
  assert.throws(() => process.kill(pid, 0), 'its converter is gone');
  // Nobody is told anything any more, and it doesn't come back by itself.
  w.tell({ tryNow: true });
  await sleep(1500);
  assert.equal(w.links.length, 1);

  w.tell({ start: true });
  await w.until('its hello', () => w.links[1]?.heard.length === 2);
  const second = w.links[1];
  assert.deepEqual(second.heard[1].runs, []);
  assert.notEqual(second.heard[1].startId, first.heard[1].startId);
  letIn(second);
  convert(w, second, 1, ...partsOf(w, 1));
  await goesOn(w, 1);
  assert.equal(await within(w.ended, 100), null);
  await endAll(w, second, 1);
});

/** This process has no timer, no watch and no connection of its worker any more. */
const nothingLeft = async (w: Program) => {
  await w.until('its end', () => w.own.stopped === 1);
  const { length } = w.own.changed;
  // (Less than the 30 s after which a line that nobody closes goes by itself. A program that was being asked for the cards is waited for.)
  for (const t = Date.now(); w.own.now!.alive.length; await sleep(20)) if (Date.now() - t > 15_000) assert.fail(`Still there: ${w.own.now!.alive.join(', ')}\n${w.said()}`);
  assert.deepEqual([w.own.now!.link, w.own.changed.length], [{ state: 'left' }, length]);
};

test('`stop` leaves no timer, watch or connection behind, and takes nothing more from the server: its welcome and its wishes can be on their way just then', async () => {
  // (What it says as an answer to the goodbye gets there before the line is closed.)
  const late = (link: Link, m: Link['heard'][number]) => {
    if (m.type !== 'goodbye') return;
    letIn(link);
    say(link, { type: 'detect' });
  };
  for (const isIn of [true, false]) {
    const w = await told({}, { onWord: late });
    const [link] = w.links;
    await w.until('the hello', () => link.heard.length === 2);
    if (isIn) {
      letIn(link);
      await w.until('the word that it is let in', () => w.own.now?.link.state === 'connected');
      await w.until('its watch, which is seen here', () => w.own.now!.alive.some((what) => what.includes('hwdetect')));
    }
    w.tell({ stop: 'stop' });
    await nothingLeft(w);
    assert.equal(link.heard.at(-1)!.type, 'goodbye');
    assert.deepEqual([w.own.tried.length, /Detecting transcoding hardware/.test(w.said())], [isIn ? 1 : 0, false]);
  }
});

test('`stop` during a greeting that ends all the same: what the server had said meanwhile isn\'t heard any more', async () => {
  const w = await told({ takesMs: 700 }, { onWord: (link) => {
    say(link, { type: 'welcome', name: 'Shed', partReports: true, runs: [] });
    // The line doesn't close before the greeting is over.
    unplug(link);
  } });
  await w.until('its own word', () => w.links[0].heard.length > 0);
  w.tell({ stop: 'stop' });
  await nothingLeft(w);
  assert.deepEqual([w.own.tried, /Paired with/.test(w.said())], [[], false]);
});

test('`stop` also ends the lines that were given up before, and that the server doesn\'t close', async () => {
  /** A line waits there for the other side to close it. */
  const isClosing = (w: Program) => w.own.now!.alive.some((what) => what.includes('websocket.js'));
  // Its greeting has thrown. (It waits for a word: with the end of the line right behind its own, the server could read both at once.)
  const refused = await told({ waits: true, refuses: { 0: ['changed', null] } }, { onWord: (link) => {
    unplug(link);
    say(link, { type: 'go' });
  } });
  await refused.until('its word about that', () => refused.own.now?.link.state === 'refused');
  await refused.until('that line, which is still there', () => isClosing(refused));
  refused.tell({ stop: 'stop' });
  await nothingLeft(refused);

  // Nothing was heard on it any more. The next one is a good one.
  const silent = await told({}, { timing: { quietMs: 500 } });
  const silence = letIn(await hello(silent, 0));
  await silent.until('the word that it is let in', () => silent.own.now?.link.state === 'connected');
  silence();
  unplug(silent.links[0]);
  letIn(await hello(silent, 1));
  await silent.until('the word that it is let in again', () => silent.own.tried.length === 2);
  assert.ok(isClosing(silent), 'the first line is still there');
  silent.tell({ stop: 'stop' });
  await nothingLeft(silent);
});

test('whoever hears of a change can stop the program from there, or have it try again: that stays so', async () => {
  /** At a server that is an older one its run ends with the connection. */
  const without = async (does: 'stop' | 'tryNow') => {
    const w = await told({ atChange: { noRun: does } }, { fake: WORKS });
    const link = await hello(w, 0);
    welcome(link);
    convert(w, link, 0, ...partsOf(w, 0));
    await w.until('its run', () => w.own.now?.runs.length === 1);
    link.raw.destroy();
    return w;
  };
  const stopped = await without('stop');
  await nothingLeft(stopped);
  const again = await without('tryNow');
  await hello(again, 1);
  // (By itself it would come back after a second.)
  await sleep(1500);
  assert.deepEqual([stopped.links.length, again.links.length], [1, 2]);
  const { changed } = stopped.own;
  const runGone = changed.slice(changed.findIndex(({ runs }) => runs.length)).find(({ runs }) => !runs.length)!;
  assert.equal(runGone.link.state, 'lost', 'it hears that the run is gone when it also knows that the server is');

  // What comes after the word that has made it stop, and was kept with it during the greeting.
  const paused = await told({ takesMs: 300, atChange: { paused: 'stop' } }, { onWord: (link, m) => {
    if (m.type !== 'knock') return;
    say(link, { type: 'pause', on: true });
    letIn(link);
    say(link, { type: 'detect' });
  } });
  await nothingLeft(paused);
  assert.deepEqual([paused.own.tried, /Paired with|Detecting transcoding hardware/.test(paused.said())], [[], false]);
});

for (const when of ['connected', 'testing'] as const) {
  test(`a program without a hardware report is stopped by whoever hears that it is ${when === 'connected' ? 'let in' : 'being tested'}: nothing begins any more that would go on without it`, async () => {
    const w = await told({ atChange: { [when]: 'stop' } }, { report: undefined, ffmpeg: process.execPath, cards: [], onWord: (link, m) => m.type === 'hello' && letIn(link) });
    await nothingLeft(w);
    assert.deepEqual([w.own.tried.map(([, how]) => how), /Detecting transcoding hardware/.test(w.said())], [['in'], when === 'testing']);
    // The word that a test has begun comes when it is also known that the server has let it in.
    assert.deepEqual(w.own.changed.filter(({ testing, link }) => testing && link.state === 'connecting'), []);
  });
}

/** An address that somebody can have typed, and that can't be one. */
const NONE = 'http://[nas';

test('an address that can\'t be one is a try that fails like any other: the program and its run go on, and it tries again after the usual pause', async () => {
  const w = await told({}, { fake: WORKS });
  const link = await hello(w, 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  await goesOn(w);
  w.tell({ serverIsAt: NONE });
  link.raw.destroy();
  const at: number[] = [];
  for (const n of [2, 3]) {
    await w.until(`try ${n}`, () => w.own.tried.length === n);
    at.push(Date.now());
  }
  assert.deepEqual([w.own.tried.slice(1), w.own.now!.link, w.own.now!.runs.length], [[[NONE, 'unreachable'], [NONE, 'unreachable']], { state: 'lost' }, 1]);
  assert.ok(at[1] - at[0] > 1500, `after ${at[1] - at[0]} ms`);
  // Somebody has it tried now: that is one try more, and the next one has its pause again.
  w.tell({ tryNow: true });
  await w.until('that try', () => w.own.tried.length === 4);
  await sleep(1000);
  assert.equal(w.own.tried.length, 4);
  // The right one again.
  w.tell({ serverIsAt: w.base });
  await w.until('its hello', () => w.links[1]?.heard.length === 2, 15_000);
  const second = w.links[1];
  assert.deepEqual(second.heard[1].runs, ['job-0']);
  letIn(second, { 0: 'keep' });
  await goesOn(w);
  assert.equal(w.started.length, 1);
  await endAll(w, second, 0);
});

test('a program whose first address can\'t be one doesn\'t start: whoever starts it hears why, and nothing of it is left', async () => {
  const w = await told({}, { ffmpeg: process.execPath, cards: [] });
  w.tell({ stop: 'stop' });
  await nothingLeft(w);
  const { length } = w.own.changed;
  w.tell({ serverIsAt: NONE });
  w.tell({ start: true });
  await w.until('the word about it', () => w.own.notStarted.length === 1);
  assert.match(w.own.notStarted[0], /^Invalid URL: /);
  // (What it has said before that doesn't count.)
  w.own.now = null;
  await w.until('what is there now', () => w.own.now !== null);
  await nothingLeft(w);
  // A hardware test tells everybody who listens to that.
  w.tell({ hardwareTest: true });
  await w.until('the test', () => /Asked for its cards/.test(w.said()));
  await sleep(200);
  assert.deepEqual([w.own.changed.length, w.own.tried], [length, []]);
  // With a good one it starts.
  w.tell({ serverIsAt: w.base });
  w.tell({ start: true });
  await hello(w, 1);
});

test('what such a program says of itself: its runs, its tests, its line; and what it doesn\'t know itself it passes on once it is let in', async () => {
  const figures = (link: Link, m: Link['heard'][number]) => m.type === 'ticket' && say(link, { type: 'ticket', for: m.for, ticket: 'T' });
  const w = await told({}, { fake: WORKS, lineTest: { ms: 200 }, onWord: figures, onLine: (req, res) => {
    if (req.method === 'GET') res.end(Buffer.alloc(2_000_000));
    else req.resume().once('data', () => res.end('{"mbps":50}'));
  } });
  const [link] = w.links;
  await w.until('the hello', () => link.heard.length === 2);
  say(link, { type: 'removed' });
  letIn(link);
  say(link, { type: 'something new', with: 1 });
  await w.until('what it doesn\'t know', () => w.own.hears.length > 0);
  assert.deepEqual(w.own.hears, [{ type: 'something new', with: 1 }]);
  assert.deepEqual([w.own.now!.runs, w.own.now!.line, w.own.now!.testing], [[], null, false]);
  say(link, { type: 'line.test' });
  await w.until('the figures', () => w.own.changed.at(-1)?.line?.up === 50);
  assert.ok(w.own.now!.line!.down! > 0);

  convert(w, link, 0, '-c:v', 'libx264', ...partsOf(w, 0));
  convert(w, link, 1, '-c:v', 'h264_nvenc', ...partsOf(w, 1));
  await w.until('both runs', () => w.own.changed.at(-1)?.runs.length === 2);
  const pids = [await converter(w, 0), await converter(w, 1)];
  assert.deepEqual(w.own.now!.runs, [0, 1].map((n) => ({ jobId: `job-${n}`, pid: pids[n], onCard: n === 1, stillSince: null })));
  signal(link, 0, 'SIGSTOP');
  await w.until('the first one to stand still', () => typeof w.own.now!.runs[0].stillSince === 'number');
  assert.equal(w.own.now!.runs[1].stillSince, null);
  await endAll(w, link, 0, 1);
  await w.until('no run any more', () => w.own.changed.at(-1)?.runs.length === 0);
});

test('its way in finds the server\'s name itself, and hears how a line has ended', async () => {
  const w = await told({ finds: true, codes: { 403: ['not_home', 100], 4009: ['taken', 100] } }, { name: 'server.invalid', handshake: (n) => n !== 0 });
  const answer = JSON.stringify({ error: 'not_home', message: 'Not from here' });
  w.links[0].raw.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: ${answer.length}\r\n\r\n${answer}`);
  const link = await hello(w, 1);
  const heard = (n: number, state: string) => w.until(`the end of line ${n}`, () => w.own.endedSo.length === n && w.own.now?.link.state === state, 10_000);
  await heard(1, 'refused');
  assert.deepEqual([w.own.endedSo, w.own.now!.link], [[{ http: { status: 403, error: 'not_home' } }], { state: 'refused', why: 'not_home' }]);
  assert.equal(link.heard[0].dialled, `127.0.0.1:${new URL(w.base).port}`);
  link.ws!.close(4009, 'taken');
  await hello(w, 2);
  await heard(2, 'refused');
  assert.deepEqual([w.own.endedSo[1], w.own.now!.link], [{ close: 4009 }, { state: 'refused', why: 'taken' }]);
  // Nobody is there.
  w.tell({ serverIsAt: 'http://127.0.0.1:9' });
  w.links[2].raw.destroy();
  await heard(4, 'lost');
  assert.deepEqual([w.own.endedSo.slice(2), w.own.now!.link], [[{ close: 1006 }, { failed: 'ECONNREFUSED' }], { state: 'lost' }]);
  assert.ok(w.own.now!.lostMs! > 0);
});

test('its report goes with what its way in gives it: the ticket for that, not another one that comes before it', async () => {
  let gives = true;
  const w = await told({ tickets: true }, { timing: { silenceMs: 60_000, ticketMs: 300 }, onWord: (link, m) => {
    if (m.type !== 'ticket' || !gives) return;
    say(link, { type: 'ticket', for: 'network', ticket: 'for the line' });
    say(link, { type: 'ticket', for: m.for, ticket: 'for the report' });
  } });
  const link = await hello(w, 0);
  letIn(link);
  await w.until('the report', () => w.reports.length === 1);
  assert.deepEqual([w.reports[0].headers['x-worker-ticket'], link.heard.filter((m) => m.type === 'ticket').map((m) => m.for)], ['for the report', ['report']]);
  w.reports[0]();
  // On the next line there is none: nothing is sent.
  gives = false;
  link.raw.destroy();
  letIn(await hello(w, 1));
  await w.until('that to be given up', () => /Could not send the hardware report: /.test(w.said()));
  assert.equal(w.reports.length, 1);
});

/* ------------------------ the person at that computer --------------------- */

/** What the worker has said about its computer since its hello. */
const guests = (link: Link) => link.heard.filter((m) => m.type === 'guest').map((m) => m.guest!);

test('pause is kept over a restart of the worker, and the next hello says it', async () => {
  const first = await program(usual);
  const link = await hello(first, 0);
  assert.equal(link.heard[0].guest!.paused, false);
  say(link, { type: 'pause', on: true });
  await first.until('its answer', () => guests(link).length > 0);
  assert.deepEqual(guests(link).map((g) => g.paused), [true]);
  link.raw.destroy();
  assert.equal((await hello(first, 1)).heard[0].guest!.paused, true, 'on the next connection');
  // Ended hard: once it has answered, nothing is left to be done.
  first.kill();
  await first.ended;

  const second = await program({ ...usual, data: first.data });
  const again = await hello(second, 0);
  assert.equal(again.heard[0].guest!.paused, true, 'after a restart');
  // It answers also when that changes nothing.
  for (const on of [true, false]) say(again, { type: 'pause', on });
  await second.until('its answers', () => guests(again).length > 1);
  assert.deepEqual(guests(again).map((g) => g.paused), [true, false]);
  second.kill();
  await second.ended;

  const third = await program({ ...usual, data: first.data });
  assert.equal((await hello(third, 0)).heard[0].guest!.paused, false, 'after the next one');
  third.kill();
  await third.ended;
});

test('a pause that can\'t be stored doesn\'t count: the server hears so, and the log says why', (t) => {
  const said: boolean[] = [];
  const guest = new Guest((state) => void said.push(state.paused));
  t.after(() => guest.close());
  const lines = () => recentLogLines(5000).filter((l) => l.includes(' worker: ') && l.includes('paused'));
  const before = lines().length;
  const full = t.mock.method(db, 'upsert', () => {
    throw new Error('database or disk is full');
  });
  guest.paused = true;
  assert.deepEqual([guest.state.paused, said], [false, [false]]);
  assert.equal(lines().length, before + 1);
  assert.match(lines().at(-1)!, /\[WARN\] worker: .*: database or disk is full$/);
  full.mock.restore();
  guest.paused = true;
  assert.deepEqual([guest.state.paused, said, lines().length], [true, [false, true], before + 1]);
  // (The next tests begin with a computer that isn't paused.)
  guest.paused = false;
});

test('paused goes out at once, free memory only when it has changed by a quarter, and not again before its time is over', { skip: noMemory }, async () => {
  const restMs = 2000;
  const w = await program({ ...usual, freeMemory: 8e9, guest: { lookMs: 20, restMs } });
  const link = await hello(w, 0);
  const at: number[] = [];
  link.ws!.on('message', (m: Buffer) => void (JSON.parse(String(m)).type === 'guest' && at.push(Date.now())));
  const { guest } = link.heard[0];
  assert.deepEqual(guest, { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: 8e9 });
  w.freeMemory(6.1e9);
  await sleep(300);
  assert.deepEqual(guests(link), []);
  w.freeMemory(6e9);
  await w.until('a word about it', () => at.length === 1);
  w.freeMemory(3e9);
  await w.until('the next one', () => at.length === 2);
  assert.ok(at[1] - at[0] > restMs - 500, `after ${at[1] - at[0]} ms`);

  w.freeMemory(9e9);
  await sleep(200);
  assert.equal(at.length, 2, 'it has to wait');
  say(link, { type: 'pause', on: true });
  await w.until('its answer', () => at.length === 3);
  assert.ok(at[2] - at[1] < restMs - 500, `after ${at[2] - at[1]} ms`);
  await sleep(restMs + 300);
  assert.deepEqual(guests(link), [{ ...guest, freeMemory: 6e9 }, { ...guest, freeMemory: 3e9 }, { ...guest, paused: true, freeMemory: 9e9 }], 'the answer had all there was to say');
});

test('free memory is unknown on macOS, whose figure leaves out what the system would give back at once', (t) => {
  t.mock.method(os, 'freemem', () => 8e9);
  t.mock.method(process, 'constrainedMemory', () => 0);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  t.after(() => void Object.defineProperty(process, 'platform', platform));
  const freeOn = (value: string) => {
    Object.defineProperty(process, 'platform', { ...platform, value });
    const guest = new Guest(() => {});
    guest.close();
    return guest.state.freeMemory;
  };
  assert.deepEqual(['linux', 'win32', 'darwin'].map(freeOn), [8e9, 8e9, null]);
});

/** A Linux system whose programs have 8 GB left, for a program with this limit, of which it has used so much; `files`: what the system tells about that. */
const limited = (limit: number, used: number, files: Record<string, string> = {}) => freeMemoryOf({
  platform: 'linux', free: () => 8e9, total: () => 16e9, limit: () => limit, available: () => limit - used,
  read: (file) => files[file.replaceAll('\\', '/')] ?? assert.fail(`ENOENT: ${file}`),
});

test('a container with a limit has no more memory free than that leaves; what the system keeps of files there it would give back at once', () => {
  // Without one Node says 0, or more than the computer has.
  for (const none of [0, 2 ** 64, 9.2e18, 16.1e9]) assert.equal(limited(none, 1e9), 8e9, `${none}`);
  // (Pictures in memory, as in /dev/shm, are no such files.)
  const stat = 'anon 300000000\nfile 600000000\nshmem 100000000\ninactive_file 400000000\nactive_file 100000000\n';
  const old = 'cache 600000000\ninactive_file 1\nactive_file 2\ntotal_cache 600000000\ntotal_inactive_file 400000000\ntotal_active_file 100000000\n';
  const [now, before] = ['0::/', '12:cpu,cpuacct:/docker/1f\n4:memory:/docker/1f\n0::/'];
  for (const [what, files] of [
    ['its own group', { '/proc/self/cgroup': now, '/sys/fs/cgroup/memory.stat': stat }],
    ['a service of a computer', { '/proc/self/cgroup': '0::/system.slice/vibe.service\n', '/sys/fs/cgroup/system.slice/vibe.service/memory.stat': stat, '/sys/fs/cgroup/memory.stat': 'inactive_file 5\nactive_file 5' }],
    ['an older system, which names the group as it is outside', { '/proc/self/cgroup': before, '/sys/fs/cgroup/memory/memory.stat': old }],
    ['an older system without containers', { '/proc/self/cgroup': before, '/sys/fs/cgroup/memory/docker/1f/memory.stat': old }],
  ] as const) {
    assert.equal(limited(1e9, 0.9e9, files), 0.6e9, what);
    assert.equal(limited(15e9, 1e9, files), 8e9, `${what}: the computer has less`);
  }
  // Nobody says how much of it is files: then it is known only that it can't be more than the limit.
  assert.equal(limited(1e9, 1e9), 1e9);
  // Other systems know of no such thing.
  assert.equal(freeMemoryOf({ platform: 'win32', free: () => 8e9, limit: () => 1e9, available: () => 0 }), 8e9);
});

test('an older server: guest, oneAddress and why do no harm', { skip: noMemory }, async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS, freeMemory: 8e9, guest: { lookMs: 20 } });
  welcome(link);
  // All that such a server reads is there as before.
  const { type, version, host, platform, arch, runs, cardTests } = link.heard[0] as Link['heard'][number] & Record<string, unknown>;
  assert.deepEqual([type, typeof version, host, platform, arch, runs, cardTests], ['hello', 'string', os.hostname(), process.platform, process.arch, [], true]);
  await goesOn(w);
  w.freeMemory(2e9);
  await w.until('a word that it doesn\'t know', () => guests(link).length > 0);
  await goesOn(w);
  assert.deepEqual([w.links.length, w.started.length, ends(link)], [1, 1, []]);
  w.signal('SIGINT');
  assert.ok(await within(w.ended, 5000), 'it still runs');
  assert.deepEqual([link.heard.at(-1)!.type, ends(link)], ['goodbye', []]);
});

test('Ctrl+C says why', async () => {
  const w = await program(usual);
  const link = await hello(w, 0);
  w.signal('SIGINT');
  assert.ok(await within(w.ended, 4000), 'it still runs');
  assert.deepEqual(link.heard.at(-1), { type: 'goodbye', why: 'stop' });
});

test('a worker\'s converter gives way to other programs, the worker itself doesn\'t', async () => {
  const { w, link } = await converting({ fake: WORKS });
  assert.deepEqual([os.getPriority(await converter(w)), os.getPriority(w.pid)], [10, 0]);
  await endAll(w, link, 0);
});

test('a run that begins on a worker, or goes on after a pause, ends a speed test there', { skip: noFfmpeg }, async () => {
  const { w, link } = await converting({ ...upToDate(), fake: WORKS });
  const speedTests = () => w.said().match(/^Speed test.*$/gm) ?? [];
  /** (As fast as it plays, so it would go on for 10 s. By itself it ends as well: nobody else would end it if this test fails.) */
  const begins = async () => {
    const n = speedTests().length;
    w.speedTest(['-re', '-t', '30', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'null', '-']);
    await w.until('a speed test', () => speedTests().length === n + 1);
  };
  await converter(w);
  signal(link, 0, 'SIGSTOP');
  await begins();
  await sleep(300);
  assert.deepEqual(speedTests(), ['Speed test begins']);
  signal(link, 0, 'SIGCONT');
  await w.until('its end', () => speedTests().length === 2);
  await begins();
  convert(w, link, 1);
  await w.until('the end of the next one', () => speedTests().length === 4);
  assert.deepEqual(speedTests(), Array(2).fill(['Speed test begins', 'Speed test: stopped']).flat());
  await converter(w, 1);
  await endAll(w, link, 0, 1);
});

test('a worker that was started with a low priority: its converter isn\'t raised, and on Windows the worker raises itself', async () => {
  // (Windows has only one step between normal and the lowest.)
  const windows = process.platform === 'win32';
  const { w, link } = await converting({ fake: WORKS, priority: 15 });
  const pid = await converter(w);
  assert.match(w.said(), windows ? /^Starts with priority 10$/m : /^Starts with priority 15$/m);
  assert.deepEqual([os.getPriority(pid), os.getPriority(w.pid)], windows ? [10, 0] : [15, 15]);
  await endAll(w, link, 0);
});

// (The real programs above don't show this everywhere: without root Linux refuses such a raise by itself, and on Windows the worker's
// converter begins at normal.)
test('a converter is never raised: only one with a higher priority than below normal is changed', (t) => {
  const set = t.mock.method(os, 'setPriority', () => {});
  const get = t.mock.method(os, 'getPriority', () => 0);
  const changed = (priority: number) => {
    get.mock.mockImplementation(() => priority);
    set.mock.resetCalls();
    belowNormal({ pid: 4711 } as ChildProcess);
    return set.mock.calls.map((c) => c.arguments);
  };
  assert.deepEqual([-10, 0, 10, 15, 19].map(changed), [[[4711, 10]], [[4711, 10]], [], [], []]);
});

test('a worker that can\'t raise itself to normal says so in its log, once, and goes on', (t) => {
  const lines = () => recentLogLines(5000).filter((l) => l.includes(' worker: ') && l.includes('priority'));
  const get = t.mock.method(os, 'getPriority', () => 10);
  const set = t.mock.method(os, 'setPriority', () => {});
  raiseToNormal();
  assert.deepEqual([set.mock.calls.map((c) => c.arguments), lines()], [[[0]], []], 'raised');
  get.mock.mockImplementation(() => 0);
  raiseToNormal();
  assert.deepEqual([set.mock.callCount(), lines()], [1, []], 'at normal already');
  get.mock.mockImplementation(() => 10);
  set.mock.mockImplementation(() => {
    throw new Error('access is denied');
  });
  raiseToNormal();
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /\[WARN\] worker: .*below normal priority.*: access is denied$/);
});

test('a converter that is gone already or was never there: nothing happens, not to this program either', async () => {
  const own = os.getPriority();
  const gone = spawn(process.execPath, ['-e', '']);
  await once(gone, 'exit');
  const never = spawn(path.join(os.tmpdir(), 'no-such-program'));
  await once(never, 'error');
  assert.equal(never.pid, undefined);
  for (const p of [gone, never]) assert.equal(belowNormal(p), p);
  assert.equal(os.getPriority(), own);
});
