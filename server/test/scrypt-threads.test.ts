// The keys of passwords and PINs (util/scryptThreads.ts): they are worked out on a few threads, for each thread that ever did one keeps the 16 MB it takes.
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const { dummyHash, hashSecret, verifySecret } = await import('../src/services/auth.ts');
const { keyThreads, MOST_THREADS, scrypt } = await import('../src/util/scryptThreads.ts');
const { start } = keyThreads;
afterEach(() => void (keyThreads.start = start));

/**
 * What a program of its own says that runs this. (Its data folder is that of this test: MEDIAMAX_DATA.) It has as many threads as a server (threadpool.ts), from
 * its start: tsx uses some before that module could ask for them.
 */
function says(code: string): string {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', code], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 60_000, env: { ...process.env, UV_THREADPOOL_SIZE: '64' },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').at(-1)!;
}

test('the memory that 64 checked passwords take is there again afterwards, also when many come at the same time', () => {
  const [oneByOne, together] = says(`
    const { hashSecret } = await import('./src/services/auth.ts');
    const inUse = () => process.memoryUsage.rss() / 1048576;
    await hashSecret('the first one');
    const before = inUse();
    for (let i = 0; i < 64; i++) await hashSecret('password ' + i);
    const after = inUse();
    await Promise.all(Array.from({ length: 64 }, (_, i) => hashSecret('password ' + i)));
    console.log(Math.round(after - before), Math.round(inUse() - before));
    process.exit();
  `).split(' ').map(Number);
  assert.ok(oneByOne < 100, `${oneByOne} MB more than after the first one`);
  assert.ok(together < 100 + 60 * MOST_THREADS, `${together} MB more, with ${MOST_THREADS} threads`);
});

test('one thread as long as they come one after the other, and no more than a few when many come at the same time', async () => {
  await keyThreads.end();
  let threads = 0;
  keyThreads.start = () => {
    threads++;
    return start();
  };
  for (let i = 0; i < 3; i++) await hashSecret(`password ${i}`);
  assert.equal(threads, 1);
  await Promise.all(Array.from({ length: 12 }, (_, i) => hashSecret(`password ${i}`)));
  assert.equal(threads, MOST_THREADS);
  await hashSecret('one more');
  assert.equal(threads, MOST_THREADS);
});

test('a program that has nothing else to do waits for its key, and ends when it has it', () => {
  assert.equal(says(`
    const { hashSecret, verifySecret } = await import('./src/services/auth.ts');
    hashSecret('right').then(async (stored) => console.log(await verifySecret('right', stored), await verifySecret('wrong', stored)));
  `), 'true false');
});

test('the keys are the same as before: a password that an earlier version has stored still fits', async () => {
  // Stored by 1.0.67 for "correct horse battery staple".
  const stored = 'scrypt$vauonN1qvQKobpAmK1kANQ==$Cf6MIaJy9+ZkNfDU+mwBycH/wqZXkt/3ZWWOVIf8LWE=';
  assert.deepEqual([await verifySecret('correct horse battery staple', stored), await verifySecret('correct horse battery stapl', stored)], [true, false]);
  const salt = crypto.randomBytes(16);
  for (const secret of ['1234', 'pässwörd ✓', 'x'.repeat(1000)]) {
    assert.deepEqual(await scrypt(secret, salt, 32), crypto.scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1 }));
  }
});

test('many at the same time each get their own answer', async () => {
  const secrets = Array.from({ length: 12 }, (_, i) => `password ${i}`);
  const stored = await Promise.all(secrets.map((s) => hashSecret(s)));
  assert.deepEqual(await Promise.all(stored.map((s, i) => verifySecret(secrets[i], s))), secrets.map(() => true));
  assert.deepEqual(await Promise.all(stored.map((s, i) => verifySecret(secrets[(i + 1) % 12], s))), secrets.map(() => false));
});

test('when the threads are lost, whoever waits gets the key all the same, one who gave no text hears so, and the next one gets a new thread', async () => {
  await keyThreads.end();
  const threads: ReturnType<typeof start>[] = [];
  keyThreads.start = () => {
    const thread = start();
    threads.push(thread);
    return thread;
  };
  const salt = Buffer.from('salt');
  const secrets = Array.from({ length: 3 * MOST_THREADS }, (_, i) => `password ${i}`);
  const waiting = Promise.allSettled([1234 as unknown as string, ...secrets].map((s) => scrypt(s, salt, 32)));
  const lost = threads.length;
  for (const thread of threads) void thread.terminate();
  const [noText, ...keys] = await waiting;
  const key = (s: string) => crypto.scryptSync(s, salt, 32, { N: 16384, r: 8, p: 1 });
  assert.equal(noText.status, 'rejected');
  assert.deepEqual(keys, secrets.map((s) => ({ status: 'fulfilled', value: key(s) })));
  assert.deepEqual(await scrypt('four', salt, 32), key('four'));
  assert.equal(threads.length, lost + 1);
});

test('when one of several threads is lost, the others go on, and nothing is given to it any more', async () => {
  await keyThreads.end();
  const threads: ReturnType<typeof start>[] = [];
  keyThreads.start = () => {
    const thread = start();
    threads.push(thread);
    return thread;
  };
  const salt = Buffer.from('salt');
  const secrets = Array.from({ length: 2 * MOST_THREADS }, (_, i) => `password ${i}`);
  const keys = secrets.map((s) => crypto.scryptSync(s, salt, 32, { N: 16384, r: 8, p: 1 }));
  const all = () => Promise.all(secrets.map((s) => scrypt(s, salt, 32)));
  const waiting = all();
  void threads[0].terminate();
  assert.deepEqual(await waiting, keys);
  assert.deepEqual(await all(), keys);
  assert.equal(threads.length, MOST_THREADS + 1);
});

test('when the system gives no further thread, those that are there do the work; without any, people still sign in', async () => {
  await keyThreads.end();
  const first = await hashSecret('right');
  let asked = 0;
  keyThreads.start = () => {
    asked++;
    throw new Error('no more threads');
  };
  const pool = mock.method(crypto, 'scrypt');
  assert.deepEqual(await Promise.all(['right', 'wrong', 'right', 'wrong'].map((s) => verifySecret(s, first))), [true, false, true, false]);
  assert.deepEqual([asked > 0, pool.mock.callCount()], [MOST_THREADS > 1, 0]);
  pool.mock.restore();
  await keyThreads.end();
  const stored = await hashSecret('right');
  assert.deepEqual([await verifySecret('right', stored), await verifySecret('wrong', stored)], [true, false]);
});

test('the stand-in for names that nobody has: when it can\'t be made once, the next sign-in makes it', async () => {
  await keyThreads.end();
  keyThreads.start = () => {
    throw new Error('no more threads');
  };
  const pool = mock.method(crypto, 'scrypt', (...args: unknown[]) => (args.at(-1) as (e: Error) => void)(new Error('no memory')));
  await assert.rejects(dummyHash(), /no memory/);
  pool.mock.restore();
  const made = await dummyHash();
  assert.match(made, /^scrypt\$/);
  assert.equal(await dummyHash(), made);
});
