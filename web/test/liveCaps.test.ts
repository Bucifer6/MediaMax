// Live TV: what the web player tells the server it decodes (LivePlayRequest.capabilities), the TV-mode opt-in "Decode
// live TV on this device", and the server's refusals (tuners in use, no signal, encoders busy) in the interface language.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const env = { ua: '', tvMode: false, hevc: true, nativeHevc: false };
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { get userAgent() { return env.ua; }, languages: ['en'], language: 'en' },
});
const hevcType = (t: string) => /hvc1|hev1/.test(t);
(globalThis as Record<string, unknown>).window = {
  MediaSource: { isTypeSupported: (t: string) => !hevcType(t) || env.hevc },
};
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as Record<string, unknown>).document = {
  documentElement: { lang: 'en', classList: { contains: (c: string) => c === 'tv' && env.tvMode } },
  createElement: () => ({ canPlayType: (t: string) => (hevcType(t) && env.nativeHevc ? 'maybe' : '') }),
};

const { liveDecodeCapabilities, liveDecodeCapabilitiesFor, liveDecodeOnThisDevice, liveTileCapabilities, setLiveDecodeOnThisDevice } = await import('../src/player/capabilities.ts');
const { liveErrorMessage, startWatchStep, tileFatalStep, watchPicture } = await import('../src/player/liveStart.ts');
const { ApiRequestError } = await import('../src/api/client.ts');
const i18n = await import('../src/i18n/index.ts');

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WEBOS = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager';
const TIZEN = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) 76.0.3809.146/6.0 TV Safari/537.36';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const FIRE_TV_SILK = 'Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/124.3.1 like Chrome/124.0.6367.219 Safari/537.36';

test('liveDecodeCapabilitiesFor: H.264 always, HEVC when MSE takes it, never MPEG-2; interlaced as the setting says', () => {
  assert.deepEqual(liveDecodeCapabilitiesFor({ hevc: true, decode: true }), { videoCodecs: ['h264', 'hevc'], interlaced: true });
  assert.deepEqual(liveDecodeCapabilitiesFor({ hevc: false, decode: true }), { videoCodecs: ['h264'], interlaced: true });
  assert.deepEqual(liveDecodeCapabilitiesFor({ hevc: true, decode: false }), { videoCodecs: ['h264', 'hevc'], interlaced: false });
  assert.deepEqual(liveDecodeCapabilitiesFor({ hevc: false, decode: false }), { videoCodecs: ['h264'], interlaced: false });
});

test('liveDecodeCapabilities: desktop and Android TV browsers decode interlaced; Samsung, LG and Hisense leave it to the server until it is turned on', () => {
  env.ua = CHROME;
  env.tvMode = false;
  env.hevc = true;
  assert.deepEqual(liveDecodeCapabilities(), { videoCodecs: ['h264', 'hevc'], interlaced: true });
  env.hevc = false;
  const desktop = liveDecodeCapabilities();
  assert.deepEqual(desktop, { videoCodecs: ['h264'], interlaced: true });
  assert.ok(!desktop.videoCodecs.includes('mpeg2video'), 'hls.js / MSE never decodes MPEG-2');

  for (const ua of [WEBOS, TIZEN]) {
    env.ua = ua;
    env.tvMode = true;
    assert.equal(liveDecodeCapabilities().interlaced, false, ua);
  }
  // A Fire TV / Android TV browser in TV mode took copies before 1.0.28 (no 'broadcast'): it still does by default.
  env.ua = FIRE_TV_SILK;
  assert.equal(liveDecodeCapabilities().interlaced, true);
  env.tvMode = false;
  assert.equal(liveDecodeCapabilities().interlaced, true, 'the same browser out of TV mode');

  // "Decode live TV on this device", kept on this device either way.
  env.ua = WEBOS;
  env.tvMode = true;
  assert.equal(liveDecodeOnThisDevice(), false, 'off by default on LG');
  setLiveDecodeOnThisDevice(true);
  assert.equal(store.get('mediamax.liveDecode'), '1');
  assert.equal(liveDecodeOnThisDevice(), true);
  assert.equal(liveDecodeCapabilities().interlaced, true);
  setLiveDecodeOnThisDevice(false);
  assert.equal(store.get('mediamax.liveDecode'), '0');
  assert.equal(liveDecodeCapabilities().interlaced, false);
  env.ua = FIRE_TV_SILK;
  assert.equal(liveDecodeCapabilities().interlaced, false, 'turned off by hand on a Fire TV browser: the server deinterlaces');
  store.delete('mediamax.liveDecode');
  assert.equal(liveDecodeOnThisDevice(), true, 'unset again: the platform default');

  // Safari plays HLS natively: its own HEVC answer counts there (not elsewhere).
  env.ua = SAFARI;
  env.tvMode = false;
  env.hevc = false;
  env.nativeHevc = true;
  assert.deepEqual(liveDecodeCapabilities(), { videoCodecs: ['h264', 'hevc'], interlaced: true });
  env.ua = CHROME;
  assert.deepEqual(liveDecodeCapabilities().videoCodecs, ['h264'], 'canPlayType is not our engine in Chrome');
  env.nativeHevc = false;
});

