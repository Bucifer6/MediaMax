// An address that redirects to another host never gets the key we send in a header of its own (X-Api-Key …): fetch drops
// only Authorization and cookies there. Every client that sends one is asked here with an address that redirects to a
// second server, which must not see the key. Redirects that stay with the service (same origin, http → https of the same
// host) still work, with the method and the body.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { AddressInfo } from 'node:net';
import type { ArrInstance, ArrKind } from '@mediamax/shared';

const { arrFetch, arrOptions } = await import('../src/services/arr/client.ts');
const { db } = await import('../src/db.ts');
const { updateSettings } = await import('../src/services/settings.ts');

const KEY = 'redirect-test-key';
interface Seen { method: string; path: string; headers: http.IncomingHttpHeaders; body: string }

/** What the service answers, by path: a status and headers, or a JSON body (`{}` for any other path). */
type Answer = { status?: number; headers?: Record<string, string>; body?: string };
let answers: Record<string, Answer> = {};
let answerAll: Answer | null = null;
let service: Seen[] = [];
let elsewhere: Seen[] = [];

const listener = (seen: () => Seen[], answer: (path: string) => Answer) => (req: http.IncomingMessage, res: http.ServerResponse) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const at = new URL(req.url!, 'http://x').pathname;
    seen().push({ method: req.method!, path: at, headers: req.headers, body });
    const a = answer(at);
    res.writeHead(a.status ?? 200, { 'content-type': 'application/json', ...a.headers }).end(a.body ?? '{}');
  });
};
const serviceServer = http.createServer(listener(() => service, (at) => answers[at] ?? answerAll ?? {}));
const elsewhereServer = http.createServer(listener(() => elsewhere, () => ({ body: '{"from":"elsewhere"}' })));
let base = '';
let other = '';
const portOf = (s: http.Server | https.Server) => (s.address() as AddressInfo).port;
const listen = (s: http.Server | https.Server) => new Promise<void>((r) => void s.listen(0, '127.0.0.1', r));

before(async () => {
  await listen(serviceServer);
  await listen(elsewhereServer);
  base = `http://127.0.0.1:${portOf(serviceServer)}`;
  other = `127.0.0.1:${portOf(elsewhereServer)}`;
});
after(() => {
  serviceServer.close();
  elsewhereServer.close();
});
beforeEach(() => {
  answers = {};
  answerAll = null;
  service = [];
  elsewhere = [];
});

const inst = (kind: ArrKind = 'radarr', url = base): ArrInstance => ({ id: 'r', kind, name: 'R', url, apiKey: KEY, enabled: true });
/** Everything the service is asked goes on to the other server. */
const redirectAll = (status = 302) => (answerAll = { status, headers: { location: `http://${other}/taken?token=in-the-address` } });

/* ------------------------------- *arr apps ------------------------------- */

for (const status of [301, 302, 303, 307, 308]) {
  test(`*arr: a ${status} to another host doesn't get the API key, and the error names the host`, async () => {
    redirectAll(status);
    await assert.rejects(arrFetch(inst(), '/movie', { method: 'POST', body: '{"title":"Dune"}' }), (e: any) => {
      assert.equal(e.statusCode, 502);
      assert.equal(e.code, 'arr_redirected');
      assert.equal(e.message, `The Radarr address redirects elsewhere, to http://${other}. The API key was not sent there. Enter the address Radarr itself answers on.`);
      return true;
    });
    assert.deepEqual(elsewhere, []);
    assert.equal(service.length, 1);
  });
}

test('*arr: a redirect to another host name is refused by its name, without the rest of the address', async () => {
  answerAll = { status: 302, headers: { location: 'https://login.example.com/?rd=http%3A%2F%2Fradarr&token=abc' } };
  await assert.rejects(arrFetch(inst('sonarr'), '/queue'), { code: 'arr_redirected', message: 'The Sonarr address redirects elsewhere, to login.example.com. The API key was not sent there. Enter the address Sonarr itself answers on.' });
});

test('*arr: the Test button shows where the address leads', async () => {
  redirectAll();
  const r = await arrOptions(inst('lidarr'));
  assert.equal(r.ok, false);
  assert.match(r.message, /^The Lidarr address redirects elsewhere, to http:\/\/127\.0\.0\.1:\d+\. /);
  assert.deepEqual(elsewhere, []);
});

