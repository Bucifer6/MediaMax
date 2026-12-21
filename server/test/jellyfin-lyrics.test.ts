/** Jellyfin apps: lyrics and HasLyrics. */
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { getItem } = await import('../src/services/items.ts');
const { saveEdit, setUserOffset } = await import('../src/services/lyrics.ts');
const { lyricDto, lyricsKnown, noteLyrics, _lyricsIdle } = await import('../src/services/jellyfin/lyrics.ts');
const { makeMusicFiles } = await import('./fixtures/jellyfin/musicFiles.ts');

const app = await buildApp();
after(() => app.close());

const f = await makeMusicFiles('jl');
const admin = await createUser({ username: 'jl-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'jl-user', password: 'pass1234', libraryIds: [f.lib] } as any);
await updateUser(viewer.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
const blockedTrack = f.track('Fifth');
db.run('UPDATE items SET genres = ? WHERE id = ?', '["Blockedtag"]', blockedTrack);
const tok = issueToken(viewer.id, { deviceId: 'jl-1', deviceName: 'TV', platform: 'androidtv' }).token;
const G = (id: string) => toGuid('item', id);
const get = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': tok } });
const post = (url: string, body: object) =>
  app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { 'x-emby-token': tok, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const albumOf = (id: string) => db.get<{ parent_id: string }>('SELECT parent_id FROM items WHERE id = ?', id)!.parent_id;
const item = getItem(admin, f.track('First'), false);

test('a sidecar .lrc: synced lines in ticks, HasLyrics true', async () => {
  const id = f.track('First');
  const l = (await get(`/Audio/${G(id)}/Lyrics`)).json();
  assert.equal(l.Metadata.IsSynced, true);
  assert.deepEqual(l.Lyrics, [{ Text: 'Hello', Start: 15_000_000, Cues: [] }, { Text: 'World', Start: 30_000_000, Cues: [] }]);
  await _lyricsIdle();
  const album = (await get(`/Items?ParentId=${G(albumOf(id))}`)).json();
  assert.equal(album.Items.find((i: any) => i.Id === G(id)).HasLyrics, true);
  for (const k of ['Metadata', 'Lyrics']) assert.ok(k in l, k); // LyricDto
  for (const k of ['Artist', 'Album', 'Title', 'Length', 'IsSynced', 'Offset']) assert.ok(k in l.Metadata, k); // LyricMetadata
  for (const k of ['Text', 'Start', 'Cues']) assert.ok(k in l.Lyrics[0], k); // LyricLine
});
test('no lyrics: 200 with an empty list and HasLyrics false (Review Focus 2)', async () => {
  const id = f.track('Fourth');
  const r = await get(`/Audio/${G(id)}/Lyrics`);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().Lyrics, []);
  assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, false);
});
test('embedded lyrics: false at first, true after the background check; LRCLIB is never asked', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => { throw new Error('no network in this test'); });
  try {
    const id = f.track('Third');
    db.run('DELETE FROM jellyfin_lyrics WHERE item_id = ?', id); // test 1's album listing already queued a check for it
    assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, false);
    await _lyricsIdle();
    assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, true);
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally { fetchMock.mock.restore(); }
});
test('lyrics found on LRCLIB keep HasLyrics after a week (the local check cannot see them)', async () => {
  const id = f.track('Fifth');
  noteLyrics(id, true, 'lrclib');
  db.run("UPDATE jellyfin_lyrics SET checked_at = '2000-01-01T00:00:00Z' WHERE item_id = ?", id);
  assert.equal(lyricsKnown([id]).get(id), true);
  await _lyricsIdle();
  assert.equal(lyricsKnown([id]).get(id), true);
});
test("an admin's edit counts at once; a user offset moves lines earlier", async () => {
  const id = f.track('Fourth');
  saveEdit(id, { lrc: '[00:02.00]Edited' }, admin.id);
  assert.equal((await get(`/Items/${G(id)}`)).json().HasLyrics, true);
  setUserOffset(viewer.id, id, 500);
  assert.equal((await get(`/Audio/${G(id)}/Lyrics`)).json().Lyrics[0].Start, 15_000_000);
});
test('word timing becomes cues', () => {
  const dto = lyricDto({ itemId: 'x', synced: true, source: 'lrc', lines: [{ startMs: 1000, endMs: 3000, text: 'la la', words: [{ startMs: 1000, text: 'la' }, { startMs: 2000, text: 'la' }] }] } as any, item);
  assert.deepEqual(dto.Lyrics[0].Cues, [{ Position: 0, EndPosition: 2, Start: 10_000_000, End: 20_000_000 }, { Position: 3, EndPosition: 5, Start: 20_000_000, End: 30_000_000 }]);
});
test("Vibe rules and editing: a hidden song is 404; changes say Manage this in Vibe", async () => {
  assert.equal((await get(`/Audio/${G(f.hidden)}/Lyrics`)).statusCode, 404);
  assert.equal((await get(`/Audio/${G(blockedTrack)}/Lyrics`)).statusCode, 404);
  const r = await post(`/Audio/${G(f.track('First'))}/Lyrics?fileName=x.lrc`, {});
  assert.equal(r.statusCode, 403); assert.equal(r.json().Message, 'Manage this in Vibe: /music');
});
