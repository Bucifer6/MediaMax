// What Save on a settings page sends (src/admin/settingsPatch.ts, for ServerSettings.tsx and the app's settings screens): only
// what was changed there since the page was loaded. Its other functions are tested in apps/mobile/tests/admin-form.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsToSave } from '../src/admin/settingsPatch.ts';

/** Some of the settings, as the server sends them to a page: secrets are masked. */
const loaded = () => ({
  serverName: 'Home',
  tmdbApiKey: '••••' as string | null,
  transcoding: {
    mode: 'advanced', hwAccel: 'none', maxConcurrent: 4, preferredCodecs: ['hevc', 'h264'],
    targets: [{ id: 'a', hwAccel: 'nvenc', enabled: true }, { id: 'b', hwAccel: 'none', enabled: true }],
  },
  updates: { autoCheck: true, autoInstall: false },
  webhooks: [{ id: 'w1', url: 'https://one.example' }, { id: 'w2', url: 'https://two.example' }],
});
type Settings = ReturnType<typeof loaded>;
/** What is sent after `edit` on a page that has loaded these settings. */
const sentAfter = (edit: (s: Settings) => Settings) => settingsToSave(loaded(), edit(loaded()));
const editTranscoding = (p: Partial<Settings['transcoding']>) => (s: Settings) => ({ ...s, transcoding: { ...s.transcoding, ...p } });

test('one transcoding setting changed: it alone is sent', () => {
  // (Not `transcoding.targets` nor `updates`: the server may have others by now, and the page doesn't know them.)
  assert.deepEqual(sentAfter(editTranscoding({ maxConcurrent: 6 })), { transcoding: { maxConcurrent: 6 } });
});

test('nothing changed: there is nothing to send, also when a change was taken back', () => {
  assert.deepEqual(sentAfter((s) => s), {});
  assert.deepEqual(sentAfter((s) => editTranscoding({ maxConcurrent: 4 })(editTranscoding({ maxConcurrent: 6 })(s))), {});
});

test('a changed list is sent whole, in its new order', () => {
  const [a, b] = loaded().transcoding.targets;
  assert.deepEqual(sentAfter(editTranscoding({ targets: [b, { ...a, enabled: false }] })), {
    transcoding: { targets: [{ id: 'b', hwAccel: 'none', enabled: true }, { id: 'a', hwAccel: 'nvenc', enabled: false }] },
  });
  assert.deepEqual(sentAfter(editTranscoding({ targets: [] })), { transcoding: { targets: [] } });
  assert.deepEqual(sentAfter((s) => ({ ...s, webhooks: s.webhooks.slice(1) })), { webhooks: [{ id: 'w2', url: 'https://two.example' }] });
});

test('other parts are sent whole, and only those that were changed', () => {
  assert.deepEqual(sentAfter((s) => ({ ...s, updates: { ...s.updates, autoCheck: false } })), { updates: { autoCheck: false, autoInstall: false } });
  assert.deepEqual(sentAfter((s) => ({ ...editTranscoding({ hwAccel: 'vaapi' })(s), serverName: 'Attic' })), { serverName: 'Attic', transcoding: { hwAccel: 'vaapi' } });
});

test('a masked secret that was left alone isn\'t sent; a new one is, and so is that it was cleared', () => {
  assert.deepEqual(sentAfter((s) => ({ ...s, serverName: 'Attic' })), { serverName: 'Attic' });
  assert.deepEqual(sentAfter((s) => ({ ...s, tmdbApiKey: 'new-key' })), { tmdbApiKey: 'new-key' });
  assert.deepEqual(sentAfter((s) => ({ ...s, tmdbApiKey: null })), { tmdbApiKey: null });
});
