/**
 * Set the version of the built webOS app (tv/dist/webos/appinfo.json) from a release version. webOS wants three
 * numbers, so a pre-release suffix ("0.8.0-beta.2") is dropped. Usage: node tv/webos-version.mjs 0.8.0
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const v = String(process.argv[2] ?? '').replace(/^v/i, '');
const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
if (!m) {
  console.error('Usage: node tv/webos-version.mjs <x.y.z>');
  process.exit(1);
}
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist', 'webos', 'appinfo.json');
const info = JSON.parse(fs.readFileSync(file, 'utf8'));
info.version = `${m[1]}.${m[2]}.${m[3]}`;
fs.writeFileSync(file, JSON.stringify(info, null, 2) + '\n');
console.log(`appinfo.json version ${info.version}`);
