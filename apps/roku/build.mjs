#!/usr/bin/env node
// Builds the Vibe Roku channel into apps/roku/dist/Vibe.zip and optionally sideloads it.
//
//   node apps/roku/build.mjs                                  # zip only
//   node apps/roku/build.mjs --images                         # re-render icons / splash from tv/shared/brand first
//   node apps/roku/build.mjs --ui-images                      # re-render the UI shapes (9-patches, spinner) only
//   node apps/roku/build.mjs --locales-only                   # just regenerate locales/*.json
//   node apps/roku/build.mjs --deploy 192.168.1.50 --password <dev-password> [--user rokudev]
//
// The zip uses the server's dependency-free ZIP writer (server/src/util/zip.ts, loaded with Node's built-in type
// stripping, Node >= 22.18) and falls back to the `zip` CLI on older Node versions.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const brand = path.join(repo, 'tv/shared/brand');
const imagesDir = path.join(here, 'images');
const distDir = path.join(here, 'dist');
const zipPath = path.join(distDir, 'Vibe.zip');

function parseArgs(argv) {
  const out = { images: false, imagesOnly: false, uiImages: false, localesOnly: false, deploy: null, password: process.env.ROKU_DEV_PASSWORD ?? null, user: 'rokudev' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--images') out.images = true;
    else if (a === '--images-only') out.images = out.imagesOnly = true;
    else if (a === '--ui-images') out.uiImages = true;
    else if (a === '--locales-only') out.localesOnly = true;
    else if (a === '--deploy') out.deploy = argv[++i];
    else if (a === '--password') out.password = argv[++i];
    else if (a === '--user') out.user = argv[++i];
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node apps/roku/build.mjs [--images | --ui-images | --locales-only] [--deploy <roku-ip> --password <dev-password> [--user rokudev]]');
      process.exit(0);
    } else {
      console.error(`Unknown option: ${a}`);
      process.exit(2);
    }
  }
  if (out.deploy && !out.password) {
    console.error('--deploy needs --password (the developer password you set when enabling developer mode) or ROKU_DEV_PASSWORD');
    process.exit(2);
  }
  return out;
}

/* ------------------------------------------------------------ images */

const BG = '0x0C0C10';
const ffmpeg = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });

/** Logo + wordmark cut out of the stock splash, letterboxed onto the brand background. */
function focusIcon(out, w, h, artH) {
  ffmpeg(['-i', path.join(brand, 'splash-1920x1080.png'), '-vf',
    `crop=800:510:560:260,scale=${w - 16}:${artH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${BG}`, '-frames:v', '1', out]);
}

export async function renderImages() {
  fs.mkdirSync(imagesDir, { recursive: true });
  // Roku channel store / home screen sizes.
  focusIcon(path.join(imagesDir, 'icon_focus_fhd.png'), 336, 210, 190);
  focusIcon(path.join(imagesDir, 'icon_focus_hd.png'), 290, 218, 196);
  ffmpeg(['-i', path.join(brand, 'splash-1920x1080.png'), '-vf', 'scale=1920:1080:flags=lanczos', '-frames:v', '1', path.join(imagesDir, 'splash_fhd.png')]);
  ffmpeg(['-i', path.join(brand, 'splash-1920x1080.png'), '-vf', 'scale=1280:720:flags=lanczos', '-frames:v', '1', path.join(imagesDir, 'splash_hd.png')]);
  // In-app mark (headers, sign-in).
  ffmpeg(['-i', path.join(brand, 'icon-512.png'), '-vf', 'scale=256:256:flags=lanczos', '-frames:v', '1', path.join(imagesDir, 'logo.png')]);
  await renderUiImages();
  console.log(`Rendered images into ${path.relative(repo, imagesDir)}/`);
}

/* ------------------------------------------------------------ UI images (pure Node, no ffmpeg) */

// PNG encoder for RGBA pixels (zlib deflate, one filter byte per row).
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
async function writePng(file, w, h, pixel) {
  const { deflateSync } = await import('node:zlib');
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = pixel(x, y);
      raw.set([r, g, b, a], y * (w * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  fs.writeFileSync(file, Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]));
}

/** Coverage (0..1) of a rounded rectangle at pixel (x, y), 4×4 supersampled. `ring` > 0 draws only an outline that wide. */
function roundRectCoverage(x, y, w, h, r, ring = 0) {
  const inside = (px, py, ww, hh, rr, off) => {
    const ax = Math.min(Math.max(px, off + rr), off + ww - rr);
    const ay = Math.min(Math.max(py, off + rr), off + hh - rr);
    return (px - ax) ** 2 + (py - ay) ** 2 <= rr * rr && px >= off && py >= off && px <= off + ww && py <= off + hh;
  };
  let n = 0;
  for (let sy = 0; sy < 4; sy++) {
    for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4;
      const py = y + (sy + 0.5) / 4;
      const outer = inside(px, py, w, h, r, 0);
      const inner = ring > 0 && inside(px, py, w - ring * 2, h - ring * 2, Math.max(0, r - ring), ring);
      if (outer && !inner) n++;
    }
  }
  return n / 16;
}

