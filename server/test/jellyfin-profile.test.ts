/** Jellyfin apps: an app's DeviceProfile (real Android TV and Swiftfin bodies) mapped to Vibe's DeviceProfile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MediaSource, VideoRangeInfo } from '@mediamax/shared';

const { toVibeProfile, audioDirectProfile, hlsAudioCodecs } = await import('../src/services/jellyfin/deviceProfile.ts');

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (f: string) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures/jellyfin', f), 'utf8'));
const atvSdr = fx('androidtv-sdr-profile.json');
const swiftfin = fx('swiftfin-avplayer-profile.json');

const media: MediaSource = {
  id: 'm1', container: 'mkv', durationMs: 60_000, size: 1, bitrate: 8000, width: 1920, height: 1080, videoCodec: 'h264',
  resolutionLabel: '1080p', hdr: false, audioStreams: [], subtitleStreams: [], remote: false, edition: null, videoRange: null,
};
const range = (over: Partial<VideoRangeInfo>): VideoRangeInfo => ({
  hdrFormat: 'sdr', fallback: null, label: 'SDR', bitDepth: 8, pixFmt: null, codecProfile: null, colorTransfer: null,
  colorPrimaries: null, colorSpace: null, frameRate: 24, dolbyVision: null, masteringDisplay: null, contentLight: null, ...over,
});
const hevcHdr: MediaSource = {
  ...media, videoCodec: 'hevc', hdr: true, width: 3840, height: 2160,
  videoRange: range({ hdrFormat: 'hdr10', fallback: 'hdr10', label: 'HDR10', bitDepth: 10, codecProfile: 'Main 10' }),
};

test('Android TV on a 1080p SDR panel: HEVC HDR10 film', () => {
  const { profile: p } = toVibeProfile(atvSdr, { maxStreamingBitrate: 120_000_000, client: 'Jellyfin for Android TV', media: hevcHdr });
  assert.ok(p.containers!.includes('mkv'));
  assert.ok(p.videoCodecs!.includes('hevc'));
  assert.equal(p.maxBitrate, 120_000);
  assert.deepEqual(p.videoRange, { hdr10: false, hlg: false, hdr10Plus: false, dolbyVision: false }); // SDR TV: HDR goes to transcode
  assert.ok(p.tenBitCodecs!.includes('hevc')); // from VideoProfile 'main 10', not VideoBitDepth
  assert.notEqual(p.maxHeight, 0); // the missing VC1 decoder doesn't limit HEVC
  assert.equal(p.maxHeight, 1080);
  assert.equal(p.maxWidth, 1920);
  assert.equal(p.supportsHls, true);
  assert.equal(p.player, 'exoplayer');
  assert.equal(p.canSelectAudioTrack, true);
  assert.equal(p.maxAudioChannels, 8); // AudioChannels LessThanEqual 8 (the HLS profile names none)
  assert.ok(p.audioCodecs!.includes('truehd') && p.audioCodecs!.includes('eac3'));
});

test('Android TV: an H.264 film; the profile bitrate without an override; subtitle formats', () => {
  const r = toVibeProfile(atvSdr, { client: 'Jellyfin for Android TV', media: { ...media, videoCodec: 'h264', videoRange: range({ bitDepth: 8, codecProfile: 'High' }) } });
  const h264 = r.profile;
  assert.ok(!(h264.tenBitCodecs ?? []).includes('hevc'));
  assert.ok(!(h264.tenBitCodecs ?? []).includes('h264'), 'no High 10 decoder');
  assert.equal(h264.maxBitrate, 100_000);
  assert.equal(h264.videoRange, undefined, 'no VideoRangeType condition for H.264');
  assert.deepEqual([...r.subtitleFormats].sort(), ['dvb', 'pgs', 'srt', 'vobsub', 'vtt']);
});

test('Android TV: a codec it has no decoder for (VideoProfile Equals none) is not direct-playable', () => {
  const vc1 = toVibeProfile(atvSdr, { client: 'Jellyfin for Android TV', media: { ...media, videoCodec: 'vc1' } }).profile;
  assert.ok(!vc1.videoCodecs!.includes('vc1'));
  assert.ok(vc1.videoCodecs!.includes('h264'));
});

test('Android TV: an HLG film is not touched by the HDR exclude list (its ApplyConditions do not match)', () => {
  const hlg = toVibeProfile(atvSdr, { client: 'Jellyfin for Android TV', media: { ...hevcHdr, height: 1080, width: 1920, videoRange: range({ hdrFormat: 'hlg', fallback: 'hlg', bitDepth: 10, codecProfile: 'Main 10' }) } }).profile;
  assert.equal(hlg.videoRange, undefined);
});

test('Swiftfin (AVPlayer): HEVC in mp4 is not direct-played (Vibe has no codec tag: hev1 risk)', () => {
  const sw = toVibeProfile(swiftfin, { client: 'Swiftfin iOS', media: { ...media, videoCodec: 'hevc', container: 'mp4' } }).profile;
  assert.ok(!sw.containers!.includes('mp4') || !sw.videoCodecs!.includes('hevc')); // hev1 risk: no direct play
  assert.ok(!sw.containers!.includes('mov') && !sw.containers!.includes('m4v'));
  assert.equal(sw.player, undefined);
  assert.equal(sw.maxAudioChannels, 8);
  assert.equal(sw.maxBitrate, 120_000);
  const h264 = toVibeProfile(swiftfin, { client: 'Swiftfin iOS', media: { ...media, container: 'mp4' } }).profile;
  assert.ok(h264.containers!.includes('mp4'), 'H.264 keeps mp4');
});

test('Swiftfin (AVPlayer): HDR10 and Dolby Vision through its VideoRangeType list', () => {
  const p = toVibeProfile(swiftfin, { client: 'Swiftfin tvOS', media: hevcHdr }).profile;
  assert.deepEqual(p.videoRange, { hdr10: true, hlg: true, hdr10Plus: true, dolbyVision: true });
  assert.ok(p.tenBitCodecs!.includes('hevc'));
  const h = toVibeProfile(swiftfin, { client: 'Swiftfin tvOS', media: { ...media, videoRange: range({ codecProfile: 'High' }) } }).profile;
  assert.equal(h.videoRange?.hdr10, false, 'H.264: SDR and DOVIWithSDR only');
  assert.equal(h.videoRange?.hlg, false);
});

test('Dolby Vision only when the app lists plain DOVI (DOVIWith… means the base layer is shown)', () => {
  const dp = (value: string) => ({
    DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4', VideoCodec: 'hevc', AudioCodec: 'aac' }],
    CodecProfiles: [{ Type: 'Video', Codec: 'hevc', Conditions: [{ Condition: 'EqualsAny', Property: 'VideoRangeType', Value: value, IsRequired: false }] }],
  });
  const base = toVibeProfile(dp('SDR|HDR10|HLG|DOVIWithHDR10|DOVIWithHLG|DOVIWithSDR|DOVIWithHDR10Plus'), { client: 'Swiftfin iOS', media: hevcHdr }).profile;
  assert.deepEqual(base.videoRange, { hdr10: true, hlg: true, hdr10Plus: false, dolbyVision: false });
  const dovi = toVibeProfile(dp('SDR|HDR10|DOVIWithHDR10|DOVI'), { client: 'Swiftfin iOS', media: hevcHdr }).profile;
  assert.equal(dovi.videoRange?.dolbyVision, true);
});

test('no profile: defaults only, no range or size limits', () => {
  const r = toVibeProfile(undefined, { client: 'x' });
  assert.equal(r.profile.videoRange, undefined);
  assert.equal(r.profile.maxHeight, undefined);
  assert.deepEqual(r.subtitleFormats, []);
  const noMedia = toVibeProfile(atvSdr, { client: 'Jellyfin for Android TV' }).profile;
  assert.equal(noMedia.videoRange, undefined);
  assert.equal(noMedia.maxHeight, undefined);
  assert.equal(noMedia.maxWidth, undefined);
});

test('condition types: NotEquals lists unsupported values; VideoBitDepth caps 10-bit', () => {
  const dp = {
    DirectPlayProfiles: [{ Type: 'Video', Container: 'mkv', VideoCodec: 'h265', AudioCodec: 'aac' }],
    CodecProfiles: [
      { Type: 'Video', Codec: 'hevc', Conditions: [{ Condition: 'NotEquals', Property: 'VideoRangeType', Value: 'DOVI|DOVIInvalid', IsRequired: false }] },
      { Type: 'Video', Codec: 'hevc', Conditions: [{ Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false }] },
    ],
  };
  const p = toVibeProfile(dp, { client: 'x', media: hevcHdr }).profile;
  assert.deepEqual(p.videoCodecs, ['hevc']);
  assert.equal(p.supportsHls, false);
  assert.deepEqual(p.videoRange, { hdr10: true, hlg: true, hdr10Plus: true, dolbyVision: false }, 'DOVIWith… values are base-layer only: not Dolby Vision');
  assert.ok(!(p.tenBitCodecs ?? []).includes('hevc'));
});

const flac: MediaSource = {
  ...media, container: 'flac', videoCodec: null, width: null, height: null,
  audioStreams: [{ index: 0, codec: 'flac', language: null, title: null, channels: 2, default: true }],
};
test('audio: an Audio direct-play entry without a container matches any container', () => {
  assert.deepEqual(audioDirectProfile([{ containers: [], codecs: ['aac', 'flac', 'mp3'] }], flac), { containers: ['flac'], audioCodecs: ['flac'] });
  assert.deepEqual(audioDirectProfile([{ containers: ['m4a'], codecs: ['aac'] }], { ...flac, container: 'mp4', audioStreams: [{ ...flac.audioStreams[0], codec: 'aac' }] }), { containers: ['mp4'], audioCodecs: ['aac'] });
  assert.deepEqual(audioDirectProfile([{ containers: ['mp3'], codecs: ['mp3'] }], flac), { containers: [], audioCodecs: [] });
  const m4aOpus = { ...flac, container: 'm4a', audioStreams: [{ ...flac.audioStreams[0], codec: 'opus' }] };
  assert.deepEqual(audioDirectProfile([{ containers: ['m4a'], codecs: ['aac'] }, { containers: ['webm'], codecs: ['opus'] }], m4aOpus), { containers: [], audioCodecs: [] });
  assert.deepEqual(audioDirectProfile([{ containers: [], codecs: [] }], { ...flac, container: null as any }).containers.includes('flac'), false);
});
test("audio media: Android TV's and Swiftfin's profiles direct-play FLAC; video media unchanged", () => {
  assert.deepEqual(toVibeProfile(atvSdr, { client: 'Android TV', media: flac }).profile.containers, ['flac']);
  assert.deepEqual(toVibeProfile(swiftfin, { client: 'Swiftfin', media: flac }).profile.containers, ['flac']);
  assert.ok(!toVibeProfile(swiftfin, { client: 'Swiftfin', media: { ...flac, container: 'ogg', audioStreams: [{ ...flac.audioStreams[0], codec: 'opus' }] } }).profile.audioCodecs!.includes('opus'));
});

test('hlsAudioCodecs', () => {
  assert.deepEqual(hlsAudioCodecs({ TranscodingProfiles: [{ Type: 'Audio', Protocol: 'hls', AudioCodec: 'aac' }, { Type: 'Video', Protocol: 'hls', AudioCodec: 'AAC,ac3,EAC3' }] } as any), ['aac', 'ac3', 'eac3']);
  for (const dp of [undefined, {}, { TranscodingProfiles: 'x' }, { TranscodingProfiles: [null, { Type: 'Video', Protocol: 'hls', AudioCodec: 5 }] }])
    assert.deepEqual(hlsAudioCodecs(dp as any), [], JSON.stringify(dp));
});