test('*arr: a second hop that leaves the service is refused too', async () => {
  answers['/api/v3/queue'] = { status: 307, headers: { location: '/base/api/v3/queue' } };
  answers['/base/api/v3/queue'] = { status: 307, headers: { location: `http://${other}/` } };
  await assert.rejects(arrFetch(inst(), '/queue'), { code: 'arr_redirected' });
  assert.deepEqual(service.map((s) => s.path), ['/api/v3/queue', '/base/api/v3/queue']);
  assert.deepEqual(elsewhere, []);
});

for (const status of [301, 302, 307, 308]) {
  test(`*arr: a ${status} within the same address is followed, with the key, the method and the body`, async () => {
    answers['/api/v3/movie'] = { status, headers: { location: '/radarr/api/v3/movie' } };
    answers['/radarr/api/v3/movie'] = { body: '{"id":5}' };
    assert.deepEqual(await arrFetch(inst(), '/movie', { method: 'POST', body: '{"title":"Dune"}' }), { id: 5 });
    const [, next] = service;
    assert.deepEqual([next.method, next.path, next.body, next.headers['x-api-key'], next.headers['content-type']], ['POST', '/radarr/api/v3/movie', '{"title":"Dune"}', KEY, 'application/json']);
  });
}

test('*arr: after a 303 the answer is fetched with GET, without the body', async () => {
  answers['/api/v3/command'] = { status: 303, headers: { location: '/api/v3/command/9' } };
  answers['/api/v3/command/9'] = { body: '{"id":9}' };
  assert.deepEqual(await arrFetch(inst(), '/command', { method: 'POST', body: '{"name":"x"}' }), { id: 9 });
  const [, next] = service;
  assert.deepEqual([next.method, next.body, next.headers['x-api-key'], next.headers['content-type']], ['GET', '', KEY, undefined]);
});

test('*arr: an address that keeps redirecting is given up after a few', async () => {
  answers['/api/v3/queue'] = { status: 302, headers: { location: '/api/v3/queue' } };
  await assert.rejects(arrFetch(inst(), '/queue'), { code: 'arr_unreachable', message: "Can't reach Radarr: Too many redirects" });
  assert.equal(service.length, 6);
});

/** A certificate for 127.0.0.1 that this process trusts, or why there is none. */
function certificate(): { key: string; cert: string } | string {
  if (typeof tls.setDefaultCACertificates !== 'function') return 'this Node can\'t be told to trust a certificate';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-redirect-cert-'));
  try {
    const [key, cert] = [path.join(dir, 'key.pem'), path.join(dir, 'cert.pem')];
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
  } catch {
    return 'openssl not installed';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const pair = certificate();

test('*arr: http → https of the same host is followed with the key and the body; back to http is not', { skip: typeof pair === 'string' && pair }, async () => {
  const secure: Seen[] = [];
  const { key, cert } = pair as { key: string; cert: string };
  const answer = (at: string): Answer => (at === '/api/v3/down' ? { status: 302, headers: { location: `${base}/api/v3/queue` } } : { body: '{"id":7}' });
  const server = https.createServer({ key, cert }, listener(() => secure, answer));
  await listen(server);
  const trusted = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...trusted, cert]);
  try {
    // What nginx (301) and Caddy (308) answer on port 80.
    for (const status of [301, 308]) {
      answerAll = { status, headers: { location: `https://127.0.0.1:${portOf(server)}/api/v3/movie` } };
      secure.length = 0;
      assert.deepEqual(await arrFetch(inst(), '/movie', { method: 'POST', body: '{"title":"Dune"}' }), { id: 7 });
      assert.deepEqual(secure.map((s) => [s.method, s.path, s.body, s.headers['x-api-key']]), [['POST', '/api/v3/movie', '{"title":"Dune"}', KEY]]);
    }
    // The other way round the key would travel in the clear.
    service = [];
    await assert.rejects(arrFetch(inst('radarr', `https://127.0.0.1:${portOf(server)}`), '/down'), { code: 'arr_redirected' });
    assert.deepEqual(service, []);
  } finally {
    tls.setDefaultCACertificates(trusted);
    server.close();
  }
});

/* ------------------------ the other clients with a key ------------------------ */

/** Nothing reached the other server, and the service was asked with the key (so the redirect is what stopped it). */
function assertKept(header: string) {
  assert.deepEqual(elsewhere, []);
  assert.equal(service[0]?.headers[header], KEY);
}

