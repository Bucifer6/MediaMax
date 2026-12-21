/** Jellyfin apps: users list, saved user configuration and display preferences. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, deleteUser } = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
await import('../src/routes/jellyfin/users.ts');
await import('../src/routes/jellyfin/browse.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'pf-admin', password: 'pass1234', isAdmin: true });
const viewer = await createUser({ username: 'pf-viewer', password: 'pass1234' });
const other = await createUser({ username: 'pf-other', password: 'pass1234' });
const third = await createUser({ username: 'pf-third', password: 'pass1234' });
const kidProfile = await createProfile(viewer, viewer.id, { displayName: 'Kid' });
setJellyfinEnabled(true, admin);

const HDR = 'MediaBrowser Client="Jellyfin Web", Device="Chrome", DeviceId="pf-1", Version="12.4.0"';
async function tokenFor(name: string): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/jellyfin/Users/AuthenticateByName', remoteAddress: '192.168.1.50', headers: { authorization: HDR }, payload: { Username: name, Pw: 'pass1234' } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().AccessToken;
}
const tok = await tokenFor('pf-viewer');
const otherTok = await tokenFor('pf-other');
const adminTok = await tokenFor('pf-admin');
const thirdTok = await tokenFor('pf-third');
const get = (url: string, t = tok) => app.inject({ url: '/jellyfin' + url, headers: { 'x-emby-token': t } });
const post = (url: string, payload: unknown, t = tok) => app.inject({ method: 'POST', url: '/jellyfin' + url, headers: { 'x-emby-token': t }, payload: payload as any });

test('display preferences round-trip per user, id and client', async () => {
  assert.deepEqual((await get('/DisplayPreferences/usersettings?client=emby')).json().CustomPrefs, {});
  assert.equal((await post('/DisplayPreferences/usersettings?client=emby', { CustomPrefs: { homesection0: 'resume', 'landing-x': 'suggestions' }, SortBy: 'SortName', SortOrder: 'Descending' })).statusCode, 204);
  const p = (await get('/DisplayPreferences/usersettings?client=emby')).json();
  assert.deepEqual(p.CustomPrefs, { homesection0: 'resume', 'landing-x': 'suggestions' });
  assert.equal(p.SortOrder, 'Descending');
  assert.equal(p.Id, 'usersettings');
  assert.deepEqual((await get('/DisplayPreferences/usersettings?client=other')).json().CustomPrefs, {});
  assert.deepEqual((await get('/DisplayPreferences/usersettings?client=emby', otherTok)).json().CustomPrefs, {});
});
test('odd preference bodies: bad fields dropped, too large or not an object → 400 (Review Focus 5)', async () => {
  await post('/DisplayPreferences/x?client=emby', { CustomPrefs: { a: 5, b: { c: 1 }, d: null, e: 'ok' }, SortOrder: 'Sideways', PrimaryImageHeight: 'big' });
  const p = (await get('/DisplayPreferences/x?client=emby')).json();
  assert.deepEqual(p.CustomPrefs, { d: null, e: 'ok' });
  assert.equal(p.SortOrder, 'Ascending');
  assert.equal(p.PrimaryImageHeight, 250);
  assert.equal((await post('/DisplayPreferences/x?client=emby', { CustomPrefs: { big: 'x'.repeat(70_000) } })).statusCode, 400);
  assert.equal((await post('/DisplayPreferences/x?client=emby', [1, 2])).statusCode, 400);
  assert.equal((await post(`/DisplayPreferences/x?client=emby&userId=${toGuid('user', other.id)}`, {})).statusCode, 403);
});
test('user configuration is kept and shows in UserDto', async () => {
  assert.equal((await post(`/Users/Configuration?userId=${toGuid('user', viewer.id)}`, { SubtitleMode: 'Always', EnableNextEpisodeAutoPlay: false, OrderedViews: ['a', 5], Bogus: 1 })).statusCode, 204);
  const cfg = (await get('/Users/Me')).json().Configuration;
  assert.equal(cfg.SubtitleMode, 'Always');
  assert.equal(cfg.EnableNextEpisodeAutoPlay, false);
  assert.deepEqual(cfg.OrderedViews, ['a']);
  assert.ok(!('Bogus' in cfg));
  await post('/Users/Configuration', { SubtitleMode: 'Nonsense' });
  assert.equal((await get('/Users/Me')).json().Configuration.SubtitleMode, 'Always');
  assert.equal((await post(`/Users/${toGuid('user', other.id)}/Configuration`, {})).statusCode, 403);
});
test('GET /Users: self for non-admins, main accounts for admins, never profiles (Review Focus 4)', async () => {
  assert.deepEqual((await get('/Users')).json().map((u: any) => u.Id), [toGuid('user', viewer.id)]);
  const all = (await get('/Users', adminTok)).json().map((u: any) => u.Id);
  assert.ok(all.includes(toGuid('user', viewer.id)) && all.includes(toGuid('user', admin.id)));
  assert.ok(!all.includes(toGuid('user', kidProfile.id)));
  assert.equal((await get(`/Users/${toGuid('user', viewer.id)}`, adminTok)).json().Name, viewer.username);
  assert.equal((await get(`/Users/${toGuid('user', admin.id)}`)).statusCode, 404);
  assert.equal((await get(`/Users/${toGuid('user', kidProfile.id)}`, adminTok)).statusCode, 404);
});
test('grouping options, password and avatar changes', async () => {
  assert.deepEqual((await get(`/Users/${toGuid('user', viewer.id)}/GroupingOptions`)).json(), []);
  assert.deepEqual((await get('/UserViews/GroupingOptions')).json(), []);
  const r = await post('/Users/Password', { CurrentPw: 'pass1234', NewPw: 'x' });
  assert.equal(r.statusCode, 403);
  assert.equal(r.json().Message, 'Manage this in Vibe: /settings');
  assert.equal((await post(`/Users/${toGuid('user', viewer.id)}/Password`, {})).statusCode, 403);
  assert.equal((await post('/UserImage', {})).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url: '/jellyfin/UserImage', headers: { 'x-emby-token': tok } })).statusCode, 403);
});
test('display preference ids and clients are bounded; the 301st id evicts the oldest', async () => {
  assert.equal((await post(`/DisplayPreferences/${'x'.repeat(129)}?client=emby`, {})).statusCode, 400);
  assert.equal((await post('/DisplayPreferences/ok?client=' + encodeURIComponent('a b'), {})).statusCode, 400);
  for (let i = 0; i < 301; i++) await post(`/DisplayPreferences/p${i}?client=emby`, { SortBy: 'SortName' }, thirdTok);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM jellyfin_prefs WHERE user_id = ? AND pref_id <> '#configuration'", third.id)!.n, 300);
  assert.equal(db.get("SELECT 1 FROM jellyfin_prefs WHERE user_id = ? AND pref_id = 'p0'", third.id), undefined);
});
test('response shapes (OpenAPI field names)', async () => {
  const p = (await get('/DisplayPreferences/usersettings?client=emby')).json();
  for (const k of ['Id', 'ViewType', 'SortBy', 'IndexBy', 'RememberIndexing', 'PrimaryImageHeight', 'PrimaryImageWidth', 'CustomPrefs', 'ScrollDirection', 'ShowBackdrop', 'RememberSorting', 'SortOrder', 'ShowSidebar', 'Client']) assert.ok(k in p, k);
  await post('/Users/Configuration', { SubtitleMode: 'Smart' });
  const cfg = (await get('/Users/Me')).json().Configuration;
  for (const k of ['PlayDefaultAudioTrack', 'DisplayMissingEpisodes', 'GroupedFolders', 'SubtitleMode', 'DisplayCollectionsView', 'EnableLocalPassword', 'OrderedViews', 'LatestItemsExcludes', 'MyMediaExcludes', 'HidePlayedInLatest', 'RememberAudioSelections', 'RememberSubtitleSelections', 'EnableNextEpisodeAutoPlay']) assert.ok(k in cfg && cfg[k] !== null, k);
});
test('deleting a user deletes their saved preferences', async () => {
  await post('/DisplayPreferences/usersettings?client=emby', { SortBy: 'Name' }, otherTok);
  await post('/Users/Configuration', { SubtitleMode: 'None' }, otherTok);
  assert.ok(db.get<{ n: number }>('SELECT COUNT(*) n FROM jellyfin_prefs WHERE user_id = ?', other.id)!.n >= 2);
  deleteUser(other.id, admin.id);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM jellyfin_prefs WHERE user_id = ?', other.id)!.n, 0);
});
