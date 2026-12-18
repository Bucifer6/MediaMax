// The three code-scanning alerts of December 2026, held as behaviour: backup ids never leave <data>/backups (#324),
// the transcode playlist is sent as a playlist with nothing from the request in it but the signed token (#323), and
// the administrator's folder picker lists folder names only, for administrators only, one folder at a time (#322).
// Also js/path-injection on the DJ clip cache: clip paths are built by clipPath() and stay inside <cache>/dj-clips.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { backupPath, createBackup } = await import('../src/services/backup.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
const admin = await createUser({ username: 'codeql-admin', password: 'pass1234', isAdmin: true });
const viewer = await createUser({ username: 'codeql-viewer', password: 'pass1234' });
const adminTok = issueToken(admin.id, { deviceId: 'codeql-a', deviceName: 'A', platform: 'web' }).token;
const viewerTok = issueToken(viewer.id, { deviceId: 'codeql-v', deviceName: 'V', platform: 'web' }).token;
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-codeql-'));
after(async () => {
  stopAllSessions();
  await app.close();
  fs.rmSync(scratch, { recursive: true, force: true });
});

/* ------------------------------ #324: backup ids ------------------------------ */

const bait = path.join(config.dataDir, 'mediamax-escape.tar.gz');
fs.writeFileSync(bait, 'outside');

test('backupPath refuses anything that is not a plain backup name inside backups/', () => {
  for (const id of ['../mediamax-escape.tar.gz', 'vibe-a/../../mediamax-escape.tar.gz', 'vibe-a\\..\\..\\x.tar.gz',
    'mediamax-escape.tar.gz\n', 'mediamax-escape.tar.gz\0', bait, '', '.', '..']) {
    assert.throws(() => backupPath(id), (e: { statusCode?: number }) => e.statusCode === 404, JSON.stringify(id));
  }
});

test('an administrator cannot delete, download or restore a file outside backups/ by encoding the id', async () => {
  for (const id of ['..%2Fmediamax-escape.tar.gz', 'vibe-a%2F..%2F..%2Fmediamax-escape.tar.gz', 'mediamax-escape.tar.gz%0A']) {
    for (const [method, suffix] of [['DELETE', ''], ['GET', '/download'], ['POST', '/download-ticket'], ['POST', '/restore']] as const) {
      const r = await app.inject({
        method, url: `/api/v1/admin/backups/${id}${suffix}`,
        headers: { 'content-type': 'application/json', ...bearer(adminTok) }, payload: method === 'POST' ? '{}' : undefined,
      });
      assert.equal(r.statusCode, 404, `${method} ${id}${suffix}`);
    }
  }
  assert.equal(fs.readFileSync(bait, 'utf8'), 'outside');
});

test('a real backup still resolves inside backups/ and deletes', async () => {
  const made = await createBackup();
  assert.equal(path.dirname(backupPath(made.id)), path.join(config.dataDir, 'backups'));
  const r = await app.inject({ method: 'DELETE', url: `/api/v1/admin/backups/${made.id}`, headers: bearer(adminTok) });
  assert.equal(r.statusCode, 200, r.body);
  assert.throws(() => backupPath(made.id), (e: { statusCode?: number }) => e.statusCode === 404);
});

/* ------------------------------ #323: the transcode playlist ------------------------------ */

