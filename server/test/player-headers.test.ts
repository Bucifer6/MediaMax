// What each kind of player gets from the server's own routes for the same film, as far as stream headers go. Its sound is copied where
// the player takes it, and then the film comes in fMP4, whose parts can't be played without a header: one with each part only for a
// player that asks for that (PlaybackRequest.headerPerPart), one for the whole film for everybody else, as before there was a choice.
// Who asks: web/src/player/deviceProfile.ts. The headers themselves: film-header-per-part.test.ts.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { PlaybackInfo, PlaybackRequest } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { getSession, stopAllSessions } = await import('../src/services/playback.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { buildApp } = await import('../src/app.ts');
const { castDeviceProfile } = await import('../../web/src/player/cast.ts');
const { fileFields, newFollow } = await import('../../web/src/player/fileFollow.ts');
const { buildCastRequest } = await import('../../web/src/player/warmupCore.ts');
const { fakeConverter, removeAll } = await import('./film-fake.ts');
const { CARD, from } = await import('./film-jobs.ts');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-player-headers-'));
const user = await createUser({ username: 'player-headers', password: 'pw-123456', isAdmin: true });
setJellyfinEnabled(true, user);
const PLENTY = { transcoding: { segmentSeconds: 4, maxConcurrent: 100, hwAccel: 'none' } as any };
updateSettings(PLENTY);
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(root);
});
afterEach(() => stopAllSessions());

