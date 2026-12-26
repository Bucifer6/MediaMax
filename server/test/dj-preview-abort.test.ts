// A DJ transition preview stops rendering when the listener goes away, and a finished one still arrives.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const now = new Date().toISOString();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpa-'));
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'dpa-lib', 'Music', 'music', '[]', now);
for (const id of ['dpa-a', 'dpa-b']) {
  db.insert('items', { id, library_id: 'dpa-lib', type: 'track', title: id, sort_title: id, added_at: now, updated_at: now });
  db.insert('media', { id: `${id}-m`, item_id: id, path: path.join(dir, `${id}.flac`) });
}
const user = await createUser({ username: 'dpa-user', password: 'pw-123456' });
const auth = `Bearer ${issueToken(user.id, { deviceId: 'dpa', deviceName: 'test', platform: 'web' }).token}`;
// A stand-in ffmpeg: a render (MP3 out) notes its process id, then hangs (`delay` says "long") or writes the file;
// anything else (decoding for analysis) fails at once.
const pidFile = path.join(dir, 'pid');
const delayFile = path.join(dir, 'delay');
const outFile = path.join(dir, 'out');
const fake = path.join(dir, 'ffmpeg.sh');
fs.writeFileSync(fake, `#!/bin/sh\nfor a; do last="$a"; done\ncase "$last" in *.mp3) echo "$last" > ${outFile}; echo $$ > ${pidFile}; [ "$(cat ${delayFile})" = long ] && exec sleep 20; sleep 0.3; printf mp3 > "$last";; *) exit 1;; esac\n`, { mode: 0o755 });
const real = config.ffmpeg;
config.ffmpeg = fake;
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
after(async () => {
  config.ffmpeg = real;
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/v1/dj/transition-preview?from=dpa-a&to=dpa-b`;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (ok: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (ok()) return true;
  return ok();
};

test('a listener who goes away stops the render', { skip: process.platform === 'win32' && 'shell script ffmpeg' }, async () => {
  fs.writeFileSync(delayFile, 'long');
  const ctrl = new AbortController();
  const req = fetch(url, { headers: { authorization: auth }, signal: ctrl.signal }).catch(() => null);
  assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== '', 5000), 'render started');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(alive(pid));
  ctrl.abort();
  await req;
  assert.ok(await until(() => !alive(pid), 3000), 'ffmpeg stopped');
  // A skip is not a server fault: no error line for it.
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!recentLogLines(50).some((l) => l.includes('[ERROR]') && l.includes('transition-preview')), 'no error logged');
});

test('a preview that finishes still arrives', { skip: process.platform === 'win32' && 'shell script ffmpeg' }, async () => {
  fs.writeFileSync(delayFile, 'short');
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { headers: { authorization: auth } });
    assert.equal(res.status, 200, 'its place was freed');
    assert.equal(await res.text(), 'mp3');
    // Rendered in a folder of its own under the cache, gone afterwards.
    const out = fs.readFileSync(outFile, 'utf8').trim();
    assert.equal(path.dirname(path.dirname(out)), config.cacheDir);
    assert.ok(await until(() => !fs.existsSync(path.dirname(out)), 2000));
  }
});
