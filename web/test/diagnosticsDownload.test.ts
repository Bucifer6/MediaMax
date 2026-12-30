// Admin → Activity & logs → Download diagnostics: what is said afterwards stays long enough to be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../src/i18n/locales/en.ts';
import { es } from '../src/i18n/locales/es.ts';
import { fr } from '../src/i18n/locales/fr.ts';
import { it } from '../src/i18n/locales/it.ts';
import { ro } from '../src/i18n/locales/ro.ts';

const KEY = 'admin.activity.diagnosticsDownloadedPasswordsKeys';

test('wiring: the message after the download has a time of its own, long enough for the longest language at 200 words a minute', () => {
  const page = readFileSync(new URL('../src/admin/Activity.tsx', import.meta.url), 'utf8');
  const [, ms] = /toast\.show\(tr\('admin\.activity\.diagnosticsDownloadedPasswordsKeys'\), 'success', ([\d_]+)\)/.exec(page) ?? [];
  assert.ok(ms, 'it is shown as long as any other message');
  const words = Math.max(...[en, es, fr, it, ro].map((texts) => String((texts as Record<string, unknown>)[KEY]).split(/\s+/).length));
  assert.ok(Number(ms.replaceAll('_', '')) >= (words / 200) * 60_000, `${ms} ms for ${words} words`);
});