const PARTS = 1800;
const now = new Date().toISOString();
db.insert('libraries', { id: 'players-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
let films = 0;
/** A film of two hours whose picture none of these players can take, with E-AC-3 sound. */
function film(): string {
  const id = `players-${++films}`;
  const file = path.join(root, `${id}.mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('items', { id, library_id: 'players-lib', type: 'movie', title: 'Film', sort_title: id, duration_ms: PARTS * 4000, added_at: now, updated_at: now });
  db.insert('media', {
    id: `${id}-m`, item_id: id, path: file, duration_ms: PARTS * 4000, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 8000, width: 1920, height: 1080, video_codec: 'vc1', hdr: 0, video_range: 'null', subs: '[]',
    audio: JSON.stringify([{ index: 1, codec: 'eac3', language: 'eng', title: null, channels: 6, default: true, formatLabel: 'E-AC-3' }]),
  });
  return id;
}

/** What a browser says that plays E-AC-3. */
const deviceProfile = { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac', 'eac3'] };
let devices = 0;
/** One device. Its token opens Vibe's own routes and those for Jellyfin apps. */
function device() {
  const { token } = issueToken(user.id, { deviceId: `players-${++devices}`, deviceName: 'Player', platform: 'web' });
  const send = async (method: string, url: string, sent?: object) => {
    const r = await fetch(`${base}${url}`, { method, headers: { authorization: `Bearer ${token}`, 'x-emby-token': token, ...(sent ? { 'content-type': 'application/json' } : {}) }, body: sent && JSON.stringify(sent) });
    return { status: r.status, text: await r.text() };
  };
  const get = async (url: string) => {
    const { status, text } = await send('GET', url);
    assert.equal(status, 200, `${url}: ${text}`);
    return text;
  };
  /** Asks for a film to be played, whatever the answer is. */
  const asks = (itemId: string, o: Partial<PlaybackRequest> = {}) => send('POST', `/api/v1/playback/${itemId}`, { startMs: 0, deviceProfile, ...o });
  return {
    send, get, asks,
    async start(itemId: string, o?: Partial<PlaybackRequest>): Promise<PlaybackInfo> {
      const { status, text } = await asks(itemId, o);
      assert.equal(status, 200, text);
      return JSON.parse(text);
    },
    /** How many headers and parts the list at an address has, after its first ones were fetched from the addresses in it. */
    async has(url: string) {
      const list = await get(url);
      const at = (name: string) => new URL(name, `${base}${url}`).href.slice(base.length);
      const headers = [...list.matchAll(/^#EXT-X-MAP:URI="([^"]+)"$/gm)].map((m) => m[1]);
      const parts = list.split('\n').filter((l) => l && !l.startsWith('#'));
      if (headers.length) assert.match(await get(at(headers[0])), /^init of the run from /);
      assert.match(await get(at(parts[0])), /^part 0 of the run from 0 /);
      return { headers: headers.length, parts: parts.length };
    },
  };
}
const jobOf = (sessionId: string) => getSession(sessionId)!.job!;
const error = (answer: { status: number; text: string }) => `${answer.status} ${JSON.parse(answer.text).error}`;

test('a header before each part only for a player that asks for it', async () => {
  fakeConverter();
  for (const adaptive of [false, true]) {
    for (const headerPerPart of [true, undefined]) {
      const d = device();
      const { sessionId, url, renditions } = await d.start(film(), { adaptive, headerPerPart });
      assert.equal(jobOf(sessionId).segmentType, 'fmp4', 'in MPEG-TS there are none');
      const lists = adaptive ? renditions!.map((r) => url.replace('master.m3u8', `r${r.id}.m3u8`)) : [url];
      assert.equal(lists.length > 1, adaptive);
      for (const list of lists) assert.deepEqual(await d.has(list), { headers: headerPerPart ? PARTS : 1, parts: PARTS }, `asked for one per part: ${!!headerPerPart}, ${lists.length} qualities`);
    }
  }
});

test('a Jellyfin app gets one header, as ever', async () => {
  fakeConverter();
  const d = device();
  const DeviceProfile = JSON.parse(fs.readFileSync(new URL('./fixtures/jellyfin/swiftfin-avplayer-profile.json', import.meta.url), 'utf8'));
  const { status, text } = await d.send('POST', `/jellyfin/Items/${toGuid('item', film())}/PlaybackInfo`, { DeviceProfile });
  assert.equal(status, 200, text);
  const { PlaySessionId, MediaSources: [{ TranscodingUrl }] } = JSON.parse(text);
  assert.equal(jobOf(PlaySessionId).segmentType, 'fmp4', 'in MPEG-TS there are none');
  assert.deepEqual(await d.has(`/jellyfin${TranscodingUrl}`), { headers: 1, parts: PARTS });
});

test('a Chromecast\'s film has none', async () => {
  fakeConverter();
  const d = device();
  const { sessionId, url } = await d.start(film(), buildCastRequest({ startMs: 0, file: fileFields(newFollow(), 'start'), burn: false, deviceProfile: castDeviceProfile() }));
  assert.equal(jobOf(sessionId).segmentType, 'mpegts');
  assert.deepEqual(await d.has(url), { headers: 0, parts: PARTS });
});

test('after "start again" the same device starts at once, also when the server is full', async (t) => {
  // The machine that goes on with the film writes another header: it says where its run began.
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 4 } : {}));
  updateSettings({ transcoding: { maxConcurrent: 1 } as any });
  t.after(() => updateSettings(PLENTY));
  const [d, somebodyElse] = [device(), device()];
  const id = film();
  const old = await d.start(id);
  Object.assign(jobOf(old.sessionId), { chain: [CARD, { ...softwareTarget(), entryId: 'cpu' }], hw: 'nvenc' });
  const file = (s: PlaybackInfo, name: string) => s.url.replace('master.m3u8', name);
  for (const name of ['init.mp4', 'seg0.m4s', 'seg1.m4s', 'seg2.m4s', 'seg3.m4s']) await d.get(file(old, name));
  // The film that it has is as good as used up.
  const report = async () => (await d.send('POST', `/api/v1/playback/sessions/${old.sessionId}/progress`, { positionMs: 15_500, state: 'paused' })).text;
  assert.equal(await report(), '{"ok":true}');
  assert.equal(error(await d.send('GET', file(old, 'seg4.m4s'))), '410 start_again');
  assert.equal(await report(), '{"ok":true}', 'its session goes on until the new one is there');
  assert.equal(error(await somebodyElse.asks(id)), '503 transcoder_busy', 'the server is full');
  const again = await d.start(id, { startMs: 15_500 });
  assert.equal(again.startMs, 15_500);
  assert.match(await d.get(file(again, 'seg3.m4s')), /^part 3 of the run from 3 /);
  assert.deepEqual(from(fake), [0, 4, 3]);
});
