/**
 * Content sniffing for files that came from users or from the internet before they reach FFmpeg. FFmpeg picks its
 * demuxer from the bytes, not the file name: a ".jpg" or ".mp3" that is really a DASH manifest makes it fetch any URL
 * (including the LAN) or read any local media file. So untrusted images are opened with an explicit demuxer chosen
 * from their magic bytes, and untrusted audio/video must start like a plain media file and carry no manifest.
 */

const ascii = (buf: Uint8Array, at: number, s: string) => buf.length >= at + s.length && [...s].every((c, i) => buf[at + i] === c.charCodeAt(0));

/** The FFmpeg demuxer for a raster image (JPEG, PNG, GIF, WebP, BMP, AVIF/HEIF), or null for anything else. */
export function imageDemuxer(buf: Uint8Array): string | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg_pipe';
  if (ascii(buf, 0, '\x89PNG\r\n\x1a\n')) return 'png_pipe';
  if (ascii(buf, 0, 'GIF87a') || ascii(buf, 0, 'GIF89a')) return 'gif';
  if (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'WEBP')) return 'webp_pipe';
  if (ascii(buf, 0, 'BM')) return 'bmp_pipe';
  if (ascii(buf, 4, 'ftyp') && ['avif', 'avis', 'mif1', 'msf1', 'heic', 'heix'].some((b) => ascii(buf, 8, b))) return 'mov';
  return null;
}

/** The file extension for an image's content (uploads are saved by what they are, not by what they're called). */
export function imageExtension(buf: Uint8Array): '.jpg' | '.png' | '.gif' | '.webp' | null {
  const d = imageDemuxer(buf);
  return d === 'jpeg_pipe' ? '.jpg' : d === 'png_pipe' ? '.png' : d === 'gif' ? '.gif' : d === 'webp_pipe' ? '.webp' : null;
}

/** Length of a leading ID3v2 tag (FFmpeg skips it before probing), or 0. */
function id3Length(buf: Uint8Array): number {
  if (!ascii(buf, 0, 'ID3') || buf.length < 10) return 0;
  return 10 + (((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f)) + (buf[5] & 0x10 ? 10 : 0);
}

/**
 * True when `head` (the first ~1 MB of a file: FFmpeg's probe window) starts like an ordinary audio or video file
 * (MP3/AAC, MP4/M4A/MOV, Ogg, FLAC, WAV/AVI, Matroska/WebM, MPEG-TS, AIFF, ASF/WMA) and holds no DASH, HLS or concat
 * manifest anywhere FFmpeg's probe would see it.
 */
export function isPlainMedia(head: Uint8Array): boolean {
  let off = id3Length(head);
  // After an ID3 tag the audio must still start like audio: FFmpeg skips the tag and probes whatever follows, so a tag
  // in front of a text format (SDP, IMF…) would otherwise pass. Some encoders leave zero padding after the tag.
  if (off > 0) while (off < head.length && off < 64 * 1024 + id3Length(head) && head[off] === 0) off++;
  if (off >= head.length) return false;
  const b = head.subarray(off);
  const plain =
    (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || // MPEG audio / ADTS frame (also after an ID3 tag)
    ascii(b, 4, 'ftyp') || ascii(b, 0, 'OggS') || ascii(b, 0, 'fLaC') || ascii(b, 0, 'RIFF') || ascii(b, 0, 'FORM') ||
    (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) || // EBML (Matroska / WebM)
    (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75) || // ASF
    (b[0] === 0x47 && b.length > 188 && b[188] === 0x47); // MPEG-TS
  if (!plain) return false;
  return !opensOtherSources(head);
}

/**
 * True when FFmpeg's probe could take these bytes for a manifest or session description that makes it open other
 * URLs, files or network ports (DASH, HLS, concat, SDP, IMF), whatever the file is named.
 */
export function opensOtherSources(head: Uint8Array): boolean {
  const text = Buffer.from(head.buffer, head.byteOffset, head.byteLength).toString('latin1').toLowerCase();
  return ['<mpd', '#extm3u', 'ffconcat', 'c=in ip', '<compositionplaylist', '<assetmap'].some((m) => text.includes(m));
}

/** How much of a file to read for `isPlainMedia` (FFmpeg's probe buffer tops out at 1 MiB). */
export const PROBE_WINDOW = (1 << 20) + 4096;