test('multiview tiles take interlaced video as it comes, on TVs too: copies (shared with other viewers), not one encoder per tile', () => {
  // A TV with "Decode live TV on this device" off: the full-screen player leaves deinterlacing to the server…
  env.ua = WEBOS;
  env.tvMode = true;
  env.hevc = false;
  assert.equal(liveDecodeOnThisDevice(), false);
  assert.equal(liveDecodeCapabilities().interlaced, false);
  // …but a tile is copied: a 4-tile multiview re-encoded took all 4 encoders and a second tuner for a shared channel.
  const tile = liveTileCapabilities();
  assert.deepEqual(tile, { videoCodecs: ['h264'], interlaced: true });
  assert.ok(!tile.videoCodecs.includes('mpeg2video'), 'MPEG-2 is still re-encoded');
  env.ua = TIZEN;
  assert.equal(liveTileCapabilities().interlaced, true);
  env.ua = FIRE_TV_SILK;
  assert.equal(liveTileCapabilities().interlaced, true);
  // HEVC as the player says; desktop the same as the full-screen player.
  env.hevc = true;
  assert.deepEqual(liveTileCapabilities().videoCodecs, ['h264', 'hevc']);
  env.ua = CHROME;
  env.tvMode = false;
  assert.deepEqual(liveTileCapabilities(), liveDecodeCapabilities());
});

test('live start errors: tuners in use, no signal and encoders busy in the interface language; other errors keep the server text', async () => {
  i18n.syncLocale('en');
  assert.equal(liveErrorMessage(new ApiRequestError(503, 'tuner_busy', 'All the tuners on "HDHR" are in use (recordings, other viewers or other apps). Stop one and try again.')),
    'All the tuners are in use. Stop another channel or recording, then try again.');
  assert.equal(liveErrorMessage(new ApiRequestError(502, 'no_signal', '"HDHR" could not tune "PRO TV HD": check the aerial or cable.')), 'This channel has no signal right now.');
  assert.equal(liveErrorMessage(new ApiRequestError(503, 'transcoder_busy', 'The server is busy transcoding other streams. Try again shortly.')),
    'The server is busy converting other streams. Try again shortly.');
  assert.equal(liveErrorMessage(new ApiRequestError(502, 'stream_failed', 'The channel did not start: the source refused the stream (HTTP 5XX)')),
    'The channel did not start: the source refused the stream (HTTP 5XX)');
  assert.equal(liveErrorMessage(new ApiRequestError(404, 'constructor', 'Not found')), 'Not found', 'only known codes');
  assert.equal(liveErrorMessage(new Error('Failed to fetch')), 'Failed to fetch');
  // An IPTV provider's connection limit is not about tuners: its own message.
  const iptv = 'All 1 connection(s) to "MyProvider" are in use. Stop another live stream and try again.';
  assert.equal(liveErrorMessage(new ApiRequestError(503, 'source_busy', iptv)),
    "All the connections this channel's provider allows are in use. Stop another channel or recording, then try again.");
  i18n.syncLocale('ro');
  await i18n.ensureLocale('ro');
  assert.equal(liveErrorMessage(new ApiRequestError(503, 'tuner_busy', 'x')), 'Toate tunerele sunt ocupate. Oprește alt canal sau o înregistrare, apoi încearcă din nou.');
  i18n.syncLocale(null);
});

