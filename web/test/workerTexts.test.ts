// Which texts go into the page of Vibe Worker (web/worker/texts.ts). A text that isn't picked would show as its key, and one that a language lacks as English:
// nothing else notices either. The page is built here as it is shipped, for only that says what it keeps of the parts that it shares with the web app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build, normalizePath, type Rolldown } from 'vite';
import { en } from '../src/i18n/locales/en.ts';
import { es } from '../src/i18n/locales/es.ts';
import { fr } from '../src/i18n/locales/fr.ts';
import { it } from '../src/i18n/locales/it.ts';
import { ro } from '../src/i18n/locales/ro.ts';
import config from '../vite.worker.config.ts';
import { PICKED } from '../worker/texts.ts';

const CATALOGUES: Record<string, Record<string, unknown>> = { en, es, fr, it, ro };
const PAGE = path.resolve(import.meta.dirname, '../worker');
const APP = normalizePath(path.resolve(import.meta.dirname, '../src'));

/** Every key of a catalogue that a piece of code names as it stands. (Those that are put together from parts all begin with `worker.`.) */
const keysIn = (code: string) => [...new Set([...code.matchAll(/(["'`])([\w.]+)\1/g)].map((m) => m[2]!))].filter((key) => key in en);
const notPicked = (code: string, picked = PICKED) => keysIn(code).filter((key) => !picked.test(key));

const { output } = (await build({ ...config, configFile: false, logLevel: 'error', build: { ...config.build, write: false } })) as Rolldown.RolldownOutput;
const scripts = output.filter((file) => file.type === 'chunk');
const kept = scripts.flatMap(({ modules }) => Object.entries(modules)).filter(([, { code }]) => code);
/** What is left in the page of the web app's own files, and the page's own files as they are written: what one step doesn't use yet the next one does. */
const ofTheApp = kept.filter(([id]) => id.startsWith(`${APP}/`)).map(([, { code }]) => code).join('\n');
const ofThePage = fs.readdirSync(PAGE).filter((name) => /\.tsx?$/.test(name)).map((name) => fs.readFileSync(path.join(PAGE, name), 'utf8')).join('\n');

test('every text that the page and the parts it uses name is picked, and in every language', () => {
  const [app, page] = [keysIn(ofTheApp), keysIn(ofThePage)];
  for (const key of ['web.ui.loading', 'admin.hwText.noNvidiaGpu', 'admin.hwText.failed']) assert.ok(app.includes(key), `found in the web app's parts: ${key}`);
  for (const key of ['web.setupWizard.getStarted', 'app.connect.connect', 'admin.workers.state.ready', 'worker.hint.vpn']) assert.ok(page.includes(key), `found in the page: ${key}`);
  assert.deepEqual(notPicked(`${ofTheApp}\n${ofThePage}`), []);
  const picked = Object.keys(en).filter((key) => PICKED.test(key));
  assert.ok(picked.includes('worker.problem.blocked'), 'a key that is put together from parts');
  for (const [code, texts] of Object.entries(CATALOGUES)) assert.deepEqual(picked.filter((key) => !(key in texts)), [], code);
});

test('a text that was forgotten is noticed', () => {
  const withoutConnect = new RegExp(PICKED.source.replace('app\\.connect\\.connect', 'none'));
  assert.deepEqual(notPicked(ofThePage, withoutConnect), ['app.connect.connect']);
  assert.deepEqual(notPicked('t("nav.home"); t("worker.do.stop"); t("no.such.key")'), ['nav.home']);
});

test('each language is a file of its own with the picked texts, and the web app\'s catalogues stay out', () => {
  const has = (text: string) => scripts.filter(({ code }) => code.includes(text));
  for (const texts of [es, fr, it, ro]) {
    const [file, ...more] = has(texts['worker.approval.waiting'] as string);
    assert.ok(file && !file.isEntry && !more.length, texts['worker.approval.waiting'] as string);
    assert.ok(file.code.includes(texts['app.connect.connect'] as string));
  }
  const [main] = has(en['worker.approval.waiting']);
  assert.ok(main?.isEntry);
  assert.deepEqual(kept.map(([id]) => id).filter((id) => id === `${APP}/i18n/index.ts` || id.startsWith(`${APP}/i18n/locales/`)), []);
  assert.deepEqual(has(en['web.setupWizard.createYourAdminAccount']), []);
});
