// The native Roku channel (apps/roku): its device headers, the link-code sign-in it uses, and how decide() treats the
// device profiles it builds at runtime (components/common/DeviceProfile.brs). What its player does is only read from the
// source: no BrightScript runner is set up in this repository.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { createUser, issueToken, authenticate, _resetLinks } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { decide } = await import('../src/services/playback.ts');

const app = await buildApp();
after(() => app.close());

const ROKU_HEADERS = {
  'x-kinora-device-id': 'roku-client-id-1',
  'x-kinora-device-name': 'Living Room Roku',
  'x-kinora-platform': 'roku',
  'x-kinora-version': '1.0.1',
};

test('Roku link-code sign-in keeps platform "roku" on the issued session', async () => {
  _resetLinks();
  const owner = await createUser({ username: 'roku-owner', password: 'pass1234' });
  const ownerTok = issueToken(owner.id, { deviceId: 'phone', deviceName: 'Phone', platform: 'ios' }).token;
  // The channel sends the device fields in the body as well as the headers.
  const req = await app.inject({
    method: 'POST', url: '/api/v1/auth/link/request', headers: ROKU_HEADERS,
    payload: { deviceId: 'roku-client-id-1', deviceName: 'Living Room Roku', platform: 'roku', appVersion: '1.0.1' },
  });
  assert.equal(req.statusCode, 200);
  const { code, pollToken } = req.json();
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/auth/link/poll?pollToken=${pollToken}` })).json().status, 'pending');
  const approve = await app.inject({ method: 'POST', url: '/api/v1/auth/link/approve', headers: { authorization: `Bearer ${ownerTok}` }, payload: { code } });
  assert.equal(approve.statusCode, 200);
  assert.equal(approve.json().deviceName, 'Living Room Roku');
  const poll = (await app.inject({ method: 'GET', url: `/api/v1/auth/link/poll?pollToken=${pollToken}` })).json();
  assert.equal(poll.status, 'linked');
  const ctx = authenticate(poll.token);
  assert.equal(ctx?.device.platform, 'roku');
  assert.equal(ctx?.device.deviceName, 'Living Room Roku');
  assert.equal(ctx?.device.appVersion, '1.0.1');
  _resetLinks();
});

test('password sign-in from Roku headers records the platform too', async () => {
  await createUser({ username: 'roku-viewer', password: 'pass1234' });
  const res = await app.inject({
    method: 'POST', url: '/api/v1/auth/login', headers: ROKU_HEADERS,
    payload: { username: 'roku-viewer', password: 'pass1234', deviceId: 'roku-client-id-2', deviceName: 'Bedroom Roku', platform: 'roku' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(authenticate(res.json().token)?.device.platform, 'roku');
});

/* -------------------------------------------- decide() with the profiles the channel sends -------------------------------------------- */

const media = (o: any = {}) => ({ id: 'm', container: 'mkv', durationMs: 1000, size: 1, bitrate: 6000, width: 1920, height: 1080, videoCodec: 'h264', resolutionLabel: '1080p', hdr: false, audioStreams: [], subtitleStreams: [], remote: false, ...o });
const track = (codec: string, channels = 6) => ({ index: 1, codec, language: 'eng', title: null, channels, default: true });
const opts = (audio: any) => ({ audio, burnSubs: false, forceTranscode: false, allowTranscode: true, userMaxBitrate: null, isAudioOnly: false });

/** Roku Express (HD, H.264 only) on a TV without a receiver. */
const hdRoku = {
  maxWidth: 1920, maxHeight: 1080, videoCodecs: ['h264'], tenBitCodecs: [], audioCodecs: ['aac', 'mp3', 'ac3'], audioPassthrough: ['ac3'],
  maxAudioChannels: 2, multichannelAudioCodecs: ['ac3'], containers: ['mp4', 'm4v', 'mov', 'mkv', 'mp3', 'm4a', 'aac', 'flac'],
  supportsHls: true, canSelectAudioTrack: false, videoRange: { hdr10: false, hdr10Plus: false, hlg: false, dolbyVision: false, hdrDisplay: false }, player: 'roku',
};
/** Roku Ultra (4K, HEVC / VP9 / AV1) on an HDR10 TV with an E-AC-3 soundbar. */
const ultra = {
  ...hdRoku, maxWidth: 3840, maxHeight: 2160, videoCodecs: ['h264', 'hevc', 'vp9', 'av1'], tenBitCodecs: ['hevc', 'vp9', 'av1'],
  audioCodecs: ['aac', 'mp3', 'ac3', 'eac3', 'flac'], audioPassthrough: ['ac3', 'eac3'], maxAudioChannels: 6, multichannelAudioCodecs: ['ac3', 'eac3', 'aac'],
  videoRange: { hdr10: true, hdr10Plus: false, hlg: true, dolbyVision: false, hdrDisplay: true },
};

test('Roku: H.264 MKV with AC-3 direct-plays', () => {
  assert.equal(decide(media(), hdRoku, opts(track('ac3'))).method, 'direct');
});

test('Roku: HEVC on an H.264-only model is transcoded, on a 4K model it direct-plays', () => {
  const hevc = media({ videoCodec: 'hevc', width: 3840, height: 2160, resolutionLabel: '4K', bitrate: 20000 });
  assert.equal(decide(hevc, hdRoku, opts(track('eac3'))).method, 'transcode');
  assert.equal(decide(hevc, ultra, opts(track('eac3'))).method, 'direct');
});

test('Roku: unsupported audio (DTS without passthrough) keeps the video and re-encodes only the audio', () => {
  const d = decide(media(), hdRoku, opts(track('dts')));
  assert.equal(d.method, 'remux');
  assert.equal(d.videoCopy, true);
  assert.equal(d.audioCopy, false);
});

test('Roku: AVI is remuxed to HLS', () => {
  assert.equal(decide(media({ container: 'avi' }), hdRoku, opts(track('aac', 2))).method, 'remux');
});

/* -------------------------------------------- the player, read from its source -------------------------------------------- */

const player = readFileSync(new URL('../../apps/roku/components/screens/PlayerScreen.brs', import.meta.url), 'utf8');
/** The lines of a sub or function of the player, without comments. */
const body = (name: string) => {
  const m = player.match(new RegExp(`^(?:sub|function) ${name}\\(.*\\n([\\s\\S]*?)^end (?:sub|function)`, 'm'));
  assert.ok(m, name);
  return m[1].replace(/^ *'.*\n/gm, '');
};
/** These stand in the text, one after the other. */
const inOrder = (text: string, ...parts: string[]) => {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is missing, or comes too early, in:\n${text}`);
    from = at + part.length;
  }
};

