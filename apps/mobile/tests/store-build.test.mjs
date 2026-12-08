// Store builds are the default (run: npm test in apps/mobile): an archive made from Xcode or Android Studio, without
// any variable set, must leave out the APK updater, IPTV provider accounts, plugins and external sources. Only the
// sideloaded builds of the GitHub workflows set EXPO_PUBLIC_VIBE_SIDELOAD=1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
function storeBuild(env) {
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', './tests/ts-resolve.mjs', '--input-type=module',
    '-e', "const m = await import('./src/storeBuild.ts'); console.log(String(m.STORE_BUILD));"], {
    cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, ...env },
  });
  return out.trim() === 'true';
}

test('a build that sets nothing is a store build', () => {
  assert.equal(storeBuild({}), true);
  assert.equal(storeBuild({ EXPO_PUBLIC_VIBE_STORE: '1' }), true);
  assert.equal(storeBuild({ EXPO_PUBLIC_VIBE_SIDELOAD: '1' }), false);
  assert.equal(storeBuild({ EXPO_PUBLIC_VIBE_SIDELOAD: '1', EXPO_PUBLIC_VIBE_STORE: '1' }), true, 'the store flag wins');
});

test('the workflows that build sideloaded APKs say so for the whole job', () => {
  for (const wf of ['release.yml', 'apps.yml']) {
    const yml = readFileSync(new URL(`../../../.github/workflows/${wf}`, import.meta.url), 'utf8');
    // Job-level env (6 spaces in), so it reaches the Gradle build where Metro bundles the JavaScript.
    assert.match(yml, /\n {6}EXPO_PUBLIC_VIBE_SIDELOAD: '1'\n/, `${wf}: the Android job sets EXPO_PUBLIC_VIBE_SIDELOAD`);
  }
});