test('Gotify: the token stays, and the Test button says where the address leads', async () => {
  const { testAgent } = await import('../src/services/notify/agents.ts');
  redirectAll(307);
  const r = await testAgent({ id: 'g', name: 'Gotify', kind: 'gotify', enabled: true, events: [], config: { server: base, token: KEY } });
  assertKept('x-gotify-key');
  assert.equal(r.ok, false);
  assert.equal(r.message, `Can't send: The address redirects elsewhere, to http://${other}. The key was not sent there.`);
});

for (const [kind, header] of [['anthropic', 'x-api-key'], ['gemini', 'x-goog-api-key']] as const) {
  test(`AI: the ${kind} key stays`, async () => {
    const { chatOnce } = await import('../src/services/ai/llm.ts');
    redirectAll(307);
    await assert.rejects(chatOnce({ id: 'p', name: 'P', kind, url: base, model: 'm', enabled: true, apiKey: KEY }, 'system', 'user'), { code: 'redirected_elsewhere' });
    assertKept(header);
  });
}

test('AI voice: the ElevenLabs key stays', async () => {
  const { speakChain } = await import('../src/services/ai/tts.ts');
  redirectAll(307);
  const p = { id: 'el-redirect', name: 'ElevenLabs', kind: 'elevenlabs', url: base, model: null, voice: 'v', enabled: true, apiKey: KEY } as const;
  assert.equal(await speakChain('Hello', { providers: [p as never], force: true }), null);
  assertKept('xi-api-key');
});

