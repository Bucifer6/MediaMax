/**
 * Subtitle OCR, the picture side (pure, unit-tested): ffmpeg writes every change of a bitmap subtitle track as a
 * grayscale PGM frame (black text on white, see engine.ts); this module reads that stream, finds where the text is,
 * tells repeated frames apart from new ones and cuts each text block out (with a white margin, enlarged when small)
 * for Tesseract. No I/O here.
 */

/** An 8-bit grayscale picture, row by row. */
export interface GrayFrame {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Pixels darker than this are drawn (text, outline, box); the background is pure white. */
export const INK = 250;

/* ------------------------------------ PGM ------------------------------------ */

const isSpace = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;

/**
 * The header of a binary PGM ("P5") at `offset`: size, maximum value and where the pixels start. Null when the
 * buffer ends inside the header (wait for more data). Throws on anything that isn't an 8-bit PGM.
 */
export function pgmHeader(buf: Uint8Array, offset = 0): { width: number; height: number; maxval: number; dataOffset: number } | null {
  if (buf.length - offset < 2) return null;
  if (buf[offset] !== 0x50 || buf[offset + 1] !== 0x35) throw new Error('Not a binary PGM frame');
  let i = offset + 2;
  const nums: number[] = [];
  while (nums.length < 3) {
    // Whitespace and "#" comments between the fields.
    while (i < buf.length && (isSpace(buf[i]) || buf[i] === 0x23)) {
      if (buf[i] === 0x23) while (i < buf.length && buf[i] !== 0x0a) i++;
      else i++;
    }
    if (i >= buf.length) return null;
    let n = 0;
    let digits = 0;
    while (i < buf.length && buf[i] >= 0x30 && buf[i] <= 0x39) {
      n = n * 10 + (buf[i] - 0x30);
      i++;
      if (++digits > 6) throw new Error('Bad PGM header');
    }
    if (i >= buf.length) return null;
    if (!digits || !isSpace(buf[i])) throw new Error('Bad PGM header');
    nums.push(n);
  }
  // Exactly one whitespace byte separates the maximum value from the pixels.
  const [width, height, maxval] = nums;
  if (!width || !height || maxval < 1 || maxval > 255) throw new Error(`Unsupported PGM (${width}x${height}, max ${maxval})`);
  return { width, height, maxval, dataOffset: i + 1 };
}

/** One PGM picture from a buffer (tests, files). */
export function parsePgm(buf: Uint8Array): GrayFrame {
  const h = pgmHeader(buf);
  if (!h || buf.length < h.dataOffset + h.width * h.height) throw new Error('Truncated PGM');
  return { width: h.width, height: h.height, data: buf.slice(h.dataOffset, h.dataOffset + h.width * h.height) };
}

export function encodePgm(f: GrayFrame): Buffer {
  const head = Buffer.from(`P5\n${f.width} ${f.height}\n255\n`, 'ascii');
  return Buffer.concat([head, Buffer.from(f.data.buffer, f.data.byteOffset, f.width * f.height)]);
}

/**
 * Splits a stream of concatenated PGM frames (ffmpeg's image2pipe) into frames, however the chunks are cut. Chunks
 * are only joined once a whole frame has arrived (a 1080p frame is 2 MB in pipe-sized pieces).
 */
export class PgmStream {
  private chunks: Buffer[] = [];
  private len = 0;
  private head: { width: number; height: number; dataOffset: number; size: number } | null = null;

  push(chunk: Uint8Array): GrayFrame[] {
    if (chunk.length) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      this.len += chunk.length;
    }
    const out: GrayFrame[] = [];
    for (;;) {
      if (!this.head) {
        const start = this.peek(64);
        const h = pgmHeader(start);
        if (!h) {
          if (start.length >= 64) throw new Error('Bad PGM header');
          break;
        }
        this.head = { width: h.width, height: h.height, dataOffset: h.dataOffset, size: h.dataOffset + h.width * h.height };
      }
      const h = this.head;
      if (this.len < h.size) break;
      const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks, this.len);
      // Frames handed out point into `all`; the rest is a view of it too, never written to.
      out.push({ width: h.width, height: h.height, data: all.subarray(h.dataOffset, h.size) });
      const rest = all.subarray(h.size);
      this.chunks = rest.length ? [rest] : [];
      this.len = rest.length;
      this.head = null;
    }
    return out;
  }

  /** Bytes still waiting for the rest of a frame. */
  get pending(): number {
    return this.len;
  }

  private peek(n: number): Buffer {
    if (!this.chunks.length) return Buffer.alloc(0);
    if (this.chunks[0].length >= n || this.chunks.length === 1) return this.chunks[0].subarray(0, n);
    const joined = Buffer.concat(this.chunks, this.len);
    this.chunks = [joined];
    return joined.subarray(0, n);
  }
}

/* ------------------------------- finding text -------------------------------- */

