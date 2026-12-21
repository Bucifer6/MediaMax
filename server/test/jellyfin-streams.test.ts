/** Jellyfin apps: the stream index map, stream DTO order and external subtitle formats (pure). */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { jfStreamIndex, mediaStreamsDto, mediaSourceDto } = await import('../src/services/jellyfin/dto/media.ts');
const { externalSubtitleFormats } = await import('../src/services/jellyfin/deviceProfile.ts');

const audio = (index: number) => ({ index, codec: 'aac', language: 'eng', title: null, channels: 2, channelLayout: 'stereo', default: index === 1, formatLabel: '', atmos: false, dtsX: false });
const sub = (index: number, extra: object = {}) => ({ index, codec: 'subrip', language: 'eng', title: null, default: false, forced: false, external: false, ...extra });
const m: any = {
  id: 'm1', container: 'mp4', videoCodec: 'h264', width: 320, height: 240, durationMs: 1000, size: 1, bitrate: 1, edition: '', resolutionLabel: '240p',
  audioStreams: [audio(1), audio(4)], subtitleStreams: [sub(6), sub(1000, { external: true })],
};
const item: any = { id: 'i1', title: 'T', durationMs: 1000 };

test('Index is the array position; the map goes both ways', () => {
  const s = mediaStreamsDto(m, { itemGuid: 'a'.repeat(32), mediaGuid: 'b'.repeat(32), token: 't' });
  assert.deepEqual(s.map((x) => x.Index), [0, 1, 2, 3, 4]);
  assert.deepEqual(s.map((x) => x.Type), ['Video', 'Audio', 'Audio', 'Subtitle', 'Subtitle']);
  const map = jfStreamIndex(m);
  assert.equal(map.toVibe(2), 4); assert.equal(map.toVibe(4), 1000); assert.equal(map.toVibe(0), undefined); assert.equal(map.toVibe(9), undefined);
  assert.equal(map.toJf(6), 3); assert.equal(map.toJf(5), undefined);
  assert.equal(s[4].DisplayTitle, 'English - SUBRIP - External');
});

test('a subtitle with an unknown language is Unknown', () => {
  const s = mediaStreamsDto({ ...m, subtitleStreams: [sub(6, { language: 'und' })] }, { itemGuid: 'a'.repeat(32), mediaGuid: 'b'.repeat(32) });
  assert.equal(s[3].DisplayTitle, 'Unknown - SUBRIP');
});

test('TranscodingSubProtocol is http without a TranscodingUrl', () => {
  assert.equal(mediaSourceDto(item, m, null).TranscodingSubProtocol, 'http');
});

test('externalSubtitleFormats never throws and lower-cases', () => {
  assert.deepEqual(externalSubtitleFormats({ SubtitleProfiles: 'x' } as any), []);
  assert.deepEqual(externalSubtitleFormats({ SubtitleProfiles: [null, { Format: 5, Method: 'External' }, { Format: 'VTT', Method: 'External' }, { Format: 'ass', Method: 'Embed' }] } as any), ['vtt']);
});