test('the transcode playlist is a playlist (type, nosniff) and nothing from the request puts markup in it', async () => {
  const lib = path.join(scratch, 'films');
  fs.mkdirSync(lib);
  // mpeg4 at 1280x720 is transcoded as one variant: the VOD playlist the alert points at.
  const made = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=20', '-f', 'lavfi',
    '-i', 'sine=d=20', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'mpeg4', '-c:a', 'aac', path.join(lib, 'Transcode One (2021).mkv')]);
  assert.equal(made.status, 0, String(made.stderr));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('codeql-films', 'Films', 'movies', ?, 0, '2026-01-01')", JSON.stringify([lib]));
  await scanLibrary('codeql-films');
  const itemId = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'codeql-films'")!.id;
  const PAYLOAD = '<script>alert(1)</script>';

  // A hostile segment length (an administrator's setting) and start point (the viewer's own request).
  await app.inject({ method: 'PUT', url: '/api/v1/settings', headers: bearer(adminTok), payload: { transcoding: { segmentSeconds: PAYLOAD } } });
  const s = await app.inject({ method: 'POST', url: `/api/v1/playback/${itemId}`, headers: bearer(viewerTok), payload: { startMs: PAYLOAD, forceTranscode: true } });
  assert.equal(s.statusCode, 200, s.body);
  const { sessionId, url, method } = s.json();
  assert.equal(method, 'transcode');

  const m = await app.inject({ url: `/api/v1/stream/hls/${sessionId}/master.m3u8`, headers: bearer(viewerTok) });
  assert.equal(m.statusCode, 200, m.body);
  assert.equal(m.headers['content-type'], 'application/vnd.apple.mpegurl');
  assert.equal(m.headers['x-content-type-options'], 'nosniff');
  assert.match(m.body, /#EXT-X-PLAYLIST-TYPE:VOD/, 'the VOD playlist answered');
  assert.match(m.body, /#EXT-X-TARGETDURATION:\d+\n/);
  assert.doesNotMatch(m.body, /[<>"']/, 'no markup characters at all');

  // With the token in the address, the token written back into the playlist is the server-signed one, URI-encoded.
  const urlTok = new URL(url, 'http://x').searchParams.get('token')!;
  const viaQuery = await app.inject({ url: `/api/v1/stream/hls/${sessionId}/master.m3u8?token=${encodeURIComponent(urlTok)}` });
  assert.equal(viaQuery.statusCode, 200, viaQuery.body);
  assert.equal(viaQuery.headers['content-type'], 'application/vnd.apple.mpegurl');
  assert.doesNotMatch(viaQuery.body, /[<>"']/);
  assert.ok(viaQuery.body.includes(`?token=${encodeURIComponent(urlTok)}`));

  // A token the server did not sign is refused before anything is written back.
  for (const forged of [PAYLOAD, `mmd_${PAYLOAD}.zzzz.${'A'.repeat(43)}`, `mmu_${PAYLOAD}.zzzz.${'A'.repeat(43)}`,
    urlTok.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))]) {
    const r = await app.inject({ url: `/api/v1/stream/hls/${sessionId}/master.m3u8?token=${encodeURIComponent(forged)}` });
    assert.equal(r.statusCode, 401, forged);
    assert.match(String(r.headers['content-type']), /application\/json/);
    assert.doesNotMatch(r.body, /[<>]/, 'nothing from the token is written back');
  }
  // A file name the server does not serve is refused with fixed text, never echoed. (Any *.m3u8 name is this same
  // playlist, checked above.)
  for (const name of [`${PAYLOAD}.ts`, `seg${PAYLOAD}.m4s`]) {
    const odd = await app.inject({ url: `/api/v1/stream/hls/${sessionId}/${encodeURIComponent(name)}`, headers: bearer(viewerTok) });
    assert.equal(odd.statusCode, 404, name);
    assert.match(String(odd.headers['content-type']), /application\/json/);
    assert.doesNotMatch(odd.body, /[<>]/);
  }
});

/* ------------------------------ #322: the folder picker ------------------------------ */

const browse = (p: string) => `/api/v1/system/browse?path=${encodeURIComponent(p)}`;

test('the folder picker is for administrators only, and not with a token in the address', async () => {
  assert.equal((await app.inject({ url: browse('/etc') })).statusCode, 401);
  assert.equal((await app.inject({ url: browse('/etc'), headers: bearer(viewerTok) })).statusCode, 403);
  // Address tokens open CORS (for players), so the refusal itself is what keeps another site out here.
  const viaTok = await app.inject({ url: `${browse('/etc')}&token=${adminTok}`, headers: { origin: 'https://elsewhere.example' } });
  assert.equal(viaTok.statusCode, 403, viaTok.body);
  assert.ok(!viaTok.body.includes('"path"'), 'no listing in the refusal');
  const other = await app.inject({ url: browse('/etc'), headers: { ...bearer(adminTok), origin: 'https://elsewhere.example' } });
  assert.equal(other.headers['access-control-allow-origin'], undefined, 'another site cannot read the answer');
});

test('the folder picker lists folder names only: no files, no dot entries, no contents', async () => {
  const root = path.join(scratch, 'pick');
  fs.mkdirSync(path.join(root, 'Movies'), { recursive: true });
  fs.mkdirSync(path.join(root, '.hidden-dir'));
  fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP-SECRET-CONTENT');
  fs.writeFileSync(path.join(root, '.env'), 'X=1');
  const r = await app.inject({ url: browse(root), headers: bearer(adminTok) });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json().map((e: { name: string }) => e.name), ['..', 'Movies'], 'the way up, then folders only');
  assert.ok(!r.body.includes('TOP-SECRET-CONTENT'));
});

test('a repeated ?path= is a bad request, not a server error', async () => {
  const r = await app.inject({ url: '/api/v1/system/browse?path=/etc&path=/tmp', headers: bearer(adminTok) });
  assert.equal(r.statusCode, 400, r.body);
  const one = await app.inject({ url: browse(scratch), headers: bearer(adminTok) });
  assert.equal(one.statusCode, 200, one.body);
});

/* --------------------- js/path-injection: DJ clip cache paths --------------------- */

test('clipPath and getClip refuse anything but a lower-case 32-hex id, and a real clip resolves inside the cache', async () => {
  const { clipPath, getClip } = await import('../src/services/dj/clips.ts');
  const dir = path.join(config.cacheDir, 'dj-clips');
  fs.mkdirSync(dir, { recursive: true });
  const good = 'ab12cd34ef56ab12cd34ef56ab12cd34';
  const bad = ['../x', `../${good}`, `${good.slice(0, 8)}/../${good.slice(0, 8)}`, `a\\${good.slice(1)}`, good.toUpperCase(), good.slice(1), `${good}0`, `${good}\n`, `${good.slice(0, 31)}\0`, '', '..'];
  for (const id of bad) {
    assert.equal(clipPath(dir, id, 'flac'), null, JSON.stringify(id));
    assert.equal(clipPath(dir, id, 'json'), null, JSON.stringify(id));
    assert.equal(getClip(id), null, JSON.stringify(id));
  }
  assert.equal(clipPath(dir, good, 'wav'), path.join(dir, `${good}.wav`));
  fs.writeFileSync(path.join(dir, `${good}.json`), JSON.stringify({ id: good, from: 'a', to: 'b', format: 'flac' }));
  fs.writeFileSync(path.join(dir, `${good}.flac`), 'x');
  try {
    const clip = getClip(good);
    assert.ok(clip, 'a stored clip is found');
    assert.ok(clip.file.startsWith(dir + path.sep), clip.file);
    assert.equal(clip.file, path.join(dir, `${good}.flac`));
  } finally {
    fs.rmSync(path.join(dir, `${good}.json`), { force: true });
    fs.rmSync(path.join(dir, `${good}.flac`), { force: true });
  }
});

test('GET /dj/clip/:id answers 404 for ids that are not clip keys, encoded traversal included', async () => {
  const good = 'ab12cd34ef56ab12cd34ef56ab12cd34';
  for (const id of ['..%2Fx', '%2e%2e%2f%2e%2e%2fetc%2fpasswd', `..%2F${good}`, good.toUpperCase(), good.slice(1), `${good}0`, `a%5C${good.slice(1)}`]) {
    const r = await app.inject({ url: `/api/v1/dj/clip/${id}`, headers: bearer(adminTok) });
    assert.equal(r.statusCode, 404, `${id}: ${r.statusCode} ${r.body}`);
  }
});
