// Live TV on this device (src/player/liveCaps.ts): what the player says it decodes (sent with the play request as
// `capabilities`), the "Decode live TV on this device" default, channels remembered as needing the server's re-encode,
// and start errors by code. Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  forgetLiveReencode,
  liveDecodeCapabilities,
  liveDecodeDefault,
  liveDecodeOn,
  liveReencodeKey,
  liveReencodeRemembered,
  liveStartErrorText,
  rememberLiveReencode,
} from '../src/player/liveCaps.ts';
import { ApiError } from '../src/api/client.ts';
import { syncLocale, t } from '../src/i18n/index.ts';

test('capabilities: nothing without the native module (Expo Go): the server keeps its platform rule', () => {
  assert.equal(liveDecodeCapabilities(null, 'android', true), undefined);
  assert.equal(liveDecodeCapabilities(undefined, 'ios', false), undefined);
});

test('capabilities: the live codecs the device lists, H.264 always, in a fixed order', () => {
  const table = [
    // [listed by the native module, platform, setting, expected codecs]
    [['h264', 'hevc', 'mpeg2video', 'vp9', 'dolby-vision'], 'android', true, ['h264', 'hevc', 'mpeg2video']],
    [['HEVC', 'AV1'], 'androidtv', true, ['h264', 'hevc', 'av1']],
    [[], 'android', false, ['h264']],
    [['hevc', 'mpeg2video'], 'ios', false, ['h264']],
    [['mpeg2video', 'hevc', 'av1'], 'tvos', true, ['h264']],
  ];
  for (const [listed, platform, setting, codecs] of table) {
    const caps = liveDecodeCapabilities({ videoCodecs: listed }, platform, setting);
    assert.deepEqual(caps, { videoCodecs: codecs, interlaced: setting }, `${platform} ${listed.join(',')}`);
  }
});

test('capabilities: iPhone / iPad / Apple TV send H.264 only, whatever the list says', () => {
  // Live HLS is MPEG-TS segments; AVPlayer takes HEVC / AV1 only in fMP4 and has no MPEG-2 decoder. A copied HEVC
  // tuner channel would fail (or keep loading) before the re-encode fallback.
  for (const p of ['ios', 'tvos']) {
    assert.deepEqual(liveDecodeCapabilities({ videoCodecs: ['mpeg2video', 'hevc', 'av1', 'h264'] }, p, true).videoCodecs, ['h264'], p);
  }
  assert.deepEqual(liveDecodeCapabilities({ videoCodecs: ['mpeg2video', 'hevc', 'av1'] }, 'android', true).videoCodecs, ['h264', 'hevc', 'av1', 'mpeg2video']);
});

test('capabilities: interlaced follows the device setting', () => {
  assert.equal(liveDecodeCapabilities({ videoCodecs: ['h264'] }, 'android', true).interlaced, true);
  assert.equal(liveDecodeCapabilities({ videoCodecs: ['h264'] }, 'android', false).interlaced, false);
});

test('the device setting: on for Android phones and TVs, off for Apple devices, a saved choice wins', () => {
  assert.equal(liveDecodeDefault('android'), true);
  assert.equal(liveDecodeDefault('androidtv'), true);
  assert.equal(liveDecodeDefault('ios'), false);
  assert.equal(liveDecodeDefault('tvos'), false);
  assert.equal(liveDecodeOn(null, 'android'), true);
  assert.equal(liveDecodeOn(undefined, 'ios'), false);
  assert.equal(liveDecodeOn(true, 'ios'), true);
  assert.equal(liveDecodeOn(false, 'androidtv'), false);
});

test('re-encode remembered per server and channel for the app session; Retry forgets it', () => {
  const a = liveReencodeKey('https://home.example', 'ch1');
  const b = liveReencodeKey('https://home.example', 'ch2');
  const c = liveReencodeKey('https://other.example', 'ch1');
  assert.equal(liveReencodeRemembered(a), false);
  rememberLiveReencode(a);
  assert.equal(liveReencodeRemembered(a), true);
  assert.equal(liveReencodeRemembered(b), false, 'another channel');
  assert.equal(liveReencodeRemembered(c), false, 'the same channel id on another server');
  forgetLiveReencode(a);
  assert.equal(liveReencodeRemembered(a), false);
});

test('start errors: a code the server names reads in the interface language; anything else keeps its message', () => {
  syncLocale('en');
  assert.equal(liveStartErrorText(new ApiError(503, 'tuner_busy', 'All tuners are in use'), 'fallback'), t('web.livePlayer.tunerBusy'));
  assert.equal(liveStartErrorText(new ApiError(502, 'no_signal', 'No signal'), 'fallback'), t('web.livePlayer.noSignal'));
  assert.equal(liveStartErrorText(new ApiError(503, 'transcoder_busy', 'Busy'), 'fallback'), t('web.livePlayer.transcoderBusy'));
  assert.equal(liveStartErrorText(new ApiError(502, 'stream_failed', 'The stream could not start'), 'fallback'), 'The stream could not start');
  // An IPTV provider's connection limit is not about tuners: its own message.
  const iptv = 'All 1 connection(s) to "MyProvider" are in use. Stop another live stream and try again.';
  assert.equal(liveStartErrorText(new ApiError(503, 'source_busy', iptv), 'fallback'), t('web.livePlayer.sourceBusy'));
  assert.notEqual(t('web.livePlayer.sourceBusy'), t('web.livePlayer.tunerBusy'));
  assert.equal(liveStartErrorText(new Error(''), 'fallback'), 'fallback');
  assert.equal(liveStartErrorText('boom', 'fallback'), 'fallback');
  assert.equal(liveStartErrorText(null, 'fallback'), 'fallback');
  const english = t('web.livePlayer.tunerBusy');
  syncLocale('fr');
  const french = liveStartErrorText(new ApiError(503, 'tuner_busy', 'All tuners are in use'), 'fallback');
  syncLocale('en');
  assert.notEqual(french, english, 'translated at the time it is shown, not fixed in English');
  assert.notEqual(french, 'All tuners are in use');
});
