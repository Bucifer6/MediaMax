// Damaged tracks: listeners report, admins list (plus files the scanner could not read), dismiss and delete. A delete
// removes the files (only inside the library's folders), the track, and its album and artist once they are empty.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
after(() => app.close());
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-damaged-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const admin = await createUser({ username: 'dm-admin', password: 'pass1234', isAdmin: true });
const viewer = await createUser({ username: 'dm-viewer', password: 'pass1234' });
const tok = (id: string, d: string) => issueToken(id, { deviceId: d, deviceName: 'test', platform: 'web' }).token;
const A = { authorization: `Bearer ${tok(admin.id, 'dm-a')}` };
const V = { authorization: `Bearer ${tok(viewer.id, 'dm-v')}` };
const now = new Date().toISOString();

const root = path.join(dir, 'music');
fs.mkdirSync(root);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'dm-lib', 'Music', 'music', JSON.stringify([root]), now);
db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', 'dm-ar', 'dm-lib', 'artist', 'Artist', 'Artist', now, now);
db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 'dm-al', 'dm-lib', 'album', 'Album', 'Album', 'dm-ar', now, now);
const track = (n: number, file: string, opts: { size?: number; probed?: boolean } = {}) => {
  db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', `dm-t${n}`, 'dm-lib', 'track', `Song ${n}`, `Song ${n}`, 'dm-al', 'dm-ar', now, now);
  db.run('INSERT INTO media (id, item_id, path, size, probed_at, audio, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `dm-m${n}`, `dm-t${n}`, file, opts.size ?? 100, opts.probed === false ? null : now, opts.probed === false ? '[]' : '[{"codec":"flac"}]', 1);
};
const f1 = path.join(root, '1.flac');
const f2 = path.join(root, '2.flac');
fs.writeFileSync(f1, 'x');
fs.writeFileSync(f2, 'x');
track(1, f1);
track(2, f2);
track(3, path.join(dir, 'elsewhere.flac')); // outside the library's folders
track(4, path.join(root, 'empty.flac'), { size: 0, probed: false });

const post = (url: string, h: Record<string, string>, body: unknown = {}) => app.inject({ method: 'POST', url: `/api/v1${url}`, headers: h, payload: body as object });
const get = (url: string, h: Record<string, string>) => app.inject({ url: `/api/v1${url}`, headers: h });

test('a listener reports a damaged track; only admins see the list, with the files', async () => {
  assert.equal((await post('/items/dm-t1/damaged', V, { reason: 'stutters', note: 'crackles at 1:20' })).statusCode, 200);
  assert.deepEqual((await get('/items/dm-t1/damaged', V)).json(), { reported: true, reason: 'stutters' });
  assert.equal((await post('/items/dm-al/damaged', V, {})).statusCode, 400, 'an album is reported track by track');
  assert.equal((await get('/damaged', V)).statusCode, 403);
  const list = (await get('/damaged', A)).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].item.id, 'dm-t1');
  assert.equal(list[0].reason, 'stutters');
  assert.equal(list[0].note, 'crackles at 1:20');
  assert.equal(list[0].reportedBy, viewer.displayName);
  assert.deepEqual(list[0].files.map((f: { path: string }) => f.path), [f1]);
  // One tap (no reason) is kept as "reported".
  await post('/items/dm-t1/damaged', V, {});
  assert.equal((await get('/items/dm-t1/damaged', V)).json().reason, 'reported');
  // A bad reason becomes "other"; reporting again replaces the reason.
  await post('/items/dm-t1/damaged', V, { reason: 'nonsense' });
  assert.equal((await get('/items/dm-t1/damaged', V)).json().reason, 'other');
});