test('Roku: a conversion that has shown a picture starts again as it was; anything else is converted once', () => {
  const failed = body('onVideoError');
  assert.match(failed, /^ *if m\.sessionId = "" then return\n/, 'first: a second error of a stream that is already given up');
  inOrder(
    failed,
    'if m.convertedShown', 'if mayStartAgain()', 'stopSession()', 'requestPlayback(resumeAt, m.forced)', 'return',
    'else if not m.retried', 'stopSession()', 'requestPlayback(resumeAt, not isLive())', 'return',
    'roku.playbackFailed',
  );
  // What was asked for last is asked for again: a forced conversion stays one.
  assert.match(body('requestPlayback'), /^ *m\.forced = forceTranscode$/m);
});

test('Roku: starting again is for a film whose conversion has shown a picture, 5 times in 10 minutes', () => {
  // Live TV has the one try it had: its errors never come to the new rule.
  inOrder(body('onVideoState'), 'if state = "playing"', 'if not isLive() and getOr(m.info, "method", "") = "transcode" then m.convertedShown = true', 'else if state = "paused"');
  const may = body('mayStartAgain');
  inOrder(may, 'nowSeconds()', '< 600', 'm.startsAgain = recent', '>= 5 then return false', 'm.startsAgain.Push(now)', 'return true');
  // Another film, or another sound track or burned-in subtitle, is another conversion. The 5 times are not given back.
  for (const name of ['playNext', 'restartAtCurrentPosition']) {
    inOrder(body(name), 'm.convertedShown = false', 'requestPlayback(');
    assert.ok(!body(name).includes('m.startsAgain'), name);
  }
});

test('Roku: who has closed "Up next" to see the credits is not asked again in this film, also when it starts again', () => {
  inOrder(body('onKeyEvent'), 'if m.upNext.visible', 'm.upNextDismissed = true', 'hideUpNext()');
  // Every answer comes here: of a start again, and of another sound track or burned-in subtitle.
  assert.ok(!body('onPlaybackInfo').includes('m.upNextDismissed'), body('onPlaybackInfo'));
  inOrder(body('playNext'), 'm.upNextDismissed = false', 'requestPlayback(');
});
