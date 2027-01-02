// What films show of the line to a computer that helps (workers/line.ts), and how fast this server's own is. The test of a line: worker-line.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { ToolResult } from '../src/util/tool.ts';
import type { Computer } from './worker-lines.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { disk } = await import('../src/services/readTest.ts');
const { kvVersion } = await import('../src/services/settings.ts');
const { cardSpeed, filmGoesOut, helperLineMbps, lineTiming, networkCards, pieceComesIn, serverLineMbps } = await import('../src/services/workers/line.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { cleanup, inLibrary, sourceFile } = await import('./film-jobs.ts');
const { removeAll, sleep, until } = await import('./film-fake.ts');
const { computer, filmAt, fullDisk, lineOf, near, stored, times } = await import('./worker-lines.ts');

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
/**
 * The disk of this server gives a film as fast, for whoever asks it (readTest.ts), by a clock of its own: timers come late on a busy computer, and on Windows only about
 * every 16 ms. Answers how often it was asked.
 */
function diskOf(mbPerSec: number) {
  const usual = { ...disk };
  cleanup.push(() => void Object.assign(disk, usual));
  let [asked, clock] = [0, 0];
  Object.assign(disk, {
    ms: 300, now: () => clock,
    open: async () => {
      asked++;
      return {
        stat: async () => ({ size: 400 * 1024 ** 2 }), close: async () => {},
        read: async (_into: Uint8Array, _offset: number, length: number) => {
          const ms = (length / 1e6 / mbPerSec) * 1000;
          clock += ms;
          await sleep(ms);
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

/** A film that waits for the line of this computer, whose samples a test makes up. It is read from `goesOut(from)` on. */
function waitingAt(t: TestContext, pc: Computer) {
  const film = largeFilm();
  const run = filmAt(pc.id, film);
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  return {
    goesOut: (from: number) => {
      const read = fs.createReadStream(film);
      cleanup.push(() => void read.destroy());
      filmGoesOut(run, film, read, from);
      waits(pc, run);
    },
    /** Its line carries so much, until all samples that count are of that. */
    carries: (...mbps: number[]) => {
      for (let n = 0; n < lineTiming.samples; n++) {
        pieceComesIn(run, (mbps[n % mbps.length] * 1e6 / 8) * (lineTiming.sampleMs / 1000));
        now += lineTiming.sampleMs;
        t.mock.timers.tick(lineTiming.sampleMs);
      }
      return helperLineMbps(pc.id);
    },
  };
}

test('a film waits for a line whose speed swings by some per cent: nothing is stored and nothing goes to the log until it is clearly another one', (t) => {
  const pc = computer();
  pc.wasTested(94);
  const film = waitingAt(t, pc);
  film.goesOut(0);
  const carries = (...mbps: number[]) => [film.carries(...mbps), recentLogLines(1000).filter((l) => l.includes(`worker ${pc.name}:`) && l.includes('as its films show')).length];
  const version = kvVersion('transcodeWorkers');
  assert.deepEqual([carries(97, 96, 98), carries(95), carries(98)], [[94, 0], [94, 0], [94, 0]]);
  assert.equal(kvVersion('transcodeWorkers'), version);
  // (The median gets there in two steps.)
  assert.deepEqual(carries(140), [140, 2]);
  assert.deepEqual([carries(142, 143), carries(139), carries(146)], [[140, 2], [140, 2], [140, 2]]);
  assert.deepEqual([stored(pc.id)!.seen, kvVersion('transcodeWorkers')], [140, version + 2]);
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
  const end = reads(pc, filmAt(pc.id, largeFilm()));
  await until('the disk to be asked', () => asked() === 1);
  await sleep(2500);
  assert.deepEqual([helperLineMbps(pc.id), stored(pc.id)!.seen, asked()], [1000, undefined, 1]);
  // Another film, on a disk that is fast enough. (By itself: two at once go out in so few and large pieces that a sample of one second shows 50 as often as 25.)
  end();
  const askedToo = diskOf(200);
  reads(pc, filmAt(pc.id, largeFilm()));
  await until('the figure', () => near(helperLineMbps(pc.id), 40), 20_000);
  assert.equal(askedToo(), 1);
});

test('a film waits for the network at its very end, where nothing is left that the disk could be asked for: nobody knows which of the two is slow, so the figure stays. Read from an earlier place it shows it', async (t) => {
  const asked = diskOf(200);
  const pc = computer();
  pc.wasTested(94);
  const film = waitingAt(t, pc);
  const answered = async (times: number) => {
    await until('the disk to be asked', () => asked() === times);
    await sleep(500);
  };
  // (Of the 400 MB of its file.)
  film.goesOut(380 * 1024 ** 2);
  film.carries(20);
  await answered(1);
  assert.deepEqual([film.carries(20), film.carries(20), stored(pc.id)!.seen, asked()], [94, 94, undefined, 1]);
  film.goesOut(0);
  film.carries(20);
  await answered(2);
  assert.deepEqual([film.carries(20), asked()], [20, 2]);
});

test('nor does a film whose file can\'t be read any more, as when its share has gone', async (t) => {
  diskOf(200);
  let asked = 0;
  disk.open = async () => {
    asked++;
    throw new Error('no such file');
  };
  const pc = computer();
  pc.wasTested(94);
  const film = waitingAt(t, pc);
  film.goesOut(0);
  film.carries(20);
  await until('the disk to be asked', () => asked === 1);
  await sleep(50);
  assert.deepEqual([film.carries(20), film.carries(20), asked], [94, 94, 1]);
});

test('the disk is full when films show that a line is another one: that counts all the same, only the log says that it isn\'t stored, and later figures are', (t) => {
  const pc = computer();
  pc.wasTested(94);
  const film = waitingAt(t, pc);
  film.goesOut(0);
  const { thereIsRoom, said } = fullDisk(pc);
  assert.deepEqual([film.carries(200), film.carries(200), stored(pc.id)!.seen], [200, 200, undefined]);
  assert.ok(said() > 0);
  thereIsRoom();
  assert.deepEqual([film.carries(300), stored(pc.id)!.seen], [300, 300]);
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

test('a later question about the card fails, or says nothing: the figure that is known goes on counting, until there is another', async () => {
  times({ cardMs: 100 });
  const { speed } = networkCards;
  cleanup.push(() => void (networkCards.speed = speed));
  let [answer, asked]: [() => Promise<number | null>, number] = [async () => null, 0];
  networkCards.speed = () => {
    asked++;
    return answer();
  };
  const { id } = computer({ here: '192.168.7.2' });
  /** What counts once the card has been asked again, with this answer. */
  const after = async (next: typeof answer) => {
    answer = next;
    await sleep(150);
    const before = asked;
    serverLineMbps(id);
    await sleep(20);
    assert.equal(asked, before + 1);
    return serverLineMbps(id);
  };
  const fails = async () => {
    throw new Error('no answer in time');
  };
  assert.equal(serverLineMbps(id), null, 'nothing is known yet');
  const figures: (number | null)[] = [];
  for (const next of [fails, async () => 1000, async () => null, fails, async () => null, async () => 100]) figures.push(await after(next));
  assert.deepEqual(figures, [null, 1000, 1000, 1000, 1000, 100]);
});

/** Network cards by name: their address here. */
const cardsWith = (addresses: Record<string, string>) => () => Object.fromEntries(Object.entries(addresses).map(([name, address]) => [name, [{ address }]])) as unknown as ReturnType<typeof os.networkInterfaces>;

test('how fast a network card is on Linux: what the system says of a real one, of several together and of a part of one; no figure from a bridge, a tunnel or one that doesn\'t say', async () => {
  const sys = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-line-'));
  cleanup.push(() => removeAll(sys));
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

test('the same on Windows, where PowerShell says it in bits; when it has no answer the log has its words, once', async () => {
  const asked: string[] = [];
  const speed = (stdout: string, status: number | null = 0, more: Partial<ToolResult> = {}) => cardSpeed('192.168.1.2', {
    platform: 'win32',
    ask: async (_program: string, args: string[]) => {
      asked.push(args.at(-1)!);
      return { status, stdout, stderr: '', timedOut: false, failed: null, ...more };
    },
  });
  const said = () => recentLogLines(1000).flatMap((l) => /The network card with this server's address 192\.168\.1\.2 .*/.exec(l)?.[0] ?? []);
  /** What the log says for the first time after an answer without a figure. */
  const why = async (...answer: Parameters<typeof speed>) => {
    const before = said().length;
    assert.equal(await speed(...answer), null);
    return said().slice(before).map((line) => line.replace('The network card with this server\'s address 192.168.1.2 has no speed to go by: ', ''));
  };
  const stderr = 'Get-NetAdapter : No MSFT_NetAdapter objects found\r\nwith property \'InterfaceIndex\'.\r\n';
  const words = 'Get-NetAdapter : No MSFT_NetAdapter objects found with property \'InterfaceIndex\'.';
  // (PowerShell ends with 0 all the same when a question like this one goes wrong.)
  assert.deepEqual([await why('', 0, { stderr }), await why('', 0, { stderr }), await why('', 1, { stderr })], [[words], [], []]);
  assert.deepEqual([await why('', null, { timedOut: true }), await why('', null, { failed: 'spawn powershell ENOENT' })], [['no answer in time'], ['spawn powershell ENOENT']]);
  const lines = said().length;
  assert.deepEqual([await speed('1000000000\r\n'), await speed('2500000000\r\n'), await speed('866700000\r\n'), said().length], [1000, 2500, 866.7, lines]);
  assert.deepEqual(await why('', null, { failed: 'spawn powershell ENOENT' }), ['spawn powershell ENOENT'], 'it had a figure in between');
  // (The largest number is what Windows says when it doesn't know.)
  for (const [stdout, status, reason] of [
    ['', 0, 'PowerShell\'s answer is \'\''], ['0\r\n', 0, 'PowerShell\'s answer is \'0\''], ['9223372036854775807\r\n', 0, 'PowerShell\'s answer is \'9223372036854775807\''],
    ['1000000000\r\n', 1, 'PowerShell ended with 1'], ['', null, 'PowerShell ended with null'],
  ] as const) assert.deepEqual(await why(stdout, status), [reason]);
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
