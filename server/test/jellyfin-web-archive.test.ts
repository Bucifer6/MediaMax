import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { createJellyfinWeb, webEntryPath } from '../src/services/jellyfin/webArchive.js';

let work: string;
let tgz: Buffer;
before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfweb-'));
  tgz = makeArchive(work);
});
after(() => fs.rmSync(work, { recursive: true, force: true }));

/** A tiny stand-in for Jellyfin's portable archive. */
function makeArchive(dir: string): Buffer {
  const src = path.join(dir, 'src');
  const web = path.join(src, 'jellyfin', 'jellyfin-web');
  fs.mkdirSync(path.join(web, 'assets', 'img'), { recursive: true });
  fs.mkdirSync(path.join(src, 'jellyfin', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(web, 'index.html'), '<html></html>');
  fs.writeFileSync(path.join(web, 'main.jellyfin.bundle.js'), 'console.log(1)');
  fs.writeFileSync(path.join(web, 'config.json'), '{"themes":[]}');
  fs.writeFileSync(path.join(web, 'assets', 'img', 'banner-light.png'), crypto.randomBytes(3000));
  fs.writeFileSync(path.join(src, 'jellyfin', 'jellyfin'), crypto.randomBytes(2000));
  fs.writeFileSync(path.join(src, 'jellyfin', 'lib', 'libfake.so'), 'x');
  fs.symlinkSync('/etc/passwd', path.join(web, 'evil'));
  fs.linkSync(path.join(src, 'jellyfin', 'jellyfin'), path.join(web, 'hard.bin'));
  const out = path.join(dir, 'jf.tgz');
  execFileSync('tar', ['-czf', out, '-C', src, 'jellyfin/jellyfin', 'jellyfin/lib', 'jellyfin/jellyfin-web']);
  return fs.readFileSync(out);
}

const sha512Hex = (b: Buffer) => crypto.createHash('sha512').update(b).digest('hex');
const fetchServing = (body: Buffer, calls: { n: number }, opts: { noLength?: boolean } = {}) =>
  (async () => {
    calls.n++;
    const headers: Record<string, string> = opts.noLength ? {} : { 'content-length': String(body.length) };
    return new Response(new Uint8Array(body), { status: 200, headers });
  }) as unknown as typeof fetch;
const freshDir = () => fs.mkdtempSync(path.join(work, 'd-'));
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, base));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}
function writeComplete(dir: string, version: string) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), 'old');
  fs.writeFileSync(path.join(dir, 'main.jellyfin.bundle.js'), 'old');
  fs.writeFileSync(path.join(dir, '.complete'), JSON.stringify({ version, source: 'download' }));
}
const URL_ = 'https://example.invalid/jf.tgz';

test('downloads once, keeps only jellyfin/jellyfin-web/ regular files, verifies SHA-512, removes old versions', async () => {
  const data = freshDir();
  const calls = { n: 0 };
  fs.mkdirSync(path.join(data, 'jellyfin-web', '12.3.0'), { recursive: true });
  fs.writeFileSync(path.join(data, 'jellyfin-web', '12.3.0', 'index.html'), 'old');
  const rt = createJellyfinWeb({ dataDir: data, fetchImpl: fetchServing(tgz, calls), url: URL_, sha512: sha512Hex(tgz) });
  assert.equal(rt.status().state, 'idle');
  assert.equal(rt.readyDir(), null);
  await Promise.all([rt.ensure(), rt.ensure()]);
  assert.equal(calls.n, 1);
  assert.deepEqual({ ...rt.status(), error: null }, { state: 'ready', received: tgz.length, total: tgz.length, error: null, version: '12.4.0', installedVersion: '12.4.0', source: 'download' });
  assert.equal(rt.readyDir(), path.join(data, 'jellyfin-web', '12.4.0'));
  assert.deepEqual(listFiles(rt.dir).sort(), ['.complete', 'assets/img/banner-light.png', 'config.json', 'index.html', 'main.jellyfin.bundle.js']);
  assert.deepEqual(fs.readdirSync(path.join(data, 'jellyfin-web')), ['12.4.0']);
  await rt.ensure();
  assert.equal(calls.n, 1);
  assert.equal(createJellyfinWeb({ dataDir: data }).status().source, 'download');
});