/** The smallest box around every drawn pixel, or null for a blank frame. */
export function inkBox(f: GrayFrame, threshold = INK): Box | null {
  let x0 = f.width;
  let y0 = -1;
  let x1 = -1;
  let y1 = -1;
  const d = f.data;
  for (let y = 0; y < f.height; y++) {
    const row = y * f.width;
    let first = -1;
    for (let x = 0; x < f.width; x++) {
      if (d[row + x] < threshold) {
        first = x;
        break;
      }
    }
    if (first < 0) continue;
    let last = first;
    for (let x = f.width - 1; x > first; x--) {
      if (d[row + x] < threshold) {
        last = x;
        break;
      }
    }
    if (y0 < 0) y0 = y;
    y1 = y;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
  }
  return y0 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Separate text blocks: rows with ink, grouped where the empty gap between them is smaller than `minGap` (lines of
 * one subtitle stay together; a sign at the top and dialogue at the bottom don't). Specks are dropped.
 */
export function inkRegions(f: GrayFrame, opts: { threshold?: number; minGap?: number; minPixels?: number } = {}): Box[] {
  const threshold = opts.threshold ?? INK;
  const minGap = opts.minGap ?? Math.max(8, Math.round(f.height * 0.08));
  const minPixels = opts.minPixels ?? 12;
  const rows = new Uint32Array(f.height);
  for (let y = 0; y < f.height; y++) {
    let n = 0;
    const row = y * f.width;
    for (let x = 0; x < f.width; x++) if (f.data[row + x] < threshold) n++;
    rows[y] = n;
  }
  const bands: [number, number][] = [];
  let start = -1;
  let lastInk = -1;
  for (let y = 0; y < f.height; y++) {
    if (!rows[y]) continue;
    if (start < 0) start = y;
    else if (y - lastInk - 1 >= minGap) {
      bands.push([start, lastInk]);
      start = y;
    }
    lastInk = y;
  }
  if (start >= 0) bands.push([start, lastInk]);
  const out: Box[] = [];
  for (const [a, b] of bands) {
    let pixels = 0;
    let x0 = f.width;
    let x1 = -1;
    for (let y = a; y <= b; y++) {
      pixels += rows[y];
      const row = y * f.width;
      for (let x = 0; x < x0; x++) if (f.data[row + x] < threshold) { x0 = x; break; }
      for (let x = f.width - 1; x > x1; x--) if (f.data[row + x] < threshold) { x1 = x; break; }
    }
    if (pixels < minPixels || x1 < x0) continue;
    out.push({ x: x0, y: a, w: x1 - x0 + 1, h: b - a + 1 });
  }
  return out;
}

/**
 * What the frame shows, as a comparable key: the ink box and which pixels in it are drawn (one bit each). Two frames
 * with the same key show the same text even if its brightness differs (a fade in or out is one subtitle).
 */
export function inkSignature(f: GrayFrame, box: Box, threshold = INK): Buffer {
  const bits = Buffer.alloc(16 + Math.ceil((box.w * box.h) / 8));
  bits.writeUInt32LE(box.x, 0);
  bits.writeUInt32LE(box.y, 4);
  bits.writeUInt32LE(box.w, 8);
  bits.writeUInt32LE(box.h, 12);
  let i = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    const row = y * f.width;
    for (let x = box.x; x < box.x + box.w; x++, i++) if (f.data[row + x] < threshold) bits[16 + (i >> 3)] |= 1 << (i & 7);
  }
  return bits;
}

/** How dark the drawn pixels are in total (the clearest frame of a fade has the most). */
export function inkWeight(f: GrayFrame, box: Box): number {
  let sum = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    const row = y * f.width;
    for (let x = box.x; x < box.x + box.w; x++) sum += 255 - f.data[row + x];
  }
  return sum;
}

/**
 * Cut `box` out with a white `margin` around it (padding beyond the picture's edges), enlarged `scale` times with
 * bilinear filtering: Tesseract reads best with some white space and letters at least ~20 px tall.
 */
export function cropText(f: GrayFrame, box: Box, margin: number, scale = 1): GrayFrame {
  const sw = box.w + margin * 2;
  const sh = box.h + margin * 2;
  const src = new Uint8Array(sw * sh).fill(255);
  for (let y = 0; y < box.h; y++) {
    const sy = box.y + y;
    if (sy < 0 || sy >= f.height) continue;
    for (let x = 0; x < box.w; x++) {
      const sx = box.x + x;
      if (sx < 0 || sx >= f.width) continue;
      src[(y + margin) * sw + x + margin] = f.data[sy * f.width + sx];
    }
  }
  if (scale <= 1) return { width: sw, height: sh, data: src };
  const w = Math.round(sw * scale);
  const h = Math.round(sh * scale);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / scale - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / scale - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const top = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const bottom = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * w + x] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return { width: w, height: h, data: out };
}

/** Enlarge small text: DVD / SD pictures, and any block lower than 40 px, are doubled. */
export const ocrScale = (canvasHeight: number, box: Box) => (canvasHeight < 700 || box.h < 40 ? 2 : 1);

/** Margin around a text block: about 1.5 % of the picture height, at least 8 px. */
export const ocrMargin = (canvasHeight: number) => Math.max(8, Math.round(canvasHeight * 0.015));

/** Blocks whose middle is in the upper 40 % of the picture are shown at the top (signs, forced subtitles). */
export const isTopRegion = (canvasHeight: number, box: Box) => box.y + box.h / 2 < canvasHeight * 0.4;