/**
 * Roku 9-patch: the art plus a 1-px frame whose black pixels on the top / left edges mark the stretchable middle.
 * `color` is [r, g, b, a]; white art is tinted at runtime with Poster.blendColor (theme colours).
 */
async function writeNinePatch(name, size, radius, color, ring = 0) {
  const w = size + 2;
  const stretchFrom = radius + 1;
  const stretchTo = size - radius;
  await writePng(path.join(imagesDir, name), w, w, (x, y) => {
    if (y === 0) return x >= stretchFrom && x <= stretchTo ? [0, 0, 0, 255] : [0, 0, 0, 0];
    if (x === 0) return y >= stretchFrom && y <= stretchTo ? [0, 0, 0, 255] : [0, 0, 0, 0];
    if (x === w - 1 || y === w - 1) return [0, 0, 0, 0];
    const c = roundRectCoverage(x - 1, y - 1, size, size, radius, ring);
    return [color[0], color[1], color[2], Math.round(color[3] * c)];
  });
}

/**
 * Rounded shapes for the in-app UI (Vibe: 14 px corners). White art is tinted with Poster.blendColor; ButtonGroup and
 * Button can't tint their bitmaps, so their focus fills come in a light and a dark version (picked by the theme's mode).
 */
export async function renderUiImages() {
  fs.mkdirSync(imagesDir, { recursive: true });
  const white = [255, 255, 255, 255];
  await writeNinePatch('fill.9.png', 40, 14, white);
  await writeNinePatch('fill_small.9.png', 20, 6, white);
  await writeNinePatch('ring.9.png', 40, 16, white, 4);
  await writeNinePatch('focus_light.9.png', 40, 14, [242, 241, 246, 255]);
  await writeNinePatch('focus_dark.9.png', 40, 14, [21, 19, 28, 255]);
  await writeNinePatch('footprint_light.9.png', 40, 14, [255, 255, 255, 40]);
  await writeNinePatch('footprint_dark.9.png', 40, 14, [0, 0, 0, 28]);
  // BusySpinner ring: a white 3/4 arc (MainScene tints it with the theme's primary colour).
  await writePng(path.join(imagesDir, 'spinner.png'), 96, 96, (x, y) => {
    let n = 0;
    for (let s = 0; s < 16; s++) {
      const px = x + ((s % 4) + 0.5) / 4 - 48;
      const py = y + (Math.floor(s / 4) + 0.5) / 4 - 48;
      const d = Math.hypot(px, py);
      if (d >= 34 && d <= 44 && Math.atan2(py, px) > -1.9) n++;
    }
    return [255, 255, 255, Math.round((255 * n) / 16)];
  });
}

/* ------------------------------------------------------------ locales */

const localesDir = path.join(here, 'locales');
/** Keys the server sends as HomeRow.titleKey / Item.titleKey (looked up at runtime, so not found by the scan below). */
const RUNTIME_KEY_PREFIXES = ['home.row.', 'music.made.', 'music.liked.', 'status.request.'];

/**
 * Interface strings for the channel: every key the BrightScript code uses (`i18n("key", …)`) plus the server's row /
 * playlist title keys, copied from shared/src/locales/<code>.ts into locales/<code>.json. Missing keys fall back to the
 * English text written next to each i18n() call. Needs Node's type stripping (Node ≥ 22.18); without it the channel ships
 * without catalogues and shows English.
 */
export async function buildLocales() {
  const used = new Set();
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.brs')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\bi18n\(\s*"([\w.-]+)"/g)) used.add(m[1]);
    }
  };
  walk(path.join(here, 'components'));
  walk(path.join(here, 'source'));
  const src = path.join(repo, 'shared/src/locales');
  fs.mkdirSync(localesDir, { recursive: true });
  let written = 0;
  try {
    for (const file of fs.readdirSync(src).filter((f) => f.endsWith('.ts')).sort()) {
      const code = file.replace(/\.ts$/, '');
      const mod = await import(pathToFileURL(path.join(src, file)).href);
      const catalog = mod[code] ?? Object.values(mod).find((v) => v && typeof v === 'object');
      const out = {};
      for (const [k, v] of Object.entries(catalog ?? {})) {
        if (used.has(k) || RUNTIME_KEY_PREFIXES.some((p) => k.startsWith(p))) out[k] = v;
      }
      fs.writeFileSync(path.join(localesDir, `${code}.json`), JSON.stringify(out));
      written++;
    }
  } catch (e) {
    console.warn(`Locales skipped (${e.code ?? e.message}); the channel will show English.`);
    return 0;
  }
  console.log(`Wrote ${written} locale catalogues (${used.size} keys used) into ${path.relative(repo, localesDir)}/`);
  return written;
}

/* ------------------------------------------------------------ zip */

const CHANNEL_ENTRIES = ['manifest', 'source', 'components', 'images', 'locales'];

