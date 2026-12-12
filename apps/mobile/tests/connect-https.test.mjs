// Connecting to a server (run: npm test in apps/mobile): a server on the internet only over HTTPS; plain HTTP on the
// local network only when the person chose it (typed http://, or agreed after `needs_http`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError, appleAllowsHttp, candidateBaseUrls, hostOf, isLocalHost, originOf, probeServer, sameOrigin } from '../src/api/client.ts';

test('origin of a server address: the saved sign-in only goes back to the same one (session.tsx addServer)', () => {
  assert.equal(originOf('https://Vibe.Example.com:443/api/v1'), 'https://vibe.example.com');
  assert.equal(originOf('http://192.168.1.5:8484'), 'http://192.168.1.5:8484');
  assert.equal(originOf('http://[FD00::1]:80/'), 'http://[fd00::1]');
  assert.equal(originOf('https://user:pw@vibe.example.com/x'), 'https://vibe.example.com');
  // Different scheme, host or port: another origin, so sign in again.
  assert.notEqual(originOf('https://vibe.example.com'), originOf('http://vibe.example.com'));
  assert.notEqual(originOf('https://vibe.example.com'), originOf('https://vibe.example.com:8443'));
  assert.notEqual(originOf('https://vibe.example.com'), originOf('https://vibe.example.com.evil.example'));
  assert.notEqual(originOf('http://192.168.1.5:8484'), originOf('https://vibe.example.com'));
  // Not an address: never matches a saved one.
  assert.equal(originOf('vibe.example.com'), '');
  assert.equal(originOf('https://vibe.example.com:99999999'), '');
  // The decision addServer makes: keep the sign-in only for the same origin.
  assert.equal(sameOrigin('https://vibe.example.com', 'HTTPS://Vibe.Example.com:443/api/v1'), true);
  assert.equal(sameOrigin('http://192.168.1.5:8484', 'http://192.168.1.5:8484/'), true);
  assert.equal(sameOrigin('https://vibe.example.com', 'https://other.example.com'), false);
  assert.equal(sameOrigin('http://192.168.1.5:8484', 'http://192.168.1.6:8484'), false);
  assert.equal(sameOrigin('not a url', 'not a url'), false, 'two unreadable addresses are never the same');
});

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

test('iPhone, iPad and Apple TV: plain HTTP only to the hosts App Transport Security allows', () => {
  // NSAllowsLocalNetworking: IP addresses, one-word names and .local names.
  for (const h of ['192.168.1.5', '100.101.102.103', 'fd00::5', 'nas', 'localhost', 'media.local']) assert.ok(appleAllowsHttp(h), h);
  // Local to the app's rule, but ATS refuses plain HTTP to them on Apple devices.
  for (const h of ['box.lan', 'srv.home.arpa', 'nas.internal', 'pc.tail1234.ts.net', 'nas.localdomain', '']) assert.ok(!appleAllowsHttp(h), h);
  // The offer is never made where it would fail after the person agreed.
  assert.deepEqual(candidateBaseUrls('nas.lan:8484', { allowHttp: true, apple: true }), ['https://nas.lan:8484']);
  assert.deepEqual(candidateBaseUrls('nas.lan:8484', { allowHttp: true }), ['https://nas.lan:8484', 'http://nas.lan:8484'], 'Android and TV boxes: unchanged');
  assert.deepEqual(candidateBaseUrls('192.168.1.5:8484', { allowHttp: true, apple: true }), ['https://192.168.1.5:8484', 'http://192.168.1.5:8484']);
  assert.deepEqual(candidateBaseUrls('http://media.local:8484', { apple: true }), ['http://media.local:8484']);
  assert.throws(() => candidateBaseUrls('http://nas.lan:8484', { apple: true }), (e) => e instanceof ApiError && e.code === 'https_required' && e.message.includes('nas.lan'));
});

test('iPhone: a .lan server without HTTPS says what works instead of offering plain HTTP', async () => {
  const tried = [];
  globalThis.fetch = async (input) => {
    tried.push(String(input));
    throw new TypeError('Network request failed');
  };
  const e = await probeServer('nas.lan:8484', { apple: true }).catch((x) => x);
  assert.ok(e instanceof ApiError && e.code !== 'needs_http', String(e));
  assert.match(e.message, /nas\.lan/);
  assert.deepEqual(tried, ['https://nas.lan:8484/api/v1/system/info']);
  // An IP address is still offered plain HTTP there.
  const ip = await probeServer('192.168.1.5:8484', { apple: true }).catch((x) => x);
  assert.equal(ip.code, 'needs_http');
});

test('the iOS rule stays in step with app.config.ts', () => {
  const config = readFileSync(new URL('../app.config.ts', import.meta.url), 'utf8');
  assert.match(config, /NSAllowsLocalNetworking: true/);
  // Exception domains would let more names through over HTTP: update appleAllowsHttp (src/api/client.ts) with them.
  assert.doesNotMatch(config, /NSExceptionDomains|NSAllowsArbitraryLoads:/);
});
