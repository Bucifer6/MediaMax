// POST /dj/clip renders a transition clip, GET /dj/clip/:id serves it; both check who may hear the tracks.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { setClipQueueWaitForTest, setClipRenderLimitForTest } = await import('../src/services/dj/clips.ts');

const now = new Date().toISOString();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcr-'));
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'dcr-lib', 'Music', 'music', JSON.stringify([dir]), now);
for (const id of ['dcr-a', 'dcr-b']) {
  db.insert('items', { id, library_id: 'dcr-lib', type: 'track', title: id, sort_title: id, added_at: now, updated_at: now });
  db.insert('media', { id: `${id}-m`, item_id: id, path: path.join(dir, `${id}.flac`), duration_ms: 240000 });
  fs.writeFileSync(path.join(dir, `${id}.flac`), id);
}
db.insert('items', { id: 'dcr-album', library_id: 'dcr-lib', type: 'album', title: 'Album', sort_title: 'album', added_at: now, updated_at: now });
db.insert('items', { id: 'dcr-gone', library_id: 'dcr-lib', type: 'track', title: 'gone', sort_title: 'gone', added_at: now, updated_at: now });
db.insert('media', { id: 'dcr-gone-m', item_id: 'dcr-gone', path: path.join(dir, 'missing.flac'), duration_ms: 240000 });

const token = async (name: string, extra: Record<string, unknown> = {}) => {
  const u = await createUser({ username: name, password: 'pw-123456', ...extra });
  return `Bearer ${issueToken(u.id, { deviceId: name, deviceName: 'test', platform: 'web' }).token}`;
};
const auth = await token('dcr-user');
const blind = await token('dcr-blind', { libraryIds: [] });
const home = await token('dcr-home', { allowRemote: false });

