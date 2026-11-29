// Interface translations: the shared translator and every catalogue (copies synced from shared/src).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const core = await import('../src/services/i18n/core.ts');
const { en } = await import('../src/services/i18n/locales/en.ts');
const { ro } = await import('../src/services/i18n/locales/ro.ts');
const { createUser, updateMe } = await import('../src/services/auth.ts');

const CATALOGS: Record<string, Record<string, unknown>> = { ro };

test('every language in LOCALES has a catalogue, and English is complete', () => {
  for (const l of core.LOCALES) if (l.code !== 'en') assert.ok(CATALOGS[l.code], `no catalogue for ${l.code}`);
  const dir = path.resolve(import.meta.dirname, '../../shared/src/locales');
  const files = fs.readdirSync(dir).map((f) => f.replace(/\.ts$/, '')).sort();
  assert.deepEqual(files, core.LOCALES.map((l) => l.code).sort(), 'shared/src/locales and LOCALES disagree');
});

test('catalogues: only known keys, same placeholders, the plural forms each language needs', () => {
  for (const [code, cat] of Object.entries(CATALOGS)) {
    const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
    for (const [key, msg] of Object.entries(cat)) {
      assert.ok(key in en, `${code}: "${key}" is not an English key`);
      const source = (en as Record<string, core.Message>)[key]!;
      assert.deepEqual(core.placeholders(msg as core.Message), core.placeholders(source), `${code}: "${key}" placeholders differ from English`);
      assert.equal(typeof msg === 'object', typeof source === 'object', `${code}: "${key}" plural-ness differs from English`);
      if (typeof msg === 'object') for (const f of forms) assert.ok(f in (msg as object) || f === 'many' || f === 'zero' || f === 'two', `${code}: "${key}" needs the "${f}" form`);
    }
  }
});

test('Romanian uses comma-below ș ț, never cedilla ş ţ', () => {
  const text = JSON.stringify(ro);
  assert.ok(!/[şţŞŢ]/.test(text), 'cedilla diacritics in ro.ts');
});

test('translator: placeholders, plurals and fallbacks', () => {
  const t = core.createTranslator('ro', ro as core.Catalog, en);
  assert.equal(t('nav.home'), 'Acasă');
  assert.equal(t('nav.moveUp', { name: 'Filme' }), 'Mută Filme mai sus');
  assert.equal(t('nav.open', { count: 1 }), '1 deschisă');
  assert.equal(t('nav.open', { count: 3 }), '3 deschise');
  assert.equal(t('nav.open', { count: 1200 }), '1.200 deschise', 'numbers in the language\'s own format');
  const partial = core.createTranslator('ro', { 'nav.home': 'Acasă' }, en);
  assert.equal(partial('nav.search'), 'Search', 'missing → English');
  assert.equal(partial('nav.pending', { count: 1 }), '1 pending', 'English plural rules for an English fallback');
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.equal(t('nav.moveUp'), 'Mută {name} mai sus', 'an unfilled placeholder stays visible');
});

test('resolveLocale: choice, then device languages, then server default, then English', () => {
  assert.equal(core.resolveLocale('ro', ['en-US']), 'ro');
  assert.equal(core.resolveLocale(null, ['fr-FR', 'ro-RO']), 'ro');
  assert.equal(core.resolveLocale('xx', ['de']), 'en');
  assert.equal(core.resolveLocale(null, ['de'], 'ro'), 'ro');
});

test('keys built at run time exist: Home row titles, skip buttons, picture modes, playback methods, moods', () => {
  // Built-in row titles map to keys in the shared core; items.ts also names one directly (per-library rows).
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/services/items.ts'), 'utf8');
  const rowKeys = [...Object.values(core.BUILTIN_ROW_TITLE_KEYS), ...[...src.matchAll(/'(home\.row\.[\w]+)'/g)].map((m) => m[1]!)];
  assert.ok(rowKeys.length >= 15, 'found the Home row keys');
  const families = [
    ...rowKeys,
    ...['intro', 'recap', 'preview', 'commercial', 'credits'].map((k) => `player.skip.${k}`),
    ...['fit', 'auto', 'fill', 'zoom', 'stretch'].map((k) => `player.picture.${k}`),
    ...['direct', 'remux', 'transcode', 'live'].map((k) => `player.method.${k}`),
    ...['feel-good', 'edge', 'mind-bending', 'laugh', 'family', 'short'].map((k) => `roulette.mood.${k}`),
    ...['auto', 'default', 'always', 'forced', 'off'].map((k) => `settings.subtitles.${k}`),
    ...['', '.season', '.show'].flatMap((s) => [`item.markWatched${s}`, `item.markUnwatched${s}`]),
  ];
  for (const k of families) assert.ok(k in en, `missing English key ${k}`);
});

test('Home: built-in rows carry a translation key, an admin\'s own title does not', async () => {
  const { db } = await import('../src/db.ts');
  const { buildHome } = await import('../src/services/items.ts');
  const { updateBranding, getBranding } = await import('../src/services/branding.ts');
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'lib-i18n', name: 'Filme', type: 'movies', paths: '[]', created_at: now });
  db.insert('items', { id: 'm-i18n', library_id: 'lib-i18n', type: 'movie', title: 'Test', sort_title: 'test', added_at: now, updated_at: now });
  const u = await createUser({ username: 'i18n-home', password: 'pass1234' });
  const user = (await import('../src/services/auth.ts')).getUser(u.id);
  const before = getBranding().homeRows;
  try {
    updateBranding({ homeRows: [
      { id: 'recent', type: 'library-recent', enabled: true, title: '', limit: 5 },
      { id: 'mine', type: 'recent', enabled: true, title: 'Fresh in the vault', limit: 5 },
    ] });
    const rows = buildHome(user);
    const lib = rows.find((r) => r.id === 'recent:lib-i18n')!;
    assert.equal(lib.titleKey, 'home.row.libraryRecent');
    assert.deepEqual(lib.titleVars, { name: 'Filme' });
    const ro2 = core.createTranslator('ro', ro as core.Catalog, en);
    assert.equal(ro2(lib.titleKey!, lib.titleVars), 'Adăugate recent în Filme');
    const mine = rows.find((r) => r.id === 'mine')!;
    assert.equal(mine.title, 'Fresh in the vault');
    assert.equal(mine.titleKey, undefined);
  } finally {
    updateBranding({ homeRows: before });
  }
});

test('uiLanguage preference is validated', async () => {
  const u = await createUser({ username: 'i18n-user', password: 'pass1234' });
  assert.equal((await updateMe(u.id, { preferences: { uiLanguage: 'ro' } })).preferences.uiLanguage, 'ro');
  assert.equal((await updateMe(u.id, { preferences: { uiLanguage: 'klingon' } })).preferences.uiLanguage, null);
  assert.equal((await updateMe(u.id, { preferences: { uiLanguage: null } })).preferences.uiLanguage, null);
});
