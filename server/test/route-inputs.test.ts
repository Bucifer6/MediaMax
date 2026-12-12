// Request bodies of the wrong type are a 400, not a server error; an unknown task is a 404, not "started"; DJ transition
// previews render a few at a time.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ri-lib', 'Music', 'music', '[]', now);
db.insert('items', { id: 'ri-track', library_id: 'ri-lib', type: 'track', title: 'Song', sort_title: 'song', added_at: now, updated_at: now });

const admin = await createUser({ username: 'ri-admin', password: 'pw-123456', isAdmin: true });
const user = await createUser({ username: 'ri-user', password: 'pw-123456' });
const A = { authorization: `Bearer ${issueToken(admin.id, { deviceId: 'ri-a', deviceName: 'test', platform: 'web' }).token}` };
const U = { authorization: `Bearer ${issueToken(user.id, { deviceId: 'ri-u', deviceName: 'test', platform: 'web' }).token}` };
const app = await buildApp();
after(() => app.close());
const call = (method: 'POST' | 'PUT', url: string, headers: Record<string, string>, payload: unknown) => app.inject({ method, url: `/api/v1${url}`, headers, payload: payload as object });

test('running an unknown task is a 404; a known one still starts', async () => {
  assert.equal((await call('POST', '/tasks/no-such-task/run', A, {})).statusCode, 404);
  const tasks = (await app.inject({ url: '/api/v1/tasks', headers: A })).json() as { id: string }[];
  assert.ok(tasks.some((t) => t.id === 'cleanup'));
  assert.equal((await call('POST', '/tasks/cleanup/run', A, {})).statusCode, 200);
});

test('smart lists: a title or overview that is not text is a 400', async () => {
  const filter = { match: 'all', rules: [{ field: 'type', op: 'is', value: 'track' }], sort: 'title', order: 'asc', limit: null };
  assert.equal((await call('POST', '/smart', U, { kind: 'playlist', title: 5, filter })).statusCode, 400);
  assert.equal((await call('POST', '/smart', U, { kind: 'playlist', title: 'Songs', overview: { text: 'x' }, filter })).statusCode, 400);
  const made = await call('POST', '/smart', U, { kind: 'playlist', title: 'Songs', filter });
  assert.equal(made.statusCode, 200, made.body);
  const id = made.json().id;
  assert.equal((await call('PUT', `/smart/${id}`, U, { title: 5 })).statusCode, 400);
  assert.equal((await call('PUT', `/smart/${id}`, U, { overview: { text: 'x' } })).statusCode, 400);
  assert.equal((await call('PUT', `/smart/${id}`, U, { overview: 42 })).statusCode, 400);
  const ok = await call('PUT', `/smart/${id}`, U, { title: 'The Best Songs', overview: 'Mine' });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().overview, 'Mine');
  // Renamed lists sort like new ones ("The" left out).
  assert.equal(db.get<{ sort_title: string }>('SELECT sort_title FROM items WHERE id = ?', id)!.sort_title, 'best songs');
  assert.equal((await call('PUT', `/smart/${id}`, U, { overview: null })).json().overview, null);
});

test('DJ: history, genres, seed and prompt of the wrong type are a 400', async () => {
  for (const body of [{ history: [{ id: 'x' }] }, { history: [5] }, { genres: [1] }, { seedItemId: { id: 'x' } }]) {
    assert.equal((await call('POST', '/dj/mix', U, body)).statusCode, 400, JSON.stringify(body));
  }
  for (const url of ['/dj/session', '/dj/session/x/more', '/dj/session/x/switch']) {
    assert.equal((await call('POST', url, U, { history: [{ id: 'x' }] })).statusCode, 400, url);
  }
  updateSettings({ aiDj: { ...getSettings().aiDj, enabled: true } });
  assert.equal((await call('POST', '/dj/host', U, { nextItemId: 'ri-track', prompt: 42 })).statusCode, 400);
  assert.equal((await call('POST', '/dj/host', U, { nextItemId: { id: 'ri-track' } })).statusCode, 400);
  assert.equal((await call('POST', '/dj/host', U, { nextItemId: 'ri-track', previousItemId: 7 })).statusCode, 400);
  assert.equal((await call('POST', '/dj/break', U, { nextItemId: 'ri-track', mode: 'radio', previousItemId: {} })).statusCode, 400);
  assert.equal((await call('POST', '/dj/host', U, { nextItemId: 'ri-track', prompt: 'hello' })).statusCode, 200);
});

test('DJ transition previews: two render at once, a third is asked to retry', { skip: process.platform === 'win32' && 'shell script ffmpeg' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-'));
  for (const id of ['ri-a', 'ri-b']) {
    db.insert('items', { id, library_id: 'ri-lib', type: 'track', title: id, sort_title: id, added_at: now, updated_at: now });
    db.insert('media', { id: `${id}-m`, item_id: id, path: path.join(dir, `${id}.flac`) });
  }
  // A stand-in ffmpeg: a render (MP3 out) takes a moment; anything else (decoding for analysis) fails at once.
  const fake = path.join(dir, 'ffmpeg.sh');
  fs.writeFileSync(fake, '#!/bin/sh\nfor a; do last="$a"; done\ncase "$last" in *.mp3) sleep 0.5; printf mp3 > "$last";; *) exit 1;; esac\n', { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  t.after(() => (config.ffmpeg = real));
  const preview = () => app.inject({ url: '/api/v1/dj/transition-preview?from=ri-a&to=ri-b', headers: U });
  const res = await Promise.all([preview(), preview(), preview()]);
  assert.deepEqual(res.map((r) => r.statusCode).sort(), [200, 200, 503]);
  assert.equal(res.find((r) => r.statusCode === 503)!.headers['retry-after'], '5');
  assert.equal((await preview()).statusCode, 200, 'free again once they finish');
});
