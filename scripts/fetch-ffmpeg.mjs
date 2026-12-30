#!/usr/bin/env node
/**
 * Downloads the FFmpeg build bundled with a release archive and checks its SHA-256.
 *
 *   node scripts/fetch-ffmpeg.mjs --target linux-x64 --out build/ffmpeg-linux-x64
 *
 * Source: Vibe's build of jellyfin-ffmpeg (https://github.com/Bucifer6/jellyfin-ffmpeg, see its VIBE.md): Jellyfin's
 * FFmpeg with its media-server patches, built without libfdk-aac, whose licence is GPL-incompatible (Vibe encodes AAC
 * with FFmpeg's own encoder). The Docker image installs the Debian package from the same release. Over the generic
 * builds it adds tonemap_cuda, BT.2390 in tonemap_opencl, and Quick Sync fixes: on a 7th-gen Intel iGPU it runs QSV
 * over D3D11, where the stock 8.1 build fails (2026-12-05, docs/decisions.md). Its "portable" assets are static builds
 * for win64, linux64 and linuxarm64.
 *
 * Pinning (scripts/ffmpeg.json):
 *   repo     GitHub repository of the builds.
 *   tag      Release tag, e.g. "v8.1.3-2-nofdk1" (assets are named jellyfin-ffmpeg_<tag without v>_portable_<platform>-gpl).
 *   commit   The commit the tag points to (`gh api repos/<repo>/git/ref/tags/<tag>`): the tag must still point there,
 *            and the source notice names it, since a release tag can be moved.
 *   sha256   { "<target>": "<hex>" }: the download must match exactly. Update all three when bumping the tag
 *            (`gh api repos/<repo>/releases/tags/<tag> --jq '.assets[] | "\(.name) \(.digest)"'`).
 *   debian   { "amd64": "<hex>", "arm64": "<hex>" }: the release's Debian bookworm packages, which the Dockerfile
 *            installs (its FFMPEG_REPO, FFMPEG_TAG and FFMPEG_DEB_SHA256_* build arguments).
 * The download is also checked against the SHA-256 digest GitHub publishes for the asset, when there is one.
 * The pinned run fails when the Dockerfile's build arguments differ from this file, so the two are bumped together.
 * Environment override: FFMPEG_TAG (a different tag is unpinned: only GitHub's digest is checked, with a warning).
 * GITHUB_TOKEN avoids API rate limits.
 *
 * Output: <out>/ffmpeg(.exe), <out>/ffprobe(.exe), FFMPEG-LICENSE.txt (GPL v3 from the build's source tree) and
 * FFMPEG-SOURCE.txt (exact asset, checksum, and the source commit, as the GPL asks).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLATFORMS = { 'windows-x64': 'win64-clang', 'linux-x64': 'linux64', 'linux-arm64': 'linuxarm64' };

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function log(msg) {
  process.stdout.write(`[ffmpeg] ${msg}\n`);
}

async function get(url, accept) {
  const headers = { 'User-Agent': 'mediamax-release-build', ...(accept ? { Accept: accept } : {}) };
  if (process.env.GITHUB_TOKEN && url.startsWith('https://api.github.com/')) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(10 * 60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (attempt >= 3) throw e;
      log(`${e.message}; retrying`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
}

function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    } else if (e.name === name) return p;
  }
  return null;
}

/** The commit a tag points to (annotated tags are followed to their commit). */
async function tagCommit(repo, tag) {
  const api = (p) => get(`https://api.github.com/repos/${repo}/${p}`, 'application/vnd.github+json').then((b) => JSON.parse(b.toString()));
  let obj = (await api(`git/ref/tags/${tag}`)).object;
  while (obj.type === 'tag') obj = (await api(`git/tags/${obj.sha}`)).object;
  return obj.sha;
}

/** The Dockerfile must install the Debian package from the same release, with the pinned checksums. */
function checkDockerfile(pin) {
  const docker = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const want = {
    FFMPEG_REPO: pin.repo,
    FFMPEG_TAG: pin.tag,
    FFMPEG_DEB_SHA256_AMD64: pin.debian?.amd64,
    FFMPEG_DEB_SHA256_ARM64: pin.debian?.arm64,
  };
  for (const [name, value] of Object.entries(want)) {
    const got = new RegExp(`^ARG ${name}=(\\S+)\\r?$`, 'm').exec(docker)?.[1];
    if (!value || got !== value) throw new Error(`Dockerfile has ${name}=${got ?? '(none)'}, scripts/ffmpeg.json pins ${value ?? '(none)'}: bump both together`);
  }
}

