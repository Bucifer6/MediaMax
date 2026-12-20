// Store apps (App Store, Google Play, Amazon): the server leaves out plugins and external sources, IPTV provider
// accounts (Xtream / M3U channels and their VOD libraries), the playlist import and the Help articles about them,
// whatever the server has. Sideloaded builds (X-Kinora-Store: 0) and the web app keep everything.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, getUser, issueToken } = await import('../src/services/auth.ts');
const src = await import('../src/services/sources.ts');
const { buildApp } = await import('../src/app.ts');
const { isStoreApp, storeBlockedPath } = await import('../src/services/storeClient.ts');

const app = await buildApp();
let admin: ReturnType<typeof getUser>;
const now = new Date().toISOString();

const headers = (platform: string, store?: '0' | '1', userId = admin.id) => {
  const token = issueToken(userId, { deviceId: `sc-${platform}-${store ?? 'x'}`, deviceName: 't', platform: platform as never }).token;
  return { authorization: `Bearer ${token}`, 'x-kinora-platform': platform, ...(store ? { 'x-kinora-store': store } : {}) };
};

before(async () => {
  admin = getUser((await createUser({ username: 'sc-admin', password: 'pass1234', isAdmin: true })).id);
  src.sourcesContext('test.store').api.registerSearchProvider({
    id: 'p', name: 'P', kinds: ['track'],
    search: async () => [{ id: 's1', kind: 'track', title: 'Plugin song' }],
  });
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('sc-iptv', 'Provider', 'xtream', 'http://127.0.0.1:9', 1, 1, ?)", now);
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('sc-m3u', 'List', 'm3u', 'http://127.0.0.1:9/x.m3u', 1, 1, ?)", now);
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('sc-hdhr', 'Tuner', 'hdhomerun', 'http://127.0.0.1:9', 1, 1, ?)", now);
  for (const [id, source] of [['sc-ch-x', 'sc-iptv'], ['sc-ch-m', 'sc-m3u'], ['sc-ch-h', 'sc-hdhr']]) {
    db.run('INSERT INTO channels (id, source_id, remote_id, name, stream_url, hidden) VALUES (?, ?, ?, ?, ?, 0)', id, source, id, `Channel ${id}`, 'http://127.0.0.1:9/none.ts');
  }
  db.insert('libraries', { id: 'sc-vod', name: 'Provider films', type: 'iptv-movies', paths: '[]', created_at: now });
  db.insert('libraries', { id: 'sc-films', name: 'Films', type: 'movies', paths: '[]', created_at: now });
});

test('which apps count as store apps', () => {
  assert.equal(isStoreApp('1', 'android'), true);
  assert.equal(isStoreApp('0', 'ios'), false, 'a sideloaded iPhone build says so');
  assert.equal(isStoreApp(undefined, 'ios'), true, 'older iPhone and Apple TV apps were all store builds');
  assert.equal(isStoreApp(undefined, 'tvos'), true);
  assert.equal(isStoreApp(undefined, 'android'), false);
  assert.equal(isStoreApp(undefined, 'web'), false);
  for (const p of ['/api/v1/sources/search', '/api/v1/sources/play/abc', '/api/v1/plugins/x/y', '/api/v1/admin/plugins', '/api/v1/admin/plugins/x/enable', '/api/v1/playlist-import/link']) {
    assert.equal(storeBlockedPath(p), true, p);
  }
  for (const p of ['/api/v1/items', '/api/v1/sourcesx', '/api/v1/livetv/sources', '/api/v1/system/info']) assert.equal(storeBlockedPath(p), false, p);
});

test('a store app is refused plugin, source and playlist-import routes; other apps are not', async () => {
  const store = headers('android', '1');
  for (const url of ['/api/v1/sources/search?q=song', '/api/v1/admin/plugins', '/api/v1/playlist-import']) {
    const r = await app.inject({ method: 'GET', url, headers: store });
    assert.equal(r.statusCode, 403, url);
  }
  const ios = await app.inject({ method: 'GET', url: '/api/v1/sources/search?q=song', headers: headers('ios') });
  assert.equal(ios.statusCode, 403, 'an iPhone app without the header is a store app');
  const side = await app.inject({ method: 'GET', url: '/api/v1/sources/search?q=song', headers: headers('android', '0') });
  assert.equal(side.statusCode, 200);
  assert.ok(side.json().results.length > 0);
  const web = await app.inject({ method: 'GET', url: '/api/v1/sources/search?q=song', headers: headers('web') });
  assert.equal(web.statusCode, 200);
  // The service refuses too, for a store app's user however it gets there.
  const { asStoreClient } = await import('../src/services/storeClient.ts');
  await assert.rejects(src.searchSources(asStoreClient(admin), 'song', ['track'], 10), /Not available in this app/);
});

