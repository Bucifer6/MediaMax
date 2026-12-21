/** Jellyfin apps: Live TV channels, Live TV info and guide range, channel favourites and logos. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setChannelOrder } = await import('../src/services/livetv/livetv.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(() => app.close());
const fx = await liveFixture(app, 'ltc');
const orderGuid = (k: keyof typeof fx.ch) => toGuid('channel', fx.ch[k]);

test('channels: the profile’s own order, hidden ones left out, numbers as strings', async () => {
  setChannelOrder(fx.user.viewer, [fx.ch.two, fx.ch.one]);
  const r = (await fx.get('/LiveTv/Channels')).json();
  // Vibe's order: ordered channels first, then by number with no number first (SQLite sorts NULL first).
  assert.deepEqual(r.Items.map((c: any) => c.Name), ['Two', 'One', 'No Number', 'Radio One', 'Two HD']);
  assert.equal(r.TotalRecordCount, 5);
  assert.ok(!r.Items.some((c: any) => c.Name === 'Secret'));
  assert.ok(!('ChannelNumber' in r.Items.find((c: any) => c.Name === 'No Number')));
  setChannelOrder(fx.user.viewer, []);
});
test('type, favourites, favourite sorting, DatePlayed', async () => {
  assert.deepEqual((await fx.get('/LiveTv/Channels?type=Radio')).json().Items.map((c: any) => c.Name), ['Radio One']);
  assert.ok(!(await fx.get('/LiveTv/Channels?type=TV')).json().Items.some((c: any) => c.ChannelType === 'Radio'));
  await fx.post(`/UserFavoriteItems/${orderGuid('nonum')}`);
  assert.ok(db.get('SELECT 1 FROM channel_favorites WHERE user_id = ? AND channel_id = ?', fx.user.viewer.id, fx.ch.nonum));
  assert.deepEqual((await fx.get('/LiveTv/Channels?isFavorite=true')).json().Items.map((c: any) => c.Name), ['No Number']);
  assert.ok(!(await fx.get('/LiveTv/Channels?isFavorite=false')).json().Items.some((c: any) => c.Name === 'No Number'));
  assert.equal((await fx.get('/LiveTv/Channels?EnableFavoriteSorting=true')).json().Items[0].Name, 'No Number');
  db.run('INSERT INTO play_history (user_id, channel_id, started_at) VALUES (?, ?, ?)', fx.user.viewer.id, fx.ch.radio, new Date().toISOString());
  assert.equal((await fx.get('/LiveTv/Channels?SortBy=DatePlayed&SortOrder=Descending')).json().Items[0].Name, 'Radio One');
  await fx.del(`/UserFavoriteItems/${orderGuid('nonum')}`);
});
test('current programme on by default; type filters use it', async () => {
  const one = (await fx.get('/LiveTv/Channels')).json().Items.find((c: any) => c.Name === 'One');
  assert.equal(one.CurrentProgram.Name, 'Evening News');
  assert.ok(!('CurrentProgram' in (await fx.get('/LiveTv/Channels?addCurrentProgram=false')).json().Items[0]));
  assert.deepEqual((await fx.get('/LiveTv/Channels?IsNews=true')).json().Items.map((c: any) => c.Name), ['One']);
});
test('single channel by GUID; hidden and no-Live-TV are 404; lists are 403 without Live TV', async () => {
  assert.equal((await fx.get(`/LiveTv/Channels/${orderGuid('one')}`)).json().Name, 'One');
  assert.equal((await fx.get(`/Items/${orderGuid('one').toUpperCase()}`)).json().Type, 'TvChannel');
  assert.equal((await fx.get(`/Items/${orderGuid('hidden')}`)).statusCode, 404);
  assert.equal((await fx.get(`/LiveTv/Channels/${orderGuid('hidden')}`)).statusCode, 404);
  assert.equal((await fx.post(`/UserFavoriteItems/${orderGuid('hidden')}`)).statusCode, 404);
  assert.equal((await fx.get(`/Items/${orderGuid('hidden')}/Images/Primary`)).statusCode, 404, 'a hidden channel’s logo, asked without a tag');
  for (const who of ['noLive', 'kids'] as const) {
    assert.equal((await fx.get(`/Items/${orderGuid('one')}`, fx.tok[who])).statusCode, 404, who);
    for (const u of ['/LiveTv/Channels', '/LiveTv/Info', '/LiveTv/GuideInfo']) assert.equal((await fx.get(u, fx.tok[who])).statusCode, 403, `${who} ${u}`);
  }
});
test('admins see hidden channels (Vibe’s rule)', async () => {
  assert.ok((await fx.get('/LiveTv/Channels', fx.tok.admin)).json().Items.some((c: any) => c.Name === 'Secret'));
});
test('Info and GuideInfo shapes; the guide end ignores hidden channels', async () => {
  const info = (await fx.get('/LiveTv/Info')).json();
  for (const k of ['Services', 'IsEnabled', 'EnabledUsers']) assert.ok(k in info, k); // LiveTvInfo
  for (const k of ['Name', 'HomePageUrl', 'Status', 'StatusMessage', 'Version', 'HasUpdateAvailable', 'IsVisible', 'Tuners']) assert.ok(k in info.Services[0], k); // LiveTvServiceInfo
  const g = (await fx.get('/LiveTv/GuideInfo')).json();
  for (const k of ['StartDate', 'EndDate']) assert.ok(k in g, k); // GuideInfo
  assert.equal(g.EndDate, db.get<{ end: string }>('SELECT end FROM programs WHERE id = ?', fx.prog.seriesTomorrow)!.end);
});
test('no limit means every channel (past Vibe’s 2000 page)', async () => {
  db.tx(() => { for (let i = 0; i < 2100; i++) db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES (?, ?, ?, ?, 'http://x', ?)", `bulk${i}`, fx.src, `b${i}`, `Bulk ${i}`, 1000 + i); });
  const r = (await fx.get('/LiveTv/Channels?addCurrentProgram=false')).json();
  assert.equal(r.Items.length, 2105);
  assert.equal(r.TotalRecordCount, 2105);
  const none = (await fx.get('/LiveTv/Channels?limit=0&addCurrentProgram=false')).json();
  assert.equal(none.Items.length, 0);
  assert.equal(none.TotalRecordCount, 2105);
});
test('malformed paging and filters never give a 500', async () => {
  assert.ok((await fx.get('/LiveTv/Channels?StartIndex=-5&Limit=-1&isFavorite=maybe&type=Nope')).statusCode < 500);
});
test('Live TV admin pages: read-only stand-ins, writes are Manage this in Vibe', async () => {
  assert.deepEqual((await fx.get('/LiveTv/TunerHosts/Types', fx.tok.admin)).json(), []);
  assert.deepEqual((await fx.get('/LiveTv/ListingProviders/Default', fx.tok.admin)).json(), {});
  assert.deepEqual((await fx.get('/System/Configuration/livetv', fx.tok.admin)).json(), { TunerHosts: [], ListingProviders: [] });
  for (const [m, u] of [['POST', '/LiveTv/TunerHosts'], ['DELETE', '/LiveTv/TunerHosts?id=x'], ['POST', '/LiveTv/ListingProviders'], ['DELETE', '/LiveTv/ListingProviders?id=x'], ['POST', '/LiveTv/ChannelMappings']] as const) {
    const r = m === 'POST' ? await fx.post(u, {}, fx.tok.admin) : await fx.del(u, fx.tok.admin);
    assert.equal(r.statusCode, 403, u);
    assert.match(r.json().Message, /^Manage this in Vibe: \/admin\/livetv/);
  }
});
