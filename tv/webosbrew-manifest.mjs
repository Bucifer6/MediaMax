/**
 * Homebrew Channel (webosbrew) package manifest for the packaged LG webOS app, so TVs in developer mode can install
 * and update Vibe from a repository instead of the webOS CLI. Format: repo.webosbrew.org/schemas/api/PackageManifest.json
 *
 * Usage: node tv/webosbrew-manifest.mjs <path to .ipk> <public URL of that .ipk> [icon URL]  → JSON on stdout
 * Host the JSON next to the .ipk (the release attaches both) and point a Homebrew Channel repository entry at it.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [ipk, ipkUrl, iconArg] = process.argv.slice(2);
if (!ipk || !ipkUrl || !/^https:\/\//.test(ipkUrl)) {
  console.error('Usage: node tv/webosbrew-manifest.mjs <file.ipk> <https URL of the .ipk> [icon URL]');
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const info = JSON.parse(fs.readFileSync(path.join(here, 'dist', 'webos', 'appinfo.json'), 'utf8'));
const data = fs.readFileSync(ipk);
const manifest = {
  id: info.id,
  version: info.version,
  type: info.type ?? 'web',
  title: info.title,
  appDescription: 'Your Vibe media server on the big screen: movies, shows, live TV and music.',
  iconUri: iconArg || ipkUrl.replace(/[^/]+$/, 'vibe-webos-icon.png'),
  sourceUrl: `https://github.com/${process.env.GITHUB_REPOSITORY || 'Bucifer6/MediaMax'}`,
  rootRequired: false,
  ipkUrl,
  ipkHash: { sha256: crypto.createHash('sha256').update(data).digest('hex') },
  ipkSize: data.length,
};
process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
