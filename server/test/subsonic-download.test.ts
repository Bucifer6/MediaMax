// Subsonic download (offline sync) honours "Allow downloads", like the web download; stream keeps working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-'));
const file = path.join(dir, 'song.mp3');
fs.writeFileSync(file, Buffer.alloc(4096, 1));
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'sd-lib', 'Music', 'music', JSON.stringify([dir]), now);
const mk = (id: string, type: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: 'sd-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
mk('sd-artist', 'artist');
mk('sd-album', 'album', { parent_id: 'sd-artist' });
mk('sd-track', 'track', { parent_id: 'sd-album', grandparent_id: 'sd-artist' });
db.insert('media', { id: 'sd-media', item_id: 'sd-track', path: file, container: 'mp3' });

const app = await buildApp();
const sub = (user: string, method: string) => app.inject({ method: 'GET', url: `/rest/${method}?u=${user}&p=pass1234&f=json&v=1.16.1&c=test&id=sd-track` });

test('Subsonic download is refused (error 50) without "Allow downloads"; stream still plays', async () => {
  await createUser({ username: 'sd-no', password: 'pass1234', allowDownloads: false });
  const body = (await sub('sd-no', 'download.view')).json()['subsonic-response'];
  assert.equal(body.status, 'failed');
  assert.equal(body.error.code, 50);
  const user = (await sub('sd-no', 'getUser.view')).json()['subsonic-response'];
  assert.equal(user.user.downloadRole, false);
  const s = await sub('sd-no', 'stream.view');
  assert.equal(s.statusCode, 200);
  assert.equal(s.rawPayload.length, 4096);
});

test('Subsonic download works with "Allow downloads"', async () => {
  await createUser({ username: 'sd-yes', password: 'pass1234', allowDownloads: true });
  const res = await sub('sd-yes', 'download.view');
  assert.equal(res.statusCode, 200);
  assert.equal(res.rawPayload.length, 4096);
});
