// Connecting to a server (run: npm test in apps/mobile): a server on the internet only over HTTPS; plain HTTP on the
// local network only when the person chose it (typed http://, or agreed after `needs_http`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, candidateBaseUrls, hostOf, isLocalHost, probeServer } from '../src/api/client.ts';

test('local and public hosts', () => {
  for (const h of ['192.168.1.5', '10.0.0.2', '172.16.0.9', '127.0.0.1', '169.254.3.4', '100.101.102.103', 'localhost', 'nas', 'media.local', 'box.lan', 'srv.home.arpa', 'pc.tail1234.ts.net', 'fd00::5', '::1', 'fe80::1']) {
    assert.ok(isLocalHost(h), h);
  }
  for (const h of ['8.8.8.8', '172.32.0.1', 'vibe.example.com', 'demo.vibems.uk', '2001:db8::1', '']) assert.ok(!isLocalHost(h), h);
  assert.equal(hostOf('http://[fd00::1]:8484/x'), 'fd00::1');
  assert.equal(hostOf('https://user@Media.Example.com:443/'), 'media.example.com');
});

test('what gets tried for each kind of address', () => {
  assert.deepEqual(candidateBaseUrls('vibe.example.com'), ['https://vibe.example.com'], 'public: HTTPS only, no HTTP fallback');
  assert.deepEqual(candidateBaseUrls('vibe.example.com', { allowHttp: true }), ['https://vibe.example.com'], 'never HTTP to a public host');
  assert.deepEqual(candidateBaseUrls('https://vibe.example.com/api/v1/'), ['https://vibe.example.com']);
  assert.deepEqual(candidateBaseUrls('192.168.1.5:8484'), ['https://192.168.1.5:8484'], 'local: HTTPS first, HTTP only when allowed');
  assert.deepEqual(candidateBaseUrls('192.168.1.5:8484', { allowHttp: true }), ['https://192.168.1.5:8484', 'http://192.168.1.5:8484']);
  assert.deepEqual(candidateBaseUrls('http://192.168.1.5:8484'), ['http://192.168.1.5:8484'], 'typed http:// on the LAN is a choice');
  assert.throws(() => candidateBaseUrls('http://vibe.example.com'), (e) => e instanceof ApiError && e.code === 'https_required');
  assert.throws(() => candidateBaseUrls('ftp://nas'), (e) => e instanceof ApiError);
});

test('a local server without HTTPS: asked first, then connected over HTTP', async () => {
  const tried = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    tried.push(url);
    if (url.startsWith('https://')) throw new TypeError('Network request failed');
    return Response.json({ id: 'srv', name: 'Home', features: {} });
  };
  const e = await probeServer('192.168.1.5:8484').catch((x) => x);
  assert.ok(e instanceof ApiError && e.code === 'needs_http', String(e));
  assert.deepEqual(tried, ['https://192.168.1.5:8484/api/v1/system/info'], 'no HTTP request before the person agreed');
  const ok = await probeServer('192.168.1.5:8484', { allowHttp: true });
  assert.equal(ok.baseUrl, 'http://192.168.1.5:8484');

  // A public server that is down is just unreachable: nothing is offered over HTTP.
  const down = await probeServer('vibe.example.com').catch((x) => x);
  assert.ok(down instanceof ApiError && down.code !== 'needs_http');
});