test('an older complete version keeps serving until the pinned one is installed', async () => {
  const data2 = freshDir();
  const calls = { n: 0 };
  writeComplete(path.join(data2, 'jellyfin-web', '12.3.0'), '12.3.0');
  writeComplete(path.join(data2, 'jellyfin-web', '12.10.0'), '12.10.0');
  writeComplete(path.join(data2, 'jellyfin-web', '12.9.0'), '12.9.0');
  const rt = createJellyfinWeb({ dataDir: data2, fetchImpl: fetchServing(tgz, calls), url: URL_, sha512: sha512Hex(tgz) });
  assert.equal(rt.readyDir(), path.join(data2, 'jellyfin-web', '12.10.0')); // dotted numbers, not text
  fs.rmSync(path.join(data2, 'jellyfin-web', '12.10.0'), { recursive: true });
  fs.rmSync(path.join(data2, 'jellyfin-web', '12.9.0'), { recursive: true });
  const rt2 = createJellyfinWeb({ dataDir: data2, fetchImpl: fetchServing(tgz, calls), url: URL_, sha512: sha512Hex(tgz) });
  assert.equal(rt2.readyDir(), path.join(data2, 'jellyfin-web', '12.3.0'));
  assert.equal(rt2.status().state, 'idle');
  assert.equal(rt2.status().installedVersion, '12.3.0');
  await rt2.ensure();
  assert.equal(rt2.readyDir(), rt2.dir);
  assert.deepEqual(fs.readdirSync(path.join(data2, 'jellyfin-web')), ['12.4.0']);
});

test('wrong hash, tampered byte, cut-off stream or oversized length installs nothing; a retry then works (Review Focus 1)', async () => {
  const tampered = Buffer.from(tgz);
  tampered[tampered.length - 20] ^= 0xff;
  const cutOff = (async () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(tgz.subarray(0, Math.floor(tgz.length / 2))));
          c.error(new Error('connection reset'));
        },
      }),
      { status: 200, headers: { 'content-length': String(tgz.length) } },
    )) as unknown as typeof fetch;
  const huge = (async () => new Response(new Uint8Array(tgz), { status: 200, headers: { 'content-length': String(500 * 1024 * 1024) } })) as unknown as typeof fetch;
  const cases: [typeof fetch, string, RegExp][] = [
    [fetchServing(tgz, { n: 0 }), sha512Hex(Buffer.from('other')), /Not Jellyfin's 12\.4\.0 archive/],
    [fetchServing(tampered, { n: 0 }), sha512Hex(tgz), /Not Jellyfin's 12\.4\.0 archive/],
    [cutOff, sha512Hex(tgz), /^Download failed: /],
    [huge, sha512Hex(tgz), /Larger than/],
  ];
  for (const [fetchImpl, sha512, re] of cases) {
    const data = freshDir();
    const rt = createJellyfinWeb({ dataDir: data, fetchImpl, url: URL_, sha512 });
    await assert.rejects(rt.ensure(), (e: Error) => re.test(e.message));
    assert.equal(rt.status().state, 'error');
    assert.match(rt.status().error!, re);
    assert.equal(rt.readyDir(), null);
    const root = path.join(data, 'jellyfin-web');
    assert.deepEqual(fs.existsSync(root) ? fs.readdirSync(root) : [], []);
  }
  let n = 0;
  const flaky = (async () => {
    if (n++ === 0) throw new Error('offline');
    return new Response(new Uint8Array(tgz), { status: 200, headers: { 'content-length': String(tgz.length) } });
  }) as unknown as typeof fetch;
  const rt2 = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: flaky, url: URL_, sha512: sha512Hex(tgz) });
  await assert.rejects(rt2.ensure(), (e: Error) => e.message === 'Download failed: offline');
  assert.equal(rt2.status().state, 'error');
  await rt2.ensure();
  assert.equal(rt2.status().state, 'ready');
  assert.equal(rt2.status().error, null);
});

test('a failing source or too many bytes ends the install within 2 s instead of hanging (Review Focus 1)', async () => {
  const within2s = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('hung')), 2000))]);
  const rt = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: fetchServing(tgz, { n: 0 }), url: URL_, sha512: sha512Hex(tgz) });
  const failing = new Readable({
    read() {
      this.push(tgz.subarray(0, 4096));
      this.destroy(new Error('connection reset'));
    },
  });
  await assert.rejects(within2s(rt.installFrom(failing, 'upload')), /Download failed: connection reset/);
  assert.equal(rt.busy(), false);
  const small = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: fetchServing(tgz, { n: 0 }, { noLength: true }), url: URL_, sha512: sha512Hex(tgz), maxBytes: 4096 });
  await assert.rejects(within2s(small.ensure()), /Larger than/);
  assert.equal(small.busy(), false);
});