test('IntroDB: the key stays', async () => {
  const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
  const { submitMarker } = await import('../src/services/skipSegments.ts');
  setProviderHttpOptions('introdb', { base });
  updateSettings({ skipSegments: { introDbApiKey: KEY } as never });
  const at = new Date().toISOString();
  db.insert('libraries', { id: 'kr-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: at });
  db.insert('items', { id: 'kr-m', library_id: 'kr-lib', type: 'movie', title: 'M', sort_title: 'm', external_ids: JSON.stringify({ imdb: 'tt0000001' }), added_at: at, updated_at: at });
  redirectAll(307);
  const r = await submitMarker({ isAdmin: true }, 'kr-m', { type: 'intro', startMs: 1000, endMs: 50000, upstream: true });
  assertKept('x-api-key');
  assert.equal(r.upstream?.sent, false);
});

const query = { item: { id: 'm', type: 'movie', title: 'Movie', year: 2010 }, title: 'Movie', imdbId: 'tt0000001', tmdbId: null, season: null, episode: null, languages: ['ro'] } as never;

test('OpenSubtitles: the key and the sign-in stay', async () => {
  const { openSubtitlesProvider } = await import('../src/services/subtitleProviders/opensubtitles.ts');
  updateSettings({ openSubtitles: { apiKey: KEY, username: 'me', password: 'pass', autoLanguages: [] } });
  // Its address is fixed: requests to it are taken to the server here.
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => real(url.replace('https://api.opensubtitles.com', base), init)) as typeof fetch;
  try {
    redirectAll(307);
    await assert.rejects(openSubtitlesProvider.search(query), { code: 'redirected_elsewhere' });
    assertKept('api-key');
    // The sign-in before a download, then the download itself.
    await assert.rejects(openSubtitlesProvider.download({ id: '5' } as never), { code: 'redirected_elsewhere' });
    answers['/api/v1/login'] = { body: '{"token":"t"}' };
    await assert.rejects(openSubtitlesProvider.download({ id: '5' } as never), { code: 'redirected_elsewhere' });
    assert.deepEqual(service.map((s) => s.path), ['/api/v1/subtitles', '/api/v1/login', '/api/v1/login', '/api/v1/download']);
    assert.deepEqual(elsewhere, []);
  } finally {
    globalThis.fetch = real;
  }
});

test('Subs.ro: the key stays; a download kept on another host is still fetched, without it', async () => {
  const { createSubsRoProvider } = await import('../src/services/subtitleProviders/subsro.ts');
  const p = createSubsRoProvider(() => ({ apiKey: KEY, baseUrl: base }));
  redirectAll();
  await assert.rejects(p.search(query), { code: 'redirected_elsewhere' });
  assertKept('x-subs-api-key');
  answerAll = { status: 302, headers: { location: `http://${other}/file.srt` } };
  // The other server answers JSON, which Subs.ro takes for "no file": it was asked, that's what counts here.
  await assert.rejects(p.download({ id: '101' } as never), /returned no file/);
  assert.equal(elsewhere.length, 1);
  assert.equal(elsewhere[0].path, '/file.srt');
  assert.ok(!JSON.stringify(elsewhere).includes(KEY));
});

test('a file on another host is fetched without the key, whatever its header is called; other headers go along', async () => {
  const { keyedFetch } = await import('../src/util/net.ts');
  redirectAll();
  const keys = Object.fromEntries(['X-Api-Key', 'Api-Key', 'xi-api-key', 'Token', 'Authorization', 'Cookie'].map((k) => [k, KEY]));
  await keyedFetch(`${base}/file`, { headers: { ...keys, Range: 'bytes=0-9' } }, 'dropKey');
  for (const k of Object.keys(keys)) assert.equal(service[0].headers[k.toLowerCase()], KEY, k);
  assert.equal(elsewhere[0].headers.range, 'bytes=0-9');
  assert.ok(!JSON.stringify(elsewhere).includes(KEY));
});

test('Schedules Direct: the token and the sign-in stay', async () => {
  const { SdClient } = await import('../src/services/livetv/epg/schedulesdirect.ts');
  const client = (token: object) => new SdClient({ username: 'me', passwordHash: 'hash', getToken: () => token, saveToken: () => undefined, base });
  redirectAll(307);
  await assert.rejects(client({ token: KEY, tokenAt: Date.now() }).req('GET', '/status'), { code: 'redirected_elsewhere' });
  assertKept('token');
  await assert.rejects(client({}).req('GET', '/status'), { code: 'redirected_elsewhere' });
  assert.deepEqual(elsewhere, []);
});

test('Plex artwork: a picture on another host is fetched without the token', async () => {
  const { plexDriver } = await import('../src/services/import/plex.ts');
  answers['/identity'] = { body: '{"MediaContainer":{"machineIdentifier":"m"}}' };
  answers['/api/users'] = answers['/api/servers/m/shared_servers'] = { body: '<MediaContainer/>' };
  // Opening a server asks plex.tv for its users: here the same small server.
  process.env.MEDIAMAX_PLEX_TV_URL = base;
  process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1';
  const session = await plexDriver.open({ source: 'plex', url: base, apiKey: KEY }, null).finally(() => {
    delete process.env.MEDIAMAX_PLEX_TV_URL;
    delete process.env.MEDIAMAX_ALLOW_PRIVATE_URLS;
  });
  service = [];
  redirectAll();
  const img = await session.fetchImage!('/library/metadata/1/thumb/2');
  assert.equal(img?.data.toString(), '{"from":"elsewhere"}');
  assert.equal(service[0].headers['x-plex-token'], KEY);
  assert.equal(elsewhere.length, 1);
  assert.ok(!JSON.stringify(elsewhere).includes(KEY));
});

test('external sources on the home network: a stream that moves to another host is played without the key', async () => {
  const src = await import('../src/services/sources.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { buildApp } = await import('../src/app.ts');
  const user = await createUser({ username: 'kr-user', password: 'pass1234', allowExternalSources: true });
  const { api, unregister } = src.sourcesContext('test.redirect');
  api.registerStreamProvider({
    id: 'nas', name: 'NAS', allowPrivateUrls: true,
    streams: async () => [{ name: 'NAS', url: `${base}/film.mp4`, headers: { 'X-Emby-Token': KEY, Authorization: `Bearer ${KEY}` } }],
  });
  const app = await buildApp();
  try {
    redirectAll();
    const { token } = issueToken(user.id, { deviceId: 'kr-d', deviceName: 't', platform: 'web' });
    const [stream] = (await src.findStreams(user, { type: 'movie', imdbId: 'tt0000001', tmdbId: null, title: 'M', year: null }, null)).streams;
    const res = await app.inject({ method: 'GET', url: `/api/v1/sources/play/${stream.token}?token=${token}`, headers: { range: 'bytes=0-9' } });
    assert.equal(res.body, '{"from":"elsewhere"}');
    assert.equal(service[0].headers['x-emby-token'], KEY);
    assert.equal(elsewhere.length, 1);
    assert.equal(elsewhere[0].headers.range, 'bytes=0-9');
    assert.ok(!JSON.stringify(elsewhere).includes(KEY));
  } finally {
    unregister();
    await app.close();
  }
});
