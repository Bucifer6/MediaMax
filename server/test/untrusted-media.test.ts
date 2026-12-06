// Podcast media (URLs from feeds any user can add): the stream proxy never serves the remote's content as anything a
// browser runs, and FFmpeg / ffprobe get a signed loopback URL that streams through the SSRF guard instead of the
// feed's URL.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1'; // the test's "remote" server is on loopback

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { ffmpegInput } = await import('../src/services/untrustedMedia.ts');
const { SAFE_MEDIA_TYPE } = await import('../src/routes/playback.ts');
const { buildApp } = await import('../src/app.ts');

let contentType = 'video/mp4, text/html';
// An MP3 frame header, then text a browser would run if it were served as HTML.
const MP3 = Buffer.concat([Buffer.from('fffb9064', 'hex'), Buffer.from('<script>alert(document.domain)</script>')]);
let body: Buffer = MP3;
const remote = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': contentType });
  res.end(body);
});
await new Promise<void>((r) => remote.listen(0, '127.0.0.1', r));
const remoteUrl = `http://127.0.0.1:${(remote.address() as AddressInfo).port}/ep.mp4`;

const user = await createUser({ username: 'umviewer', password: 'pw-123456' });
const tok = issueToken(user.id, { deviceId: 'um-v', deviceName: 'test', platform: 'web' }).token;
const app = await buildApp();
after(() => {
  app.close();
  remote.close();
});

db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('um-pod', 'Podcasts', 'podcasts', '[]', 0, '2026-01-01')");
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('um-iptv', 'Films', 'movies', '[]', 0, '2026-01-01')");
db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('um-ep', 'um-pod', 'podcastepisode', 'Ep', 'ep', '2026-01-01', '2026-01-01')");
db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('um-film', 'um-iptv', 'movie', 'Film', 'film', '2026-01-01', '2026-01-01')");
db.run("INSERT INTO media (id, item_id, remote_url, container) VALUES ('um-m1', 'um-ep', ?, 'mp4')", remoteUrl);
db.run("INSERT INTO media (id, item_id, remote_url, container) VALUES ('um-m2', 'um-film', 'http://provider.example/film.mkv', 'mkv')");

test('the media proxy never passes on a content type a browser would render', async () => {
  for (const [remoteType, served] of [['video/mp4, text/html', 'video/mp4'], ['text/html', 'video/mp4'], ['video/mp4', 'video/mp4'], ['audio/mpeg', 'audio/mpeg']]) {
    contentType = remoteType;
    const r = await app.inject({ method: 'GET', url: '/api/v1/stream/direct/um-m1', headers: { authorization: `Bearer ${tok}` } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.headers['content-type'], served, remoteType);
    assert.match(String(r.headers['content-security-policy']), /sandbox/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  }
  assert.ok(SAFE_MEDIA_TYPE.test('video/mp4; codecs="avc1.64001f"'));
  assert.ok(!SAFE_MEDIA_TYPE.test('video/mp4,text/html'));
  assert.ok(!SAFE_MEDIA_TYPE.test('image/svg+xml'));
});

test('FFmpeg gets a signed loopback URL for podcast media, the URL itself for other remote media', async () => {
  const m1 = db.get('SELECT * FROM media WHERE id = ?', 'um-m1')!;
  const input = ffmpegInput(m1)!;
  assert.match(input, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1\/internal\/remote-media\/um-m1\?sig=/);
  assert.equal(ffmpegInput(db.get('SELECT * FROM media WHERE id = ?', 'um-m2')!), 'http://provider.example/film.mkv');
  assert.equal(ffmpegInput({ id: 'x', path: '/media/a.mkv', remote_url: null }), '/media/a.mkv');

  contentType = 'audio/mpeg';
  const local = new URL(input);
  const ok = await app.inject({ method: 'GET', url: local.pathname + local.search });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.rawPayload, MP3);
  // A stream manifest instead of media: FFmpeg would follow the URLs inside, so the loopback route refuses it.
  body = Buffer.from('<?xml version="1.0"?><MPD profiles="urn:mpeg:dash:profile:isoff-live:2011"><BaseURL>http://10.0.0.1/</BaseURL></MPD>');
  try {
    assert.equal((await app.inject({ method: 'GET', url: local.pathname + local.search })).statusCode, 404);
  } finally {
    body = MP3;
  }
  // Wrong or missing signature, another media id, or a caller not on this machine: nothing.
  for (const url of [`${local.pathname}?sig=nope`, local.pathname, `/api/v1/internal/remote-media/um-m2${local.search}`]) {
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404, url);
  }
  assert.equal((await app.inject({ method: 'GET', url: local.pathname + local.search, remoteAddress: '192.168.1.20' })).statusCode, 404);
});

test('the loopback URL still refuses private addresses when they are not allowed', async () => {
  delete process.env.MEDIAMAX_ALLOW_PRIVATE_URLS;
  try {
    const local = new URL(ffmpegInput(db.get('SELECT * FROM media WHERE id = ?', 'um-m1')!)!);
    const r = await app.inject({ method: 'GET', url: local.pathname + local.search });
    assert.notEqual(r.statusCode, 200, 'a feed pointing at 127.0.0.1 is not fetched');
  } finally {
    process.env.MEDIAMAX_ALLOW_PRIVATE_URLS = '1';
  }
});
