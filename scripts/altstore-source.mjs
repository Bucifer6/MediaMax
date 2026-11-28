/**
 * AltStore / SideStore source (apps.json) for the unsigned iPhone / iPad build attached to a release. AltStore and
 * SideStore sign the app on the device with the viewer's own Apple ID, so no Apple developer account is needed here.
 * Format: https://faq.altstore.io/developers/make-a-source
 *
 * Usage: node scripts/altstore-source.mjs <file.ipa> <https URL of that .ipa> <version> [bundle id] → JSON on stdout
 */
import fs from 'node:fs';

const [ipa, url, versionArg, bundleArg] = process.argv.slice(2);
if (!ipa || !/^https:\/\//.test(url ?? '') || !versionArg) {
  console.error('Usage: node scripts/altstore-source.mjs <file.ipa> <https URL> <version> [bundle id]');
  process.exit(1);
}
const brand = JSON.parse(fs.readFileSync(new URL('../apps/mobile/branding/defaults.json', import.meta.url), 'utf8'));
const repo = process.env.GITHUB_REPOSITORY || 'Bucifer6/MediaMax';
const version = versionArg.replace(/^v/i, '');
const size = fs.statSync(ipa).size;
const bundleIdentifier = bundleArg || brand.bundleId || 'uk.burdujeni82.kinora';
const name = brand.appName || brand.name || 'Vibe';
const icon = `https://raw.githubusercontent.com/${repo}/main/apps/mobile/assets/icon.png`;
const source = {
  name: `${name} (sideload)`,
  identifier: `${bundleIdentifier}.source`,
  subtitle: 'The app for your Vibe media server.',
  website: `https://github.com/${repo}`,
  iconURL: icon,
  apps: [{
    name,
    bundleIdentifier,
    developerName: name,
    subtitle: 'Movies, shows, live TV and music from your Vibe server.',
    localizedDescription: 'Watch and listen from your own Vibe media server. Needs a Vibe server to connect to.',
    iconURL: icon,
    tintColor: brand.colors?.primary?.replace('#', '') ?? 'D23A72',
    category: 'entertainment',
    versions: [{ version, date: new Date().toISOString(), size, downloadURL: url, minOSVersion: '16.4' }],
    appPermissions: { entitlements: [], privacy: {} },
  }],
  news: [],
};
process.stdout.write(JSON.stringify(source, null, 2) + '\n');
