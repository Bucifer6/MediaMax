// Whether a film's file can be read fast enough (readTest.ts), with a disk that the test plays: how fast it is, when it
// hangs, and what is left open. Its clock is the test's as well, but for the reads that never come back.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { disk, readingOrGone, testFilmReading, testReading } from '../src/services/readTest.ts';
import { removeAll, until } from './film-fake.ts';

const MB = 1024 ** 2;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-read-test-'));
after(() => removeAll(tmp));
const usual = { ...disk };
afterEach(() => void Object.assign(disk, usual));

let shares = 0;
/**
 * A share, each in a folder of its own, that gives so many MB a second by the test's clock. It hangs at its nth call (open,
 * stat, then the reads) until `wake` is called.
 */
function share({ mbps = 100, size = 10_000 * MB, hangsAt = Infinity }: { mbps?: number; size?: number; hangsAt?: number } = {}) {
  const it = { file: path.join(tmp, `share-${++shares}`, 'film.mkv'), calls: [] as string[], opened: 0, closed: 0, reads: [] as { at: number; bytes: number }[], wake: () => {}, clock: 0 };
  const answer = async <T>(call: string, value: () => T): Promise<T> => {
    it.calls.push(call);
    if (it.calls.length === hangsAt) {
      it.clock += disk.ms;
      await new Promise<void>((resolve) => (it.wake = resolve));
    }
    return value();
  };
  disk.now = () => it.clock;
  disk.open = () => answer('open', () => {
    it.opened++;
    return {
      stat: () => answer('stat', () => ({ size })),
      read: (_into: Uint8Array, _offset: number, length: number, at: number) => answer('read', () => {
        const bytesRead = Math.max(0, Math.min(length, size - at));
        it.reads.push({ at, bytes: bytesRead });
        it.clock += (bytesRead / MB / mbps) * 1000;
        return { bytesRead };
      }),
      close: async () => void it.closed++,
    };
  });
  return it;
}
const read = (it: { reads: { bytes: number }[] }) => it.reads.reduce((sum, r) => sum + r.bytes, 0) / MB;
const closed = (it: { opened: number; closed: number }) => assert.deepEqual([it.opened, it.closed], [1, 1], 'opened and closed once');

test('fine at twice the film\'s bitrate, slow below that', async () => {
  for (const [mbps, need, expected] of [[8, 4, 'fine'], [20, 4, 'fine'], [7, 4, 'slow'], [2, 4, 'slow'], [1, 0.5, 'fine'], [0.9, 0.5, 'slow']] as const) {
    const it = share({ mbps });
    assert.equal(await testReading(it.file, 500 * MB, need * MB), expected, `${mbps} MB/s for a film of ${need} MB/s`);
    closed(it);
  }
});

test('it reads one place after the other from where it was told to, in pieces of 1 MB at most, and at most 64 MB', async () => {
  const it = share({ mbps: 2000 });
  assert.equal(await testReading(it.file, 500 * MB + 7, 4 * MB), 'fine');
  assert.equal(read(it), 64);
  assert.deepEqual(it.reads.slice(0, 3), [0, 1, 2].map((n) => ({ at: (500 + n) * MB + 7, bytes: MB })));
  closed(it);
});

test('a film of few bytes is read a second at a time: a whole megabyte could take longer than there is', async () => {
  const it = share({ mbps: 0.6 });
  assert.equal(await testReading(it.file, 0, 0.25 * MB), 'fine');
  assert.deepEqual(it.reads.slice(0, 2), [{ at: 0, bytes: MB / 4 }, { at: MB / 4, bytes: MB / 4 }]);
  closed(it);
});

test('after 1.5 s it has seen enough', async () => {
  const it = share({ mbps: 10 });
  assert.equal(await testReading(it.file, 0, 4 * MB), 'fine');
  assert.ok(it.clock >= 1500 && it.clock <= 1600, `${it.clock} ms`);
  closed(it);
});

test('less than 1 MB left there, or none: nothing to test', async () => {
  for (const at of [100 * MB - MB + 1, 100 * MB, 200 * MB, NaN, Infinity]) {
    const it = share({ mbps: 0.01, size: 100 * MB });
    assert.equal(await testReading(it.file, at, 4 * MB), 'end', `from ${at} on`);
    assert.deepEqual(it.reads, []);
    closed(it);
  }
});

test('the end of the file before that: what there is counts', async () => {
  for (const [mbps, expected] of [[50, 'fine'], [1, 'slow']] as const) {
    const it = share({ mbps, size: 100 * MB });
    assert.equal(await testReading(it.file, 97.5 * MB, 4 * MB), expected);
    assert.ok(read(it) <= 2.5);
    closed(it);
  }
});

