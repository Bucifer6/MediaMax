// Phones and transcode size (DeviceProfile.maxOutputHeight), and player stalls reported with progress (kept on the
// session, shown in the admin's session details, logged when the session ends).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { listSessions, planCache, stopAllSessions, outputMaxHeight } = await import('../src/services/playback.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { buildApp } = await import('../src/app.ts');

const user = await createUser({ username: 'diaguser', password: 'pw-123456' });
const tok = issueToken(user.id, { deviceId: 'diag-iphone', deviceName: 'Test iPhone', platform: 'ios' }).token;
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});
const auth = { authorization: `Bearer ${tok}` };

// Probed media rows (the files are never read: decisions only, and a direct-play session).
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('diag-lib', 'Movies', 'movies', '[]', 0, ?)", now);
const aac = [{ index: 1, codec: 'aac', language: 'eng', title: null, channels: 2, default: true, formatLabel: 'AAC' }];
function film(id: string, o: { container: string; codec: string; bitrate: number }) {
  db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, 'diag-lib', 'movie', `Film ${id}`, id, now, now, 7_200_000);
  db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, bitrate, width, height, video_codec, audio, subs, mtime, probed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    `${id}-m`, id, `/nowhere/${id}.${o.container}`, o.container, 7_200_000, 50_000_000_000, o.bitrate, 3840, 2160, o.codec, JSON.stringify(aac), '[]', 1, now);
  return id;
}
const uhdMkv = film('uhd-mkv', { container: 'mkv', codec: 'mpeg4', bitrate: 60_000 });
const uhdHevc = film('uhd-hevc', { container: 'mp4', codec: 'hevc', bitrate: 30_000 });

/** What the iPhone app sends: decodes 4K HEVC, its screen is 1179 rows tall (maxOutputHeight rounds that up). */
const iphone = (maxOutputHeight?: number) => ({
  maxBitrate: null, maxWidth: 3840, maxHeight: 2160, videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac', 'ac3', 'eac3'],
  containers: ['mp4', 'm4v', 'mov'], supportsHls: true, player: 'avplayer', ...(maxOutputHeight ? { maxOutputHeight } : {}),
});
async function plan(itemId: string, deviceProfile: object) {
  planCache.invalidate();
  const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${itemId}/prepare`, headers: auth, payload: { metered: true, adaptive: true, measuredBandwidth: 40_000, deviceProfile } });
  assert.equal(r.statusCode, 200, r.body);
  const [entry] = [...(planCache as any).map.values()];
  return { method: r.json().method as string, plan: entry.plan };
}

test('a 4K film transcoded for a phone tops out at the screen\'s size, not 4K', async () => {
  const { method, plan: p } = await plan(uhdMkv, iphone(1080));
  assert.equal(method, 'transcode');
  assert.equal(p.ladder[0].height, 1080);
  const start = p.ladder.find((r: { id: number }) => r.id === p.startRendition) ?? p.ladder[0];
  assert.ok(start.height <= 1080, `starts at ${start.height}p`);
  // Without the screen size (older apps) the ladder still goes up to what the phone decodes.
  assert.equal((await plan(uhdMkv, iphone())).plan.ladder[0].height, 2160);
});

test('direct play still goes by what the device decodes, not its screen', async () => {
  assert.equal((await plan(uhdHevc, iphone(1080))).method, 'direct');
});

test('output height: maxOutputHeight is a 16:9 box, like the screen it describes', () => {
  assert.equal(outputMaxHeight({ maxHeight: 2160, maxWidth: 3840, maxOutputHeight: 1440 }, 3840, 2160), 1440);
  // A 2.39:1 film fills a 2560-wide box at 1070 rows.
  assert.equal(outputMaxHeight({ maxHeight: 2160, maxWidth: 3840, maxOutputHeight: 1440 }, 3840, 1606), 1070);
  assert.equal(outputMaxHeight({ maxHeight: 720, maxOutputHeight: 1080 }, 3840, 2160), 720, 'the decoder limit still applies');
  assert.equal(outputMaxHeight({ maxOutputHeight: null }, 3840, 2160), null);
});

const reasons = (sid: string) => listSessions().find((s) => s.id === sid)?.details?.stream.reasons ?? [];
const progress = (sid: string, body: object) => app.inject({ method: 'POST', url: `/api/v1/playback/sessions/${sid}/progress`, headers: auth, payload: { positionMs: 60_000, state: 'playing', ...body } });
async function session() {
  const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${uhdHevc}`, headers: auth, payload: { deviceProfile: iphone(1440) } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().method, 'direct');
  return r.json().sessionId as string;
}
const stallLines = () => recentLogLines(200).filter((l) => /stalled/.test(l));

test('stalls sent with progress show in the session details and are logged once when the session ends', async () => {
  const sid = await session();
  assert.equal((await progress(sid, {})).statusCode, 200);
  assert.deepEqual(reasons(sid).filter((r) => /stalled/.test(r)), [], 'no stalls, no line');
  await progress(sid, { stalls: 1, stallMs: 4200 });
  assert.ok(reasons(sid).includes('Player stalled once (4.2 s)'), reasons(sid).join(' | '));
  await progress(sid, { stalls: 3, stallMs: 19_640.4 });
  assert.ok(reasons(sid).includes('Player stalled 3 times (20 s in all)'), reasons(sid).join(' | '));
  // Nonsense is ignored, the last good figures stay.
  await progress(sid, { stalls: -2, stallMs: 'lots' });
  await progress(sid, { stalls: Number.NaN, stallMs: 1e3 });
  assert.ok(reasons(sid).includes('Player stalled 3 times (20 s in all)'), reasons(sid).join(' | '));
  const before = stallLines().length;
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/playback/sessions/${sid}`, headers: auth })).statusCode, 200);
  const lines = stallLines().slice(before);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /\[INFO\] playback: .*diaguser.*Test iPhone.*"Film uhd-hevc".*stalled 3 times \(20 s in all\)/);
});

test('a session that never stalled ends without a stall line', async () => {
  const sid = await session();
  await progress(sid, { stalls: 0, stallMs: 0 });
  const before = stallLines().length;
  await progress(sid, { state: 'stopped' });
  assert.equal(listSessions().some((s) => s.id === sid), false);
  assert.equal(stallLines().length, before);
});
