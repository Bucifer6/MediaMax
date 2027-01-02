import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import type { Catalog } from './src/i18n/core.ts';
import { en } from './src/i18n/locales/en.ts';
import { es } from './src/i18n/locales/es.ts';
import { fr } from './src/i18n/locales/fr.ts';
import { it } from './src/i18n/locales/it.ts';
import { ro } from './src/i18n/locales/ro.ts';
import { PICKED } from './worker/texts.ts';

const CATALOGUES: Record<string, Catalog> = { en, es, fr, it, ro };
const [first, ...others] = Object.keys(CATALOGUES);
const VIRTUAL = 'virtual:worker-texts';
const inWeb = (file: string) => normalizePath(path.resolve(import.meta.dirname, file));

/**
 * The texts of the page of Vibe Worker: only those that it needs (worker/texts.ts), each language in a file of its own, English in the page itself. And the page's
 * own worker/i18n.ts takes the place of the web app's i18n, which would bring all texts along with it.
 */
function workerTexts(): Plugin {
  let replaced = false;
  const picked = (language: string) => JSON.stringify(Object.fromEntries(Object.entries(CATALOGUES[language]!).filter(([key]) => PICKED.test(key))));
  return {
    name: 'worker-texts',
    enforce: 'pre',
    async resolveId(id, from, options) {
      if (id.startsWith(VIRTUAL)) return `\0${id}`;
      const found = await this.resolve(id, from, { ...options, skipSelf: true });
      // (On Windows a path can have either slash.)
      if (!found || normalizePath(found.id) !== inWeb('src/i18n/index.ts')) return null;
      replaced = true;
      return inWeb('worker/i18n.ts');
    },
    load(id) {
      if (id === `\0${VIRTUAL}`) return `export const en = ${picked(first!)};\nexport const others = { ${others.map((l) => `${l}: () => import('${VIRTUAL}/${l}')`).join(', ')} };`;
      if (id.startsWith(`\0${VIRTUAL}/`)) return `export default ${picked(id.slice(-2))};`;
      return null;
    },
    buildEnd(error) {
      if (!error && !replaced) this.error('The page of Vibe Worker would take the web app\'s own i18n, with all of its texts.');
    },
  };
}

/** The page of Vibe Worker (web/worker), which goes with that program (scripts/package-worker.mjs) and never into web/dist. */
export default defineConfig({
  root: inWeb('worker'),
  base: './',
  publicDir: false,
  plugins: [workerTexts(), react()],
  build: {
    outDir: inWeb('worker/dist'),
    emptyOutDir: true,
    // The browsers of the computers that Vibe Worker runs on, not those of TVs.
    target: ['es2022', 'edge111', 'chrome111', 'firefox114'],
    // A part of the web app that the page takes imports others for what the page doesn't use of it. Those stay out, with the texts that they name.
    rolldownOptions: { treeshake: { moduleSideEffects: (id) => !(normalizePath(id).startsWith(`${inWeb('src')}/`) && /\.tsx?$/.test(id)) } },
  },
});