// A stand-in ffmpeg: a clip render (FLAC/WAV out) writes the file after `delay` seconds; anything else fails at once.
const delayFile = path.join(dir, 'delay');
fs.writeFileSync(delayFile, '0');
const fake = path.join(dir, 'ffmpeg.sh');
fs.writeFileSync(fake, `#!/bin/sh\nfor a; do last="$a"; done\ncase "$last" in *.flac|*.wav) sleep "$(cat ${delayFile})"; printf 0123456789 > "$last";; *) exit 1;; esac\n`, { mode: 0o755 });
const real = config.ffmpeg;
config.ffmpeg = fake;
const app = await buildApp();
after(async () => {
  config.ffmpeg = real;
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const transition = (over: Record<string, unknown> = {}) => ({
  mixOutMs: 200000, mixInMs: 8000, crossfadeMs: 12000, tempoRatio: 1, style: 'fade', keyMatch: 'unknown', bpmDelta: null, ...over,
});
const post = (authz: string, body: unknown, remoteAddress = '127.0.0.1') =>
  app.inject({ method: 'POST', url: '/api/v1/dj/clip', headers: { authorization: authz }, payload: body as object, remoteAddress });
// GETs the URL exactly as given (the clip's `url` is what the phone loads, so nothing is added to it here).
const get = (authz: string, url: string, headers: Record<string, string> = {}, remoteAddress = '127.0.0.1') =>
  app.inject({ method: 'GET', url, headers: { authorization: authz, ...headers }, remoteAddress });
const body = (over: Record<string, unknown> = {}) => ({ from: 'dcr-a', to: 'dcr-b', transition: transition(), ...over });
const skip = { skip: process.platform === 'win32' && 'shell script ffmpeg' };

test('POST /dj/clip renders and GET serves the bytes, with ranges', skip, async () => {
  const r = await post(auth, body());
  assert.equal(r.statusCode, 200, r.body);
  const c = r.json();
  assert.equal(c.url, `/api/v1/dj/clip/${c.id}`);
  assert.equal(c.format, 'flac');
  for (const k of ['aStartMs', 'leadMs', 'transitionMs', 'totalMs', 'ratio', 'bStartMs']) assert.equal(typeof c[k], 'number', k);
  assert.equal(c.transition.pitchShiftSemitones, undefined);
  const g = await get(auth, c.url);
  assert.equal(g.statusCode, 200);
  assert.equal(g.headers['content-type'], 'audio/flac');
  assert.equal(g.headers['cache-control'], 'private, max-age=3600');
  assert.equal(g.headers['accept-ranges'], 'bytes');
  assert.equal(g.body, '0123456789');
  const part = await get(auth, c.url, { range: 'bytes=2-4' });
  assert.equal(part.statusCode, 206);
  assert.equal(part.body, '234');
  // A WAV request is its own clip, served as WAV.
  const w = (await post(auth, body({ format: 'wav' }))).json();
  assert.equal(w.format, 'wav');
  assert.equal((await get(auth, w.url)).headers['content-type'], 'audio/wav');
});

test('the clip url is the full API path: fetched exactly as returned, it is the audio (not the web app)', skip, async () => {
  const c = (await post(auth, body({ leadMs: 4000 }))).json();
  // The phone loads `absolute(url)`, which adds only the server address: the url must already carry /api/v1.
  assert.ok(c.url.startsWith('/api/v1/'), c.url);
  const g = await app.inject({ method: 'GET', url: c.url, headers: { authorization: auth } });
  assert.equal(g.statusCode, 200, g.body);
  assert.equal(g.headers['content-type'], 'audio/flac');
  assert.equal(g.body, '0123456789');
});

test('/dj/status says clips are available', async () => {
  const r = await app.inject({ method: 'GET', url: '/api/v1/dj/status', headers: { authorization: auth } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().clips, true);
});

test('a user who cannot see the tracks gets no clip, and no cached one either', skip, async () => {
  assert.ok([403, 404].includes((await post(blind, body())).statusCode));
  const c = (await post(auth, body())).json();
  assert.ok([403, 404].includes((await get(blind, c.url)).statusCode));
});

test('home-network-only accounts get no clips remotely', skip, async () => {
  const r = await post(home, body(), '8.8.8.8');
  assert.equal(r.statusCode, 403, r.body);
  assert.equal(r.json().error, 'remote_not_allowed');
  const c = (await post(home, body(), '192.168.1.5')).json();
  const g = await get(home, c.url, {}, '8.8.8.8');
  assert.equal(g.statusCode, 403, g.body);
  assert.equal((await get(home, c.url, {}, '192.168.1.5')).statusCode, 200);
});

test('bad requests: a non-track, a bad transition, a bad format, a missing file', skip, async () => {
  assert.equal((await post(auth, body({ to: 'dcr-album' }))).statusCode, 400);
  assert.equal((await post(auth, body({ transition: transition({ crossfadeMs: 5 }) }))).statusCode, 400);
  assert.equal((await post(auth, body({ transition: transition({ mixOutMs: 999999 }) }))).statusCode, 400);
  assert.equal((await post(auth, body({ format: 'mp3' }))).statusCode, 400);
  assert.equal((await post(auth, { from: 'dcr-a' })).statusCode, 400);
  assert.equal((await post(auth, body({ to: 'dcr-gone' }))).statusCode, 404);
});

test('GET of an unknown or evicted clip is 404', skip, async () => {
  assert.equal((await get(auth, '/api/v1/dj/clip/' + '0'.repeat(32))).statusCode, 404);
  assert.equal((await get(auth, '/api/v1/dj/clip/not-an-id')).statusCode, 404);
  const c = (await post(auth, body({ leadMs: 3000 }))).json();
  for (const f of fs.readdirSync(path.join(config.cacheDir, 'dj-clips'))) if (f.startsWith(c.id)) fs.rmSync(path.join(config.cacheDir, 'dj-clips', f));
  assert.equal((await get(auth, c.url)).statusCode, 404);
});

test('a busy server answers 503 with Retry-After', skip, async () => {
  fs.writeFileSync(delayFile, '1');
  setClipRenderLimitForTest(1);
  setClipQueueWaitForTest(100);
  try {
    const [x, y] = await Promise.all([post(auth, body({ leadMs: 2500 })), post(auth, body({ leadMs: 3500 }))]);
    const codes = [x.statusCode, y.statusCode].sort();
    assert.deepEqual(codes, [200, 503]);
    const busy = x.statusCode === 503 ? x : y;
    assert.equal(busy.json().error, 'busy');
    assert.ok(Number(busy.headers['retry-after']) >= 1);
  } finally {
    setClipRenderLimitForTest(2);
    setClipQueueWaitForTest(8000);
    fs.writeFileSync(delayFile, '0');
  }
});