test('a place in a film: by its time, and by what a second of it takes', async () => {
  // 7200 s in 7200 MB.
  const it = share({ mbps: 3, size: 7200 * MB });
  assert.equal(await testFilmReading(it.file, 600, 7200), 'fine');
  assert.equal(it.reads[0].at, 600 * MB);
  closed(it);
  assert.equal(await testFilmReading(share({ mbps: 1.5, size: 7200 * MB }).file, 600, 7200), 'slow');
  for (const [size, second, length] of [[7200 * MB, 7300, 7200], [7200 * MB, 600, 0], [0, 600, 7200]]) {
    const other = share({ mbps: 0.01, size });
    assert.equal(await testFilmReading(other.file, second, length), 'fine', `${size} bytes, ${length} s`);
    assert.deepEqual(other.reads, []);
    closed(other);
  }
});

test('a file that can\'t be opened, or read, is left to the converter', async () => {
  assert.equal(await testFilmReading(path.join(tmp, 'gone.mkv'), 600, 7200), 'fine');
  const it = share({ size: 7200 * MB });
  const { open } = disk;
  disk.open = async (file) => ({ ...(await open(file)), read: () => Promise.reject(Object.assign(new Error('i/o error'), { code: 'EIO' })) });
  assert.equal(await testFilmReading(it.file, 600, 7200), 'fine');
  closed(it);
  // Who has to know that can ask: then everything else is as ever.
  assert.deepEqual([await readingOrGone(it.file, 600, 7200), await testReading(it.file, 0, MB)], ['gone', 'gone']);
  disk.open = open;
  for (const [mbps, expected] of [[3, 'fine'], [1.5, 'slow']] as const) assert.equal(await readingOrGone(share({ mbps, size: 7200 * MB }).file, 600, 7200), expected);
  Object.assign(disk, usual);
  assert.equal(await readingOrGone(path.join(tmp, 'gone.mkv'), 600, 7200), 'gone');
});

test('who has to know can also ask whether there was nothing to test', async () => {
  for (const [size, second, length] of [[7200 * MB, 7199.5, 7200], [7200 * MB, 7300, 7200], [7200 * MB, 600, 0], [0, 600, 7200]]) {
    const it = share({ mbps: 0.01, size });
    assert.equal(await readingOrGone(it.file, second, length), 'end', `${size} bytes, at ${second} of ${length} s`);
    assert.deepEqual(it.reads, []);
    closed(it);
  }
});

for (const [what, hangsAt] of [['open', 1], ['stat', 2], ['read', 3], ['read', 5]] as const) {
  test(`a share that hangs at its call ${hangsAt} (${what}): the answer is there all the same, and it is closed when that comes back`, async () => {
    const it = share({ hangsAt });
    disk.ms = 60;
    assert.equal(await testReading(it.file, 0, 40 * MB), 'slow');
    assert.deepEqual([it.calls.length, it.calls.at(-1), it.closed], [hangsAt, what, 0]);
    // Nobody is sent there again before that: each one would keep a thread that all files are read with.
    assert.equal(await testReading(it.file, 0, 40 * MB), 'slow');
    assert.equal(await testReading(path.join(path.dirname(it.file), 'other.mkv'), 0, 40 * MB), 'slow');
    assert.equal(it.calls.length, hangsAt);
    it.wake();
    await until('it to be closed', () => it.closed === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual([it.opened, it.closed, it.reads.length], [1, 1, Math.max(0, hangsAt - 2)], 'and nothing more is read');
    assert.equal(await testReading(share().file, 0, MB), 'fine', 'another share');
  });
}

test('stopped in the middle: nothing more is read, and it is closed', async () => {
  const it = share({ hangsAt: 6 });
  disk.ms = 60_000;
  const stop = new AbortController();
  const answer = testReading(it.file, 0, MB, stop.signal);
  await until('the reads', () => it.calls.length === 6);
  const begun = Date.now();
  stop.abort();
  await answer;
  assert.ok(Date.now() - begun < 30_000, 'at once, not when the time is up');
  assert.equal(it.closed, 0);
  it.clock = 0;
  it.wake();
  await until('it to be closed', () => it.closed === 1);
  assert.equal(it.calls.length, 6);
  // Before it has begun: the file isn't touched.
  const other = share();
  await testReading(other.file, 0, MB, stop.signal);
  assert.deepEqual(other.calls, []);
});

test('a real file', async () => {
  // Each in a folder of its own: on a busy computer a look can be over by its time while its last read is still on its way, and until that is back the folder counts as slow.
  const [one, film, impossible] = ['one', 'film', 'impossible'].map((name) => {
    const file = path.join(tmp, name, 'real.mkv');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, Buffer.alloc(8 * MB, 'film'));
    return file;
  });
  assert.equal(await testReading(one, 2 * MB, 1000), 'fine');
  assert.equal(await testFilmReading(film, 1, 8000), 'fine');
  // More than any disk gives.
  assert.equal(await testReading(impossible, 0, 1e15), 'slow');
});
