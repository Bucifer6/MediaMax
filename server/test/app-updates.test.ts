// Android app builds on GitHub releases (GET /apps/latest): stable vs beta channel, flavour by asset name, releases
// without app builds skipped, cached per channel.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

let calls = 0;
const DL = 'https://github.com/Bucifer6/MediaMax/releases/download/v';
const asset = (name: string, url = `${DL}/${name}`) => ({ name, browser_download_url: url, size: 1234 });
const gh = http.createServer((req, res) => {
  calls++;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify([
    { tag_name: 'v0.9.0-beta.1', name: 'beta', body: 'b', html_url: 'https://gh/b', published_at: null, prerelease: true, draft: false, assets: [asset('vibe-android-tv-0.9.0-beta.1.apk')] },
    { tag_name: 'v0.8.1', name: 'server only', body: '', html_url: 'https://gh/s', published_at: null, prerelease: false, draft: false, assets: [asset('vibe-0.8.1-linux-x64.tar.gz')] },
    { tag_name: 'v0.8.0', name: '0.8.0', body: 'notes', html_url: 'https://gh/a', published_at: null, prerelease: false, draft: false, assets: [asset('vibe-android-phone-0.8.0.apk'), asset('vibe-android-tv-0.8.0.apk')] },
    { tag_name: 'v0.9.1', name: 'draft', body: '', html_url: '', published_at: null, prerelease: false, draft: true, assets: [asset('vibe-android-tv-0.9.1.apk')] },
  ]));
});

before(async () => {
  await new Promise<void>((r) => gh.listen(0, '127.0.0.1', r));
  process.env.MEDIAMAX_UPDATE_API = `http://127.0.0.1:${(gh.address() as AddressInfo).port}`;
});
after(() => gh.close());

test('stable skips pre-releases, drafts and releases without the build; beta takes the newest', async () => {
  const { latestAppBuild, clearAppBuildCache, pickAppAsset } = await import('../src/services/updates.ts');
  const { updateSettings } = await import('../src/services/settings.ts');
  updateSettings({ updates: { autoCheck: false, autoInstall: false, includePrereleases: false } });
  clearAppBuildCache();
  assert.equal(await latestAppBuild('tv', false), null, 'update checks off: GitHub is not asked');
  assert.equal(calls, 0);
  updateSettings({ updates: { autoCheck: true, autoInstall: false, includePrereleases: false } });
  const stable = await latestAppBuild('tv', false);
  assert.equal(stable?.version, '0.8.0');
  assert.equal(stable?.url, `${DL}/vibe-android-tv-0.8.0.apk`);
  assert.equal(stable?.prerelease, false);
  const beta = await latestAppBuild('tv', true);
  assert.equal(beta?.version, '0.9.0-beta.1');
  assert.equal((await latestAppBuild('phone', true))?.version, '0.8.0', 'the phone build only exists in 0.8.0');
  const before = calls;
  await latestAppBuild('tv', false);
  assert.equal(calls, before, 'cached');
  assert.equal(pickAppAsset([asset('vibe-android-tv-1.0.0.apk')], 'phone', '1.0.0'), null);
  assert.equal(pickAppAsset([asset('vibe-android-tv-1.0.0.apk', 'https://evil.example/vibe-android-tv-1.0.0.apk')], 'tv', '1.0.0'), null, 'only this repository release downloads');
  assert.equal(pickAppAsset([asset('vibe-android-tv-1.0.0.apk', 'https://github.com/someone/else/releases/download/v1/vibe-android-tv-1.0.0.apk')], 'tv', '1.0.0'), null);
});
