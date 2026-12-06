// Content sniffing before FFmpeg: images get an explicit demuxer, untrusted media must be plain audio/video.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { imageDemuxer, isPlainMedia } = await import('../src/util/sniff.ts');
const { readZip, createZip } = await import('../src/util/zip.ts');
const { readLimited, TooLargeError } = await import('../src/util/net.ts');
const zlib = await import('node:zlib');

const MPD = '<?xml version="1.0"?><MPD profiles="urn:mpeg:dash:profile:isoff-live:2011"><BaseURL>file:///etc/x.mp4</BaseURL></MPD>';

test('images: a demuxer from the magic bytes, nothing for anything else', () => {
  assert.equal(imageDemuxer(Buffer.from('ffd8ffe000104a4649460001', 'hex')), 'jpeg_pipe');
  assert.equal(imageDemuxer(Buffer.from('89504e470d0a1a0a', 'hex')), 'png_pipe');
  assert.equal(imageDemuxer(Buffer.from('GIF89a......')), 'gif');
  assert.equal(imageDemuxer(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'webp_pipe');
  assert.equal(imageDemuxer(Buffer.from('\0\0\0\x1cftypavif\0\0\0\0')), 'mov');
  assert.equal(imageDemuxer(Buffer.from(MPD)), null);
  assert.equal(imageDemuxer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(imageDemuxer(Buffer.from('\0\0\0\x1cftypisom\0\0\0\0')), null, 'an MP4 is not a picture');
});

test('media: plain containers pass, manifests anywhere in the probe window do not', () => {
  const frame = Buffer.from('fffb9064', 'hex');
  assert.ok(isPlainMedia(Buffer.concat([frame, Buffer.alloc(1000)])));
  assert.ok(isPlainMedia(Buffer.from('\0\0\0\x18ftypM4A \0\0\0\0')));
  assert.ok(isPlainMedia(Buffer.from('OggS\0\x02rest')));
  assert.ok(isPlainMedia(Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(100)])));
  const id3 = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\x0a'), Buffer.alloc(10), frame, Buffer.alloc(100)]);
  assert.ok(isPlainMedia(id3), 'MP3 with an ID3 tag');
  assert.ok(!isPlainMedia(Buffer.from(MPD)));
  assert.ok(!isPlainMedia(Buffer.from('#EXTM3U\n#EXTINF:3,\nfile:///etc/passwd\n')));
  assert.ok(!isPlainMedia(Buffer.from('ffconcat version 1.0\nfile /etc/x.mp4\n')));
  assert.ok(!isPlainMedia(Buffer.concat([frame, Buffer.alloc(5000), Buffer.from(MPD)])), 'a manifest after a valid header still counts');
  assert.ok(!isPlainMedia(Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\x0a'), Buffer.alloc(10), Buffer.from(MPD)])), 'behind an ID3 tag too');
  assert.ok(!isPlainMedia(Buffer.alloc(0)));
});

test('zip: entries over the limit are skipped while inflating; a bomb never fills memory', () => {
  const big = Buffer.alloc(50 * 1024 * 1024, 0x41); // compresses to ~50 KB
  const zip = createZip([{ name: 'small.srt', data: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nhi\n') }, { name: 'bomb.srt', data: big }]);
  assert.ok(zip.length < 1024 * 1024);
  const out = readZip(zip, { maxEntry: 1024 * 1024 });
  assert.deepEqual([...out.keys()], ['small.srt']);
  assert.equal(readZip(zip).get('bomb.srt')!.length, big.length, 'no limits: everything (zips the server wrote itself)');
});

test('readLimited stops at the limit, after decompression too', async () => {
  const gz = zlib.gzipSync(Buffer.alloc(10 * 1024 * 1024));
  const res = new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip')));
  await assert.rejects(readLimited(res, 1024 * 1024), TooLargeError);
  assert.equal((await readLimited(new Response('hello'), 10)).toString(), 'hello');
  await assert.rejects(readLimited(new Response('x', { headers: { 'content-length': '99999999' } }), 10), TooLargeError);
});
