/** Jellyfin apps: artwork. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { itemDto } = await import('../src/services/jellyfin/dto/item.ts');
const { registerImage } = await import('../src/services/images.ts');
const { getItem } = await import('../src/services/items.ts');
const { config } = await import('../src/config.ts');

const app = await buildApp();
after(() => app.close());

const dir = fs.mkdtempSync(path.join(config.dataDir, 'jf-img-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const png = (name: string, extra: number) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, Buffer.concat([PNG, Buffer.alloc(extra)]));
  return registerImage(f)!;
};

const now = new Date().toISOString();
const admin = await createUser({ username: 'img-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
for (const [id, name, type] of [['il', 'Movies', 'movies'], ['ix', 'Secret', 'movies'], ['is', 'Shows', 'shows']] as const) {
  db.insert('libraries', { id, name, type, paths: '[]', created_at: now });
}
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
item('im1', { library_id: 'il', type: 'movie', title: 'Pic', poster: png('p.png', 1), backdrop: png('b.png', 2), logo: png('l.png', 3) });
item('imx', { library_id: 'ix', type: 'movie', title: 'Hidden', poster: png('hp.png', 4) });
item('ishow', { library_id: 'is', type: 'show', title: 'Show', poster: png('sp.png', 5), backdrop: png('sb.png', 6) });
item('iseas', { library_id: 'is', type: 'season', title: 'S1', parent_id: 'ishow' });
item('iep', { library_id: 'is', type: 'episode', title: 'E1', parent_id: 'iseas', grandparent_id: 'ishow', idx: 1, parent_idx: 1 });
const user = await createUser({ username: 'img-user', password: 'pass1234', libraryIds: ['il', 'is'] } as any);
const tok = issueToken(user.id, { deviceId: 'img-1', deviceName: 'TV', platform: 'androidtv' }).token;
const authed = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': tok } });
const anon = (url: string) => app.inject({ url: `/jellyfin${url}` });
const dto = (id: string) => itemDto(getItem(admin, id, false)) as any;

test('a valid tag serves the image with no sign-in, cached for a week', async () => {
  const tag = dto('im1').ImageTags.Primary;
  const r = await anon(`/Items/${toGuid('item', 'im1')}/Images/Primary?tag=${tag}`);
  assert.equal(r.statusCode, 200);
  assert.match(String(r.headers['content-type']), /image\/png/);
  assert.equal(r.headers['cache-control'], 'public, max-age=604800');
  assert.ok(r.rawPayload.subarray(0, 4).equals(PNG.subarray(0, 4)));
});

test('a tampered tag is 404', async () => {
  const tag = dto('im1').ImageTags.Primary as string;
  const bad = `${tag.split('.')[0]}.${'0'.repeat(tag.split('.')[1].length)}`;
  assert.equal((await anon(`/Items/${toGuid('item', 'im1')}/Images/Primary?tag=${bad}`)).statusCode, 404);
  assert.equal((await authed(`/Items/${toGuid('item', 'im1')}/Images/Primary?tag=nonsense`)).statusCode, 200);
});

test('no tag and no auth is 404', async () => {
  assert.equal((await anon(`/Items/${toGuid('item', 'im1')}/Images/Primary`)).statusCode, 404);
});

test('no tag with auth: a hidden item is 404, a visible one is served', async () => {
  assert.equal((await authed(`/Items/${toGuid('item', 'imx')}/Images/Primary`)).statusCode, 404);
  assert.equal((await authed(`/Items/${toGuid('item', 'nonsense')}/Images/Primary`)).statusCode, 404);
  for (const t of ['Primary', 'Logo', 'Thumb', 'Backdrop/0', 'backdrop']) {
    const id = toGuid('item', 'im1');
    const r = await authed(`/Items/${id}/Images/${t}`);
    assert.equal(r.statusCode, 200, t);
  }
  assert.equal((await authed(`/Items/${toGuid('item', 'im1')}/Images/Backdrop/1`)).statusCode, 404);
  assert.equal((await authed(`/Items/${toGuid('item', 'im1')}/Images/Banner`)).statusCode, 404);
});

test('an episode asks the series for its backdrop; the tag decides, not the item in the path', async () => {
  const e = dto('iep');
  assert.equal(e.ParentBackdropItemId, toGuid('item', 'ishow'));
  const r = await anon(`/Items/${e.ParentBackdropItemId}/Images/Backdrop/0?tag=${e.ParentBackdropImageTags[0]}`);
  assert.equal(r.statusCode, 200);
  // The same tag works under any item GUID, even one the caller can't see.
  assert.equal((await anon(`/Items/${toGuid('item', 'imx')}/Images/Backdrop/0?tag=${e.ParentBackdropImageTags[0]}`)).statusCode, 200);
});

test('maxWidth, width and fillWidth are accepted; the original is used when absent', async () => {
  const tag = dto('im1').ImageTags.Primary;
  for (const q of ['maxWidth=1', 'width=1', 'fillWidth=1']) {
    const r = await anon(`/Items/${toGuid('item', 'im1')}/Images/Primary?tag=${tag}&${q}`);
    assert.equal(r.statusCode, 200, q);
  }
});

test('artwork by signed tag is public; by the caller’s token it is private', async () => {
  const img = `/Items/${toGuid('item', 'im1')}/Images/Primary`;
  const tag = (await authed(`/Items/${toGuid('item', 'im1')}`)).json().ImageTags.Primary;
  assert.equal((await anon(`${img}?tag=${tag}`)).headers['cache-control'], 'public, max-age=604800');
  assert.equal((await authed(img)).headers['cache-control'], 'private, max-age=604800');
  assert.equal((await authed(`${img}?tag=nonsense`)).headers['cache-control'], 'private, max-age=604800'); // the token fallback of the existing test
});
