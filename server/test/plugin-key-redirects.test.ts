// The external-mediaserver example plugin sends its key in X-Emby-Token / X-Plex-Token, which fetch passes on when the
// address redirects to another host. The plugin follows redirects itself: a second server on another port must never be
// asked, while redirects that stay with the server (same origin, http → https of the same host name) still work.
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

const { jellyfinStreams, plexStreams } = await import('../../plugins/examples/external-mediaserver/index.js');

const KEY = 'plugin-redirect-test-key';
const film = { type: 'movie', imdbId: 'tt0000001', title: 'Dune' };

interface Seen { path: string; headers: http.IncomingHttpHeaders }
let mediaSeen: Seen[] = [];
let elsewhereSeen: Seen[] = [];
/** Where the media server sends a path (its query is left out here). Any other path is answered as Jellyfin and Plex do. */
let redirects: Record<string, { status?: number; location: string }> = {};

const LIBRARY = {
  Items: [{ Id: '7', MediaSources: [{ Id: 's1', Container: 'mkv', MediaStreams: [{ Type: 'Video', Codec: 'hevc', Height: 2160 }] }] }],
  MediaContainer: {
    Hub: [{ Metadata: [{ type: 'movie', ratingKey: '7' }] }],
    Metadata: [{ Guid: [{ id: 'imdb://tt0000001' }], Media: [{ height: 1080, Part: [{ key: '/library/parts/1/film.mkv' }] }] }],
  },
};
const listener = (seen: () => Seen[], canRedirect: boolean) => (req: http.IncomingMessage, res: http.ServerResponse) => {
  const at = new URL(req.url!, 'http://x').pathname;
  seen().push({ path: at, headers: req.headers });
  const to = canRedirect ? redirects[at] : undefined;
  if (to) return res.writeHead(to.status ?? 302, { location: to.location }).end();
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(LIBRARY));
};
const mediaServer = http.createServer(listener(() => mediaSeen, true));
const elsewhereServer = http.createServer(listener(() => elsewhereSeen, false));
const listen = (s: http.Server | https.Server) => new Promise<void>((r) => void s.listen(0, '127.0.0.1', r));
const portOf = (s: http.Server | https.Server) => (s.address() as AddressInfo).port;
let base = '';
let elsewhere = '';

before(async () => {
  await listen(mediaServer);
  await listen(elsewhereServer);
  base = `http://127.0.0.1:${portOf(mediaServer)}`;
  elsewhere = `http://127.0.0.1:${portOf(elsewhereServer)}`;
});
after(() => {
  mediaServer.close();
  elsewhereServer.close();
});
beforeEach(() => {
  mediaSeen = [];
  elsewhereSeen = [];
  redirects = {};
});

/** The whole message: it names where the address leads, and nothing of the path or query, which may hold a token. */
const refused = (origin: string) => ({ message: `The other server's address redirects elsewhere, to ${origin}. The key was not sent there.` });

for (const status of [301, 302, 303, 307, 308]) {
  test(`Jellyfin / Emby: a ${status} to another host doesn't get the key, and the error names the host`, async () => {
    redirects['/Items'] = { status, location: `${elsewhere}/taken?token=in-the-address` };
    await assert.rejects(jellyfinStreams(base, KEY, film, 'NAS'), refused(elsewhere));
    assert.deepEqual(elsewhereSeen, []);
    assert.deepEqual(mediaSeen.map((s) => s.headers['x-emby-token']), [KEY]);
  });
}

test("Plex: a redirect to another host doesn't get the token, and the error names the host", async () => {
  redirects['/hubs/search'] = { location: `${elsewhere}/taken?token=in-the-address` };
  await assert.rejects(plexStreams(base, KEY, film, 'NAS'), refused(elsewhere));
  assert.deepEqual(elsewhereSeen, []);
  assert.deepEqual(mediaSeen.map((s) => s.headers['x-plex-token']), [KEY]);
});

test('a second hop that leaves the server is refused too', async () => {
  redirects['/Items'] = { location: '/jellyfin/Items' };
  redirects['/jellyfin/Items'] = { location: `${elsewhere}/` };
  await assert.rejects(jellyfinStreams(base, KEY, film, 'NAS'), refused(elsewhere));
  assert.deepEqual(elsewhereSeen, []);
});

test('a redirect within the same origin is followed, with the key', async () => {
  redirects['/Items'] = { location: '/jellyfin/Items' };
  redirects['/jellyfin/Items'] = { location: `${base}/media/Items` };
  const [stream] = await jellyfinStreams(base, KEY, film, 'NAS');
  assert.equal(stream.quality, '2160p');
  assert.deepEqual(mediaSeen.slice(0, 3).map((s) => [s.path, s.headers['x-emby-token']]), [['/Items', KEY], ['/jellyfin/Items', KEY], ['/media/Items', KEY]]);

  redirects = { '/hubs/search': { location: '/plex/hubs/search' } };
  mediaSeen = [];
  const [part] = await plexStreams(base, KEY, film, 'NAS');
  assert.equal(part.url, `${base}/library/parts/1/film.mkv`);
  assert.deepEqual(mediaSeen.slice(0, 2).map((s) => [s.path, s.headers['x-plex-token']]), [['/hubs/search', KEY], ['/plex/hubs/search', KEY]]);
});

test('5 redirects are followed, a sixth is not', async () => {
  for (let i = 1; i <= 5; i++) redirects[i === 1 ? '/Items' : `/hop${i}`] = { location: `/hop${i + 1}` };
  assert.equal((await jellyfinStreams(base, KEY, film, 'NAS')).length, 1);

  mediaSeen = [];
  redirects['/hop6'] = { location: '/hop7' };
  await assert.rejects(jellyfinStreams(base, KEY, film, 'NAS'), { message: 'Too many redirects' });
  assert.deepEqual(mediaSeen.map((s) => s.path), ['/Items', '/hop2', '/hop3', '/hop4', '/hop5', '/hop6']);
});

/** A certificate for 127.0.0.1, or why there is none. */
function certificate(): { key: string; cert: string } | string {
  if (typeof tls.setDefaultCACertificates !== 'function') return "this Node can't be told to trust a certificate";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-plugin-cert-'));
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

test('http → https of the same host name is followed with the key; back to http is not', { skip: typeof pair === 'string' && pair }, async () => {
  const { key, cert } = pair as { key: string; cert: string };
  const secureSeen: Seen[] = [];
  const secureServer = https.createServer({ key, cert }, listener(() => secureSeen, true));
  await listen(secureServer);
  const secure = `https://127.0.0.1:${portOf(secureServer)}`;
  const trusted = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...trusted, cert]);
  try {
    redirects['/Items'] = { status: 301, location: `${secure}/secure/Items` };
    assert.equal((await jellyfinStreams(base, KEY, film, 'NAS')).length, 1);
    assert.deepEqual(secureSeen.map((s) => [s.path, s.headers['x-emby-token']]), [['/secure/Items', KEY], ['/secure/Items', KEY]]);

    // The other way round the key would travel in the clear.
    mediaSeen = [];
    redirects['/Items'] = { location: `${base}/plain/Items` };
    await assert.rejects(jellyfinStreams(secure, KEY, film, 'NAS'), refused(base));
    assert.deepEqual(mediaSeen, []);
  } finally {
    tls.setDefaultCACertificates(trusted);
    secureServer.close();
  }
});