test('a decompression bomb is stopped: written bytes and file count are capped', async () => {
  for (const opts of [{ maxWritten: 10 }, { maxEntries: 2 }]) {
    const data = freshDir();
    const rt = createJellyfinWeb({ dataDir: data, fetchImpl: fetchServing(tgz, { n: 0 }), url: URL_, sha512: sha512Hex(tgz), ...opts });
    await assert.rejects(rt.ensure(), /Not Jellyfin's 12\.4\.0 archive/);
    const root = path.join(data, 'jellyfin-web');
    assert.deepEqual(fs.existsSync(root) ? fs.readdirSync(root) : [], []);
  }
});

test('HTTP errors are reported', async () => {
  const rt = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: (async () => new Response('no', { status: 404 })) as unknown as typeof fetch, url: URL_, sha512: sha512Hex(tgz) });
  await assert.rejects(rt.ensure(), /Download failed \(HTTP 404\)/);
});

test('offline copy: checked the same way, one install at a time, a bad copy keeps the current install (Review Focus 2)', async () => {
  const gate0 = deferred();
  const slowFetch = (async () => {
    await gate0.promise;
    return new Response(new Uint8Array(tgz), { status: 200, headers: { 'content-length': String(tgz.length) } });
  }) as unknown as typeof fetch;
  const rt = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: slowFetch, url: URL_, sha512: sha512Hex(tgz) });
  const running = rt.ensure();
  assert.equal(rt.busy(), true);
  assert.equal(rt.status().state, 'downloading');
  assert.equal(rt.status().source, 'download');
  await assert.rejects(rt.installFrom(Readable.from([tgz]), 'file'), (e: any) => e.statusCode === 409);
  gate0.resolve();
  await running;
  assert.equal(rt.busy(), false);

  const freshCalls = { n: 0 };
  const fresh = createJellyfinWeb({ dataDir: freshDir(), fetchImpl: fetchServing(tgz, freshCalls), url: URL_, sha512: sha512Hex(tgz) });
  const gate = deferred();
  const p = fresh.installFrom(Readable.from((async function* () { await gate.promise; yield tgz; })()), 'file');
  assert.equal(fresh.status().state, 'downloading');
  assert.equal(fresh.status().source, 'file');
  const shared = fresh.ensure();
  gate.resolve();
  await Promise.all([p, shared]);
  assert.equal(freshCalls.n, 0);
  assert.equal(fresh.status().source, 'file');
  assert.ok(fresh.readyDir());
  await assert.rejects(fresh.installFrom(Readable.from([Buffer.from('not a tarball')]), 'upload'), /Not Jellyfin's 12\.4\.0 archive/);
  assert.equal(fresh.readyDir(), fresh.dir);
  assert.equal(fresh.status().state, 'ready');
  assert.match(fresh.status().error!, /Not Jellyfin's/);
  assert.ok(fs.existsSync(path.join(fresh.dir, 'index.html')));
  assert.deepEqual(fs.readdirSync(path.dirname(fresh.dir)), ['12.4.0']);
});

test('webEntryPath keeps only safe paths under jellyfin/jellyfin-web/', () => {
  assert.equal(webEntryPath('jellyfin/jellyfin-web/index.html'), 'index.html');
  assert.equal(webEntryPath('./jellyfin/jellyfin-web/assets/a.png'), 'assets/a.png');
  assert.equal(webEntryPath('jellyfin/jellyfin-web/a..b.js'), 'a..b.js');
  for (const bad of ['jellyfin/jellyfin', 'jellyfin/jellyfin-web/', 'jellyfin/jellyfin-web/../x', 'jellyfin/jellyfin-web/a/../../x',
    'jellyfin/jellyfin-web//etc/passwd', 'jellyfin/jellyfin-web/a\\b', 'jellyfin/jellyfin-web/a\0b', 'jellyfin/jellyfin-web/./x', 'other/jellyfin/jellyfin-web/x',
    'jellyfin/jellyfin-web/a.js:stream', 'jellyfin/jellyfin-web/C:/x', 'jellyfin/jellyfin-web/a\nb', 'jellyfin/jellyfin-web/a\x7fb'])
    assert.equal(webEntryPath(bad), null, JSON.stringify(bad));
});