test('pressing Report again cancels it: only the reporter (or an admin) can', async () => {
  const del = (url: string, h: Record<string, string>) => app.inject({ method: 'DELETE', url: `/api/v1${url}`, headers: h });
  await post('/items/dm-t2/damaged', V, {});
  assert.equal((await get('/items/dm-t2/damaged', A)).json().reported, false, 'lit only for who reported it');
  assert.equal((await del('/items/dm-t2/damaged', V)).json().removed, true);
  assert.deepEqual((await get('/items/dm-t2/damaged', V)).json(), { reported: false, reason: null });
  const other = await createUser({ username: 'dm-other', password: 'pass1234' });
  const O = { authorization: `Bearer ${tok(other.id, 'dm-o')}` };
  await post('/items/dm-t2/damaged', V, {});
  assert.equal((await del('/items/dm-t2/damaged', O)).json().removed, false, "someone else's report stays");
  // Reporting it too doesn't take the report over (which would let the second person cancel or reword it).
  assert.equal((await post('/items/dm-t2/damaged', O, { reason: 'other', note: 'mine now' })).statusCode, 200);
  assert.equal((await del('/items/dm-t2/damaged', O)).json().removed, false, 'still the first reporter’s');
  const kept = (await get('/damaged', A)).json().find((r: { item: { id: string } }) => r.item.id === 'dm-t2');
  assert.equal(kept.reportedBy, viewer.displayName);
  assert.equal(kept.note, null);
  assert.equal((await del('/items/dm-t2/damaged', A)).json().removed, true, 'an admin may cancel any');
});

test('find unreadable files adds tracks the scanner could not read', async () => {
  assert.equal((await post('/damaged/scan', V)).statusCode, 403);
  assert.equal((await post('/damaged/scan', A)).json().added, 1);
  const list = (await get('/damaged', A)).json();
  assert.ok(list.some((r: { item: { id: string }; reason: string; reportedBy: string | null }) => r.item.id === 'dm-t4' && r.reason === 'unreadable' && r.reportedBy === null));
  assert.equal((await post('/damaged/scan', A)).json().added, 0, 'not twice');
});

test('dismiss takes a track off the list without touching it', async () => {
  await post('/items/dm-t2/damaged', V, { reason: 'skips' });
  assert.equal((await post('/damaged/dismiss', A, { itemIds: ['dm-t2'] })).statusCode, 200);
  assert.ok(!(await get('/damaged', A)).json().some((r: { item: { id: string } }) => r.item.id === 'dm-t2'));
  assert.ok(fs.existsSync(f2));
});

test('delete removes listed files and tracks only; never files outside the library or unlisted tracks', async () => {
  await post('/items/dm-t3/damaged', V, { reason: 'wont-play' });
  assert.equal((await post('/damaged/delete', V, { itemIds: ['dm-t1'] })).statusCode, 403);
  const r = (await post('/damaged/delete', A, { itemIds: ['dm-t1', 'dm-t2', 'dm-t3', 'dm-t4'] })).json();
  assert.deepEqual(r.deleted.sort(), ['dm-t1', 'dm-t4'], 'listed tracks inside the library (a missing file counts as gone)');
  assert.deepEqual(r.failed.map((f: { itemId: string }) => f.itemId).sort(), ['dm-t2', 'dm-t3']);
  assert.match(r.failed.find((f: { itemId: string }) => f.itemId === 'dm-t3').error, /outside the library/);
  assert.ok(!fs.existsSync(f1), 'the file is gone');
  assert.ok(fs.existsSync(f2), 'an unlisted track is kept');
  assert.equal(db.get('SELECT 1 x FROM items WHERE id = ?', 'dm-t1'), undefined);
  assert.ok(db.get('SELECT 1 x FROM items WHERE id = ?', 'dm-al'), 'the album still has tracks');
  // Its report went with it; the outside one stays listed.
  assert.deepEqual((await get('/damaged', A)).json().map((x: { item: { id: string } }) => x.item.id), ['dm-t3']);
  // The album and artist go once they are empty.
  db.run('DELETE FROM items WHERE id IN (?, ?)', 'dm-t2', 'dm-t3');
  track(5, path.join(root, '5.flac'));
  await post('/items/dm-t5/damaged', V, {});
  assert.deepEqual((await post('/damaged/delete', A, { itemIds: ['dm-t5'] })).json().deleted, ['dm-t5']);
  assert.equal(db.get('SELECT 1 x FROM items WHERE id = ?', 'dm-al'), undefined);
  assert.equal(db.get('SELECT 1 x FROM items WHERE id = ?', 'dm-ar'), undefined);
});
