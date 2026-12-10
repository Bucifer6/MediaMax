// The interface language: the signed-out screens keep this device's last language, and dates, relative times and
// month / weekday names follow the chosen language rather than the browser's.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const i18n = await import('../src/i18n/index.ts');
const { initials, monthNames, relativeTime, weekdayNames } = await import('../src/utils/format.ts');

test('a signed-in choice is remembered, and the signed-out screens keep it', async () => {
  assert.equal(i18n.syncLocale('ro'), 'ro');
  await i18n.ensureLocale('ro');
  assert.equal(store.get('vibe.uiLanguage'), 'ro');
  assert.equal(i18n.syncLocale(undefined), 'ro', 'signed out: still Romanian');
  assert.equal(i18n.t('web.setupWizard.enter'), 'Intră în');
});

test('"same as this device" forgets the stored language', () => {
  i18n.syncLocale('ro');
  i18n.syncLocale(null);
  assert.equal(store.has('vibe.uiLanguage'), false);
  assert.equal(i18n.getLocale(), i18n.deviceLocale());
});

test('relative times, month and weekday names are in the interface language', async () => {
  i18n.syncLocale('ro');
  await i18n.ensureLocale('ro');
  const fiveMinAgo = new Date(Date.now() - 5 * 60_000 - 1000).toISOString();
  assert.match(relativeTime(fiveMinAgo), /5 minute/);
  assert.equal(relativeTime(null), 'niciodată');
  assert.equal(monthNames('long')[0], 'ianuarie');
  assert.equal(weekdayNames('long')[0], 'duminică');
  i18n.syncLocale('en');
  assert.equal(relativeTime(fiveMinAgo), '5 minutes ago');
  assert.equal(relativeTime(new Date(Date.now() - 1000).toISOString()), 'just now');
  assert.equal(monthNames('long')[11], 'December');
  assert.equal(weekdayNames('short')[1], 'Mon');
});

test('initials keep whole characters (an emoji is not cut in half)', () => {
  assert.equal(initials('Bob 🎸'), 'B🎸');
  assert.equal(initials('ada lovelace'), 'AL');
});