test('/system/info tells store apps nothing about external sources', async () => {
  const store = (await app.inject({ method: 'GET', url: '/api/v1/system/info', headers: { 'x-kinora-store': '1', 'x-kinora-platform': 'android' } })).json();
  assert.equal(store.sourceSearchKinds, undefined);
  assert.equal(store.externalSources, undefined);
  const web = (await app.inject({ method: 'GET', url: '/api/v1/system/info', headers: headers('web') })).json();
  assert.deepEqual(web.sourceSearchKinds, ['track']);
});

test('store apps get no IPTV provider channels, sources or VOD libraries; tuners stay', async () => {
  const ids = async (h: Record<string, string>) => (await app.inject({ method: 'GET', url: '/api/v1/livetv/channels?withEpg=false', headers: h })).json().items.map((c: { id: string }) => c.id).filter((id: string) => id.startsWith('sc-')).sort();
  assert.deepEqual(await ids(headers('ios')), ['sc-ch-h']);
  assert.deepEqual(await ids(headers('ios', '0')), ['sc-ch-h', 'sc-ch-m', 'sc-ch-x']);
  const one = await app.inject({ method: 'GET', url: '/api/v1/livetv/channels/sc-ch-x', headers: headers('ios') });
  assert.equal(one.statusCode, 404);
  const play = await app.inject({ method: 'POST', url: '/api/v1/livetv/channels/sc-ch-m/play', headers: headers('android', '1'), payload: {} });
  assert.equal(play.statusCode, 404);

  const sources = (await app.inject({ method: 'GET', url: '/api/v1/livetv/sources', headers: headers('ios') })).json().map((s: { id: string }) => s.id).filter((id: string) => id.startsWith('sc-'));
  assert.deepEqual(sources, ['sc-hdhr']);
  const add = await app.inject({ method: 'POST', url: '/api/v1/livetv/sources', headers: headers('ios'), payload: { name: 'New', type: 'xtream', url: 'http://127.0.0.1:9', username: 'u', password: 'p' } });
  assert.equal(add.statusCode, 403);
  const edit = await app.inject({ method: 'PATCH', url: '/api/v1/livetv/sources/sc-iptv', headers: headers('ios'), payload: { name: 'Renamed' } });
  assert.equal(edit.statusCode, 403);
  const del = await app.inject({ method: 'DELETE', url: '/api/v1/livetv/sources/sc-m3u', headers: headers('ios') });
  assert.equal(del.statusCode, 403);

  const libs = async (h: Record<string, string>) => (await app.inject({ method: 'GET', url: '/api/v1/libraries', headers: h })).json().map((l: { id: string }) => l.id).filter((id: string) => id.startsWith('sc-')).sort();
  assert.deepEqual(await libs(headers('ios')), ['sc-films']);
  assert.deepEqual(await libs(headers('web')), ['sc-films', 'sc-vod']);
});

test('Help in store apps leaves out the articles about what they leave out', async () => {
  const slugs = async (h: Record<string, string>) => (await app.inject({ method: 'GET', url: '/api/v1/help', headers: h })).json().sections.flatMap((s: { articles: { slug: string }[] }) => s.articles.map((a) => a.slug));
  const store = await slugs(headers('ios'));
  const web = await slugs(headers('web'));
  for (const slug of ['admin-plugins', 'playlist-import', 'admin-live-tv']) {
    assert.ok(web.includes(slug), slug);
    assert.ok(!store.includes(slug), slug);
  }
  const art = await app.inject({ method: 'GET', url: '/api/v1/help/playlist-import', headers: { 'x-kinora-platform': 'ios' } });
  assert.equal(art.statusCode, 404, 'signed out too');
  const found = (await app.inject({ method: 'GET', url: '/api/v1/help/search?q=plugins', headers: headers('android', '1') })).json().results.map((r: { slug: string }) => r.slug);
  assert.ok(!found.includes('admin-plugins'));
});