test('start watch (20 s): no progress or sound without a picture steps down to the re-encode; a refusal never gets here', () => {
  const at = (o: Partial<Parameters<typeof startWatchStep>[0]>) => startWatchStep({ moved: false, picture: null, isHls: true, step: false, catchup: false, ...o });
  // Playing with a picture, or a radio station / channel not loaded yet (picture unknown): leave it.
  assert.equal(at({ moved: true, picture: true }), null);
  assert.equal(at({ moved: true, picture: null }), null);
  // Stuck: MPEG-TS → HLS remux → re-encode → error.
  assert.equal(at({ isHls: false, step: false }), true);
  assert.equal(at({ isHls: true, step: false }), 'reencode');
  assert.equal(at({ isHls: true, step: true }), 'reencode');
  assert.equal(at({ step: 'reencode' }), 'error');
  // Sound but no picture (an MPEG-2 channel in a browser that can't decode it): the same steps…
  assert.equal(at({ moved: true, picture: false, isHls: false, step: false }), true);
  assert.equal(at({ moved: true, picture: false }), 'reencode');
  // …but a re-encode that still shows no picture keeps its sound instead of an error over it.
  assert.equal(at({ moved: true, picture: false, step: 'reencode' }), null);
  // Catch-up never restarts as a re-encode (the programme would start again).
  assert.equal(at({ catchup: true }), 'error');
  assert.equal(at({ catchup: true, moved: true, picture: false }), null);
});

test('start watch picture: unknown for radio, a channel not loaded, or a stream straight from the provider (maybe an audio-only station)', () => {
  const pic = (o: Partial<Parameters<typeof watchPicture>[0]>) => watchPicture({ loaded: true, radio: false, direct: false, videoWidth: 0, ...o });
  // The server's own stream (always video): sound with a black picture is the MPEG-2 case → re-encode.
  assert.equal(pic({}), false);
  assert.equal(pic({ videoWidth: 1920 }), true);
  assert.equal(startWatchStep({ moved: true, picture: pic({}), isHls: true, step: false, catchup: false }), 'reencode');
  // Not known to carry video: an audio-only HLS station from an M3U / Xtream source not flagged radio (proxy off) played
  // for ever before; asking for a re-encode of it (the server maps a video stream) failed at 20 s.
  assert.equal(pic({ direct: true }), null);
  assert.equal(startWatchStep({ moved: true, picture: pic({ direct: true }), isHls: true, step: false, catchup: false }), null);
  assert.equal(pic({ radio: true }), null);
  assert.equal(pic({ loaded: false }), null);
  assert.equal(pic({ direct: true, videoWidth: 1280 }), null);
  // A direct stream whose clock never moved still steps down (as before).
  assert.equal(startWatchStep({ moved: false, picture: pic({ direct: true }), isHls: true, step: false, catchup: false }), 'reencode');
});

test('multiview tile failure: MPEG-TS → HLS; an HLS copy that never played → re-encode once; otherwise the error', () => {
  assert.equal(tileFatalStep({ kind: 'mpegts', step: false, played: false }), true);
  assert.equal(tileFatalStep({ kind: 'native', step: false, played: true }), true);
  assert.equal(tileFatalStep({ kind: 'hls', step: false, played: false }), 'reencode');
  assert.equal(tileFatalStep({ kind: 'hls', step: true, played: false }), 'reencode');
  assert.equal(tileFatalStep({ kind: 'hls', step: 'reencode', played: false }), null, 'only once');
  assert.equal(tileFatalStep({ kind: 'hls', step: false, played: true }), null, 'a dropout after playing is not a decode problem');
  assert.equal(tileFatalStep({ kind: 'mpegts', step: true, played: false }), null);
  assert.equal(tileFatalStep({ kind: 'unsupported', step: false, played: false }), null);
});
