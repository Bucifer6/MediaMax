import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  arrHookUrl,
  arrValid,
  blankArr,
  cleanArr,
  moveProvider,
  oidcCallbackUrl,
  toggleEvent,
  upsertById,
  withSettingsDefaults,
} from '../src/admin/settings/defaults.ts';

const base = {
  serverName: 'Home',
  publicUrl: null,
  webhooks: [],
  arr: [],
  trickplay: { enabled: true, intervalSeconds: 5, width: 240 },
  requests: { enabled: false },
};

test('withSettingsDefaults fills missing sub-objects and keeps stored values', () => {
  const s = withSettingsDefaults(base);
  assert.deepEqual(s.trakt, { clientId: null, clientSecret: null });
  assert.equal(s.dlna.enabled, false);
  assert.equal(s.oidc.groupsClaim, 'groups');
  assert.equal(s.requests.enabled, false, 'stored value wins');
  assert.equal(s.requests.weeklyLimit, 10, 'missing field gets the default');
  assert.deepEqual(s.signInScreen, { showUsers: true, homeNetworkOnly: true });
  assert.deepEqual(s.notificationAgents, []);
});

test('withSettingsDefaults keeps the identity of complete sub-objects', () => {
  const s = withSettingsDefaults(base);
  assert.equal(s.trickplay, base.trickplay);
  assert.equal(s.webhooks, base.webhooks);
});

test('toggleEvent adds once and removes', () => {
  assert.deepEqual(toggleEvent(['a', 'b'], 'c', true), ['a', 'b', 'c']);
  assert.deepEqual(toggleEvent(['a', 'b'], 'a', true), ['a', 'b']);
  assert.deepEqual(toggleEvent(['a', 'b'], 'a', false), ['b']);
});

test('arrValid needs a name, an http(s) URL and a key', () => {
  const i = blankArr('sonarr', 'x');
  assert.equal(i.name, 'Sonarr');
  assert.equal(arrValid(i), false);
  assert.equal(arrValid({ ...i, url: 'http://nas:8989', apiKey: 'k' }), true);
  assert.equal(arrValid({ ...i, url: 'nas:8989', apiKey: 'k' }), false);
  assert.equal(arrValid({ ...i, url: 'http://nas:8989', apiKey: 'k', name: '  ' }), false);
});

test('cleanArr trims, drops the trailing slash and incomplete mappings', () => {
  const i = { ...blankArr('radarr', 'x'), name: ' Movies ', url: ' http://nas:7878/radarr/ ', pathMappings: [{ remotePath: '/movies', localPath: '/media' }, { remotePath: '/x', localPath: ' ' }] };
  const c = cleanArr(i);
  assert.equal(c.name, 'Movies');
  assert.equal(c.url, 'http://nas:7878/radarr');
  assert.deepEqual(c.pathMappings, [{ remotePath: '/movies', localPath: '/media' }]);
});

test('upsertById replaces or appends', () => {
  const list = [{ id: 'a', v: 1 }, { id: 'b', v: 2 }];
  assert.deepEqual(upsertById(list, { id: 'b', v: 3 }), [{ id: 'a', v: 1 }, { id: 'b', v: 3 }]);
  assert.deepEqual(upsertById(list, { id: 'c', v: 4 }).map((x) => x.id), ['a', 'b', 'c']);
});

test('arrHookUrl prefers the server-built URL, else public URL or server address + path', () => {
  const info = { path: '/api/v1/arr/webhook/t', url: null, token: 't' };
  assert.equal(arrHookUrl({ ...info, url: 'https://m.example.com/api/v1/arr/webhook/t' }, null, 'http://lan'), 'https://m.example.com/api/v1/arr/webhook/t');
  assert.equal(arrHookUrl(info, 'https://pub.example.com/', 'http://lan'), 'https://pub.example.com/api/v1/arr/webhook/t');
  assert.equal(arrHookUrl(info, null, 'http://192.168.1.5:8096'), 'http://192.168.1.5:8096/api/v1/arr/webhook/t');
});

test('oidcCallbackUrl', () => {
  assert.equal(oidcCallbackUrl('https://m.example.com//', 'http://lan'), 'https://m.example.com/api/v1/auth/oidc/callback');
  assert.equal(oidcCallbackUrl(null, 'http://lan:8096'), 'http://lan:8096/api/v1/auth/oidc/callback');
});

test('moveProvider keeps TMDB first', () => {
  const order = ['tmdb', 'tvdb', 'fanart', 'omdb'];
  assert.deepEqual(moveProvider(order, 'fanart', -1), ['tmdb', 'fanart', 'tvdb', 'omdb']);
  assert.equal(moveProvider(order, 'tvdb', -1), order, 'nothing moves above TMDB');
  assert.equal(moveProvider(order, 'tmdb', 1), order, 'TMDB does not move');
  assert.equal(moveProvider(order, 'omdb', 1), order, 'last stays last');
  assert.deepEqual(moveProvider(order, 'tvdb', 1), ['tmdb', 'fanart', 'tvdb', 'omdb']);
});
