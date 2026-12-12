// Library folders: two libraries of the same kind of files can't share a folder (their scans would take each other's files).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MEDIAMAX_NO_WATCH = '1';
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const admin = await createUser({ username: 'lfadmin', password: 'pw-123456', isAdmin: true });
const tok = issueToken(admin.id, { deviceId: 'lf-a', deviceName: 'test', platform: 'web' }).token;
const app = await buildApp();
after(() => app.close());
const headers = { authorization: `Bearer ${tok}` };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-lf-'));
const dir = (...p: string[]) => { const d = path.join(root, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const create = (name: string, type: string, paths: string[]) =>
  app.inject({ method: 'POST', url: '/api/v1/libraries', headers, payload: { name, type, paths, fetchMetadata: false } });
const edit = (id: string, body: object) => app.inject({ method: 'PATCH', url: `/api/v1/libraries/${id}`, headers, payload: body });

test('a folder that is the same as, inside or around another library of the same kind is refused', async () => {
  const movies = dir('Media', 'Movies');
  const kids = dir('Media', 'Movies', 'Kids');
  const a = await create('Films', 'movies', [movies]);
  assert.equal(a.statusCode, 200, a.body);

  for (const [type, paths] of [['movies', [movies]], ['shows', [kids]], ['videos', [dir('Media')]]] as const) {
    const r = await create('Other', type, [...paths]);
    assert.equal(r.statusCode, 400, `${type} ${paths}: ${r.body}`);
    assert.match(r.json().message, /"Films"/);
  }
  // A sibling folder, a folder whose name only starts the same, and a library of other files are fine.
  assert.equal((await create('Series', 'shows', [dir('Media', 'Shows')])).statusCode, 200);
  assert.equal((await create('Films 2', 'movies', [dir('Media', 'Movies2')])).statusCode, 200);
  const music = await create('Music', 'music', [dir('Media')]);
  assert.equal(music.statusCode, 200, 'audio files only: a music library above the films takes none of their files');
  assert.equal((await create('Audiobooks', 'audiobooks', [dir('Media', 'Books')])).statusCode, 400, 'inside the music folder');
  assert.equal((await create('Photos', 'photos', [movies])).statusCode, 200);

  // Editing: a new folder is checked; folders the library already had are not, so an overlapping library can still be renamed.
  const shows = (await create('TV', 'shows', [dir('Elsewhere', 'TV')])).json();
  assert.equal((await edit(shows.id, { paths: [dir('Elsewhere', 'TV'), kids] })).statusCode, 400);
  db.run("INSERT INTO libraries (id, name, type, paths, created_at) VALUES ('lf-old', 'Kids', 'movies', ?, '2026-01-01')", JSON.stringify([kids]));
  assert.equal((await edit('lf-old', { name: 'Kids films', paths: [kids] })).statusCode, 200);
  assert.equal((await edit('lf-old', { paths: [kids, dir('Elsewhere', 'More films')] })).statusCode, 200);
});