async function main() {
  const target = arg('target');
  const out = path.resolve(arg('out') ?? `build/ffmpeg-${target}`);
  const platform = PLATFORMS[target];
  if (!platform) throw new Error(`--target must be one of ${Object.keys(PLATFORMS).join(', ')}`);
  const pin = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'ffmpeg.json'), 'utf8'));
  const repo = pin.repo;
  const tag = process.env.FFMPEG_TAG || pin.tag;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^v[\w.-]+$/.test(tag)) throw new Error(`Bad repo/tag ${repo} ${tag}`);
  const pinnedRun = tag === pin.tag;
  const pinned = pinnedRun ? pin.sha256?.[target] : null;
  if (pinnedRun && !pinned) throw new Error(`scripts/ffmpeg.json has no sha256 for ${target}`);
  if (!pinnedRun) log(`WARNING: FFMPEG_TAG=${tag} is not the pinned tag: only GitHub's digest is checked`);
  const name = `jellyfin-ffmpeg_${tag.slice(1)}_portable_${platform}-gpl.${platform.startsWith('win') ? 'zip' : 'tar.xz'}`;
  // Windows' bsdtar stalls on .tar.xz (seen 2026-12-05): Linux targets are fetched on Linux, as release.yml does.
  if (name.endsWith('.tar.xz') && process.platform === 'win32') throw new Error(`Fetch ${target} on Linux: Windows' tar cannot unpack ${name}`);
  if (pinnedRun) checkDockerfile(pin);

  const commit = await tagCommit(repo, tag);
  if (pinnedRun && commit !== pin.commit) throw new Error(`${repo}@${tag} now points to ${commit}, not the pinned ${pin.commit}`);
  const release = JSON.parse((await get(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, 'application/vnd.github+json')).toString());
  const asset = release.assets.find((a) => a.name === name);
  if (!asset) throw new Error(`No ${name} in ${repo}@${tag}. Assets: ${release.assets.map((a) => a.name).filter((n) => n.includes('portable')).join(', ') || 'none'}`);
  const published = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '')?.[1] ?? null;
  if (!published && !pinned) throw new Error(`GitHub publishes no SHA-256 digest for ${name} and none is pinned`);

  log(`downloading ${asset.browser_download_url}`);
  const data = await get(asset.browser_download_url);
  const actual = createHash('sha256').update(data).digest('hex');
  if (published && published.toLowerCase() !== actual) throw new Error(`Checksum mismatch for ${name}: published ${published}, got ${actual}`);
  if (pinned && pinned.toLowerCase() !== actual) throw new Error(`Checksum mismatch for ${name}: pinned ${pinned}, got ${actual}`);
  log(`sha256 ${actual} verified against ${[published && "GitHub's digest", pinned && 'the pinned value'].filter(Boolean).join(' and ')}`);
  // From the commit, not the tag: a commit's files can't change.
  const license = await get(`https://raw.githubusercontent.com/${repo}/${commit}/COPYING.GPLv3`);
  if (!license.toString().includes('GNU GENERAL PUBLIC LICENSE') || !license.toString().includes('Version 3')) throw new Error('COPYING.GPLv3 is not the GPL v3 text');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mediamax-ffmpeg-'));
  try {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, data);
    const ex = path.join(tmp, 'x');
    fs.mkdirSync(ex);
    // Windows: its own bsdtar (Git Bash's GNU tar, often first on PATH, reads no zip). Linux: unzip for a zip, tar otherwise.
    const winTar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    const r = process.platform === 'win32'
      ? spawnSync(winTar, ['-xf', file, '-C', ex], { stdio: 'inherit' })
      : name.endsWith('.zip') ? spawnSync('unzip', ['-q', file, '-d', ex], { stdio: 'inherit' }) : spawnSync('tar', ['-xf', file, '-C', ex], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`Could not extract ${name}`);

    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const ext = platform.startsWith('win') ? '.exe' : '';
    for (const tool of ['ffmpeg', 'ffprobe']) {
      const src = findFile(ex, tool + ext);
      if (!src) throw new Error(`${tool}${ext} not found in ${name}`);
      fs.copyFileSync(src, path.join(out, tool + ext));
      fs.chmodSync(path.join(out, tool + ext), 0o755);
    }
    fs.writeFileSync(path.join(out, 'FFMPEG-LICENSE.txt'), license);
    const nl = ext ? '\r\n' : '\n';
    fs.writeFileSync(path.join(out, 'FFMPEG-SOURCE.txt'), [
      // (The file also comes with Vibe Worker, which has no ffprobe.)
      'The ffmpeg program in this folder, and ffprobe where it is there too, come from a build of jellyfin-ffmpeg: FFmpeg',
      '(https://ffmpeg.org) with patches by the Jellyfin project, built for Vibe without libfdk-aac (see VIBE.md in the',
      'source), licensed under the GNU GPL version 3 (see FFMPEG-LICENSE.txt).',
      'Vibe runs them as separate programs.',
      '',
      `Build:     ${name}`,
      `From:      ${asset.browser_download_url}`,
      `Release:   https://github.com/${repo}/releases/tag/${tag}`,
      `SHA-256:   ${actual}`,
      '',
      `Corresponding source: https://github.com/${repo}/tree/${commit} (tag ${tag}): FFmpeg with the patches, and`,
      'the scripts that build it and its libraries.',
      '',
    ].join(nl));
    log(`wrote ${out}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  process.stderr.write(`[ffmpeg] ${e.message}\n`);
  process.exit(1);
});