function listFiles() {
  const files = [];
  const walk = (rel) => {
    const abs = path.join(here, rel);
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) if (!name.startsWith('.')) walk(path.posix.join(rel, name));
    } else files.push(rel);
  };
  for (const e of CHANNEL_ENTRIES) if (fs.existsSync(path.join(here, e))) walk(e);
  return files;
}

async function writeZip(files) {
  fs.mkdirSync(distDir, { recursive: true });
  fs.rmSync(zipPath, { force: true });
  try {
    const { createZip } = await import(pathToFileURL(path.join(repo, 'server/src/util/zip.ts')).href);
    const buf = createZip(files.map((f) => ({ name: f, data: fs.readFileSync(path.join(here, f)) })));
    fs.writeFileSync(zipPath, buf);
    return 'server/src/util/zip.ts';
  } catch (e) {
    // Node without type stripping (< 22.18): use the zip CLI.
    execFileSync('zip', ['-q', '-9', '-r', zipPath, ...files], { cwd: here, stdio: 'inherit' });
    return `zip CLI (${e.code ?? e.message})`;
  }
}

/* ------------------------------------------------------------ deploy (Roku dev installer, HTTP digest) */

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function parseDigest(header) {
  const out = {};
  for (const m of header.replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) out[m[1].toLowerCase()] = m[2] ?? m[3];
  return out;
}

function digestHeader(challenge, { user, password, method, uri }) {
  const c = parseDigest(challenge);
  const nc = '00000001';
  const cnonce = crypto.randomBytes(8).toString('hex');
  const ha1 = md5(`${user}:${c.realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const qop = c.qop ? c.qop.split(',').map((s) => s.trim()).find((q) => q === 'auth') : undefined;
  const response = qop ? md5(`${ha1}:${c.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${c.nonce}:${ha2}`);
  const parts = [`username="${user}"`, `realm="${c.realm}"`, `nonce="${c.nonce}"`, `uri="${uri}"`, `response="${response}"`];
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  if (c.opaque) parts.push(`opaque="${c.opaque}"`);
  return `Digest ${parts.join(', ')}`;
}

function installForm() {
  const form = new FormData();
  form.append('mysubmit', 'Install');
  form.append('archive', new Blob([fs.readFileSync(zipPath)], { type: 'application/zip' }), 'Vibe.zip');
  return form;
}

async function deploy(ip, user, password) {
  const uri = '/plugin_install';
  const url = `http://${ip}${uri}`;
  // First request only collects the digest challenge.
  const first = await fetch(url, { method: 'POST', body: installForm() });
  let res = first;
  if (first.status === 401) {
    const challenge = first.headers.get('www-authenticate');
    if (!challenge || !/^Digest/i.test(challenge)) throw new Error(`Unexpected auth challenge from ${ip}: ${challenge}`);
    res = await fetch(url, { method: 'POST', body: installForm(), headers: { Authorization: digestHeader(challenge, { user, password, method: 'POST', uri }) } });
  }
  const text = await res.text();
  if (res.status === 401) throw new Error('The Roku rejected the developer password.');
  if (!res.ok) throw new Error(`Install failed: HTTP ${res.status}`);
  // The installer answers with an HTML page; its message is in a Roku.Message JSON blob or a <font> tag.
  const messages = [...text.matchAll(/"text":"([^"]+)"/g)].map((m) => m[1]);
  const font = text.match(/<font color="red">([^<]+)<\/font>/i)?.[1];
  const summary = messages.join(' · ') || font || 'Installed';
  if (/fail|error/i.test(summary) && !/success/i.test(summary)) throw new Error(summary);
  return summary;
}

/* ------------------------------------------------------------ main */

const args = parseArgs(process.argv.slice(2));
const required = ['icon_focus_fhd.png', 'icon_focus_hd.png', 'splash_fhd.png', 'splash_hd.png', 'logo.png'];
const uiRequired = ['spinner.png', 'fill.9.png', 'fill_small.9.png', 'ring.9.png', 'focus_light.9.png', 'focus_dark.9.png', 'footprint_light.9.png', 'footprint_dark.9.png'];
if (args.images || required.some((f) => !fs.existsSync(path.join(imagesDir, f)))) await renderImages();
else if (args.uiImages || uiRequired.some((f) => !fs.existsSync(path.join(imagesDir, f)))) await renderUiImages();
if (!args.imagesOnly) await buildLocales();
if (!args.imagesOnly && !args.localesOnly) {
  const files = listFiles();
  const via = await writeZip(files);
  console.log(`Built ${path.relative(repo, zipPath)} (${files.length} files, ${(fs.statSync(zipPath).size / 1024).toFixed(0)} KiB) via ${via}`);
  if (args.deploy) {
    try {
      console.log(`Installing on ${args.deploy}…`);
      console.log(await deploy(args.deploy, args.user, args.password));
    } catch (e) {
      console.error(`Sideload failed: ${e.message}`);
      process.exit(1);
    }
  }
}
