// GET /music/playlists/track-ids: the person's own music playlists (Liked Songs and generated ones too) with the
// songs they may hear in playlist order; other people's private playlists and libraries they can't access stay out.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { createContainer } = await import('../src/services/items.ts');
const { publishGenerated } = await import('../src/services/music/publish.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
for (const id of ['pti-open', 'pti-closed']) db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', now);
const mk = (id: string, lib: string, type: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: lib, type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
for (const t of ['a', 'b', 'c', 'd']) mk(`pti-${t}`, 'pti-open', 'track');
mk('pti-x', 'pti-closed', 'track');

const app = await buildApp();
after(() => app.close());
const user = await createUser({ username: 'pti-user', password: 'pass1234', libraryIds: ['pti-open'] });
const other = await createUser({ username: 'pti-other', password: 'pass1234' });
const H = { authorization: `Bearer ${issueToken(user.id, { deviceId: 'pti', deviceName: 'test', platform: 'web' }).token}` };
const get = () => app.inject({ method: 'GET', url: '/api/v1/music/playlists/track-ids', headers: H });

test('own playlists and generated ones, ordered, only tracks they may access; others\' private lists absent', async () => {
  const one = createContainer('playlist', 'Road trip', user.id, ['pti-c', 'pti-a', 'pti-x', 'pti-b']);
  const two = createContainer('playlist', 'Morning', user.id, ['pti-d']);
  const gen = publishGenerated(user.id, 'on-repeat', ['pti-b', 'pti-d', 'pti-x']);
  createContainer('playlist', 'Secret', other.id, ['pti-a']);

  const res = await get();
  assert.equal(res.statusCode, 200);
  const list = res.json() as { id: string; type: string; title: string; trackIds: string[] }[];
  assert.equal(list.length, 3);
  const by = new Map(list.map((p) => [p.id, p]));
  assert.deepEqual(by.get(one)!.trackIds, ['pti-c', 'pti-a', 'pti-b'], 'playlist order, the closed library\'s song left out');
  assert.deepEqual(by.get(two)!.trackIds, ['pti-d']);
  assert.deepEqual(by.get(gen)!.trackIds, ['pti-b', 'pti-d']);
  assert.ok(list.every((p) => p.type === 'playlist'));
  assert.equal(by.get(one)!.title, 'Road trip');
});

test('a video playlist is not listed', async () => {
  mk('pti-movie', 'pti-open', 'movie');
  const films = createContainer('playlist', 'Films', user.id, ['pti-movie']);
  const list = (await get()).json() as { id: string }[];
  assert.ok(!list.some((p) => p.id === films));
});
