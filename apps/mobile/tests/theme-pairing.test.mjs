// "Match system" and Settings › Theme's Dark / Light / skin choices (src/theme/systemTheme.ts): `<id>` pairs with
// `<id>-light` as on the web (Settings › Look), then the Vibe pair, then the first theme of the mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appearanceMode, appearancePair, pairedThemeId, skinsOf, skinThemeId, systemThemeId } from '../src/theme/systemTheme.ts';

const G = ['#000', '#111', '#222'];
const themes = [
  { id: 'midnight', mode: 'dark', builtIn: true },
  { id: 'daylight', mode: 'light', builtIn: true },
  { id: 'mediamax', mode: 'dark', builtIn: true, brandGradient: G, name: 'Vibe Rose' },
  { id: 'mediamax-light', mode: 'light', builtIn: true, brandGradient: G, name: 'Vibe Rose Light' },
  { id: 'vibe-aurora', mode: 'dark', builtIn: true, brandGradient: G, name: 'Vibe Aurora' },
  { id: 'vibe-aurora-light', mode: 'light', builtIn: true, brandGradient: G, name: 'Vibe Aurora Light' },
  { id: 'vibe-ember', mode: 'dark', builtIn: true, brandGradient: G, name: 'Vibe Ember' },
  { id: 'vibe-ember-light', mode: 'light', builtIn: true, brandGradient: G, name: 'Vibe Ember Light' },
  { id: 'oled', mode: 'dark', builtIn: true },
];
const branding = (defaultThemeId) => ({ themes, defaultThemeId, allowUserThemes: true });

test('Match system pairs the default theme with its own light / dark version', () => {
  assert.equal(systemThemeId(branding('vibe-aurora'), 'light'), 'vibe-aurora-light');
  assert.equal(systemThemeId(branding('vibe-aurora-light'), 'dark'), 'vibe-aurora');
  assert.equal(systemThemeId(branding('vibe-ember'), 'light'), 'vibe-ember-light');
  assert.equal(systemThemeId(branding('mediamax'), 'light'), 'mediamax-light');
  // Not the first light theme in the list (daylight), which the old rule picked.
  assert.notEqual(systemThemeId(branding('vibe-aurora'), 'light'), 'daylight');
});

test('the default already in the wanted mode stays (null = server default)', () => {
  assert.equal(systemThemeId(branding('vibe-aurora'), 'dark'), null);
  assert.equal(systemThemeId(branding('mediamax-light'), 'light'), null);
});

test('a theme without a sibling falls back to the Vibe pair, then the first theme of the mode', () => {
  assert.equal(systemThemeId(branding('oled'), 'light'), 'mediamax-light');
  assert.equal(systemThemeId(branding('daylight'), 'dark'), 'mediamax');
  const noVibe = { themes: themes.filter((t) => !t.id.startsWith('mediamax')), defaultThemeId: 'oled', allowUserThemes: true };
  assert.equal(systemThemeId(noVibe, 'light'), 'daylight');
});

test('pairedThemeId needs the sibling to have the right mode', () => {
  assert.equal(pairedThemeId(themes, 'vibe-ember-light', 'dark'), 'vibe-ember');
  assert.equal(pairedThemeId(themes, 'oled', 'light'), null);
  assert.equal(pairedThemeId([{ id: 'x', mode: 'dark' }, { id: 'x-light', mode: 'dark' }], 'x', 'light'), null);
});

test('Dark / Light switch: the current family, else the Vibe pair', () => {
  assert.deepEqual(appearancePair(branding('mediamax'), 'vibe-ember-light'), { dark: 'vibe-ember', light: 'vibe-ember-light' });
  assert.deepEqual(appearancePair(branding('vibe-aurora'), null), { dark: 'vibe-aurora', light: 'vibe-aurora-light' });
  assert.deepEqual(appearancePair(branding('mediamax'), 'oled'), { dark: 'mediamax', light: 'mediamax-light' });
});

test('appearance mode', () => {
  assert.equal(appearanceMode(branding('mediamax'), null, true), 'system');
  assert.equal(appearanceMode(branding('mediamax'), null, false), 'default');
  assert.equal(appearanceMode(branding('mediamax'), 'vibe-aurora', true), 'dark');
  assert.equal(appearanceMode(branding('mediamax'), 'vibe-aurora-light', false), 'light');
  assert.equal(appearanceMode(branding('mediamax'), 'oled', false), 'custom');
  // Match system needs a light and a dark theme to switch between.
  const darkOnly = { themes: themes.filter((t) => t.mode === 'dark'), defaultThemeId: 'mediamax', allowUserThemes: true };
  assert.equal(appearanceMode(darkOnly, null, true), 'default');
});

test('skins: built-in dark themes with a gradient and a light sibling', () => {
  assert.deepEqual(skinsOf(themes).map((t) => t.id), ['mediamax', 'vibe-aurora', 'vibe-ember']);
});

test('picking a skin keeps the appearance', () => {
  assert.equal(skinThemeId(branding('mediamax'), 'vibe-aurora', 'light', 'dark'), 'vibe-aurora-light');
  assert.equal(skinThemeId(branding('mediamax'), 'vibe-aurora', 'dark', 'light'), 'vibe-aurora');
  assert.equal(skinThemeId(branding('mediamax-light'), 'vibe-ember', 'default', 'dark'), 'vibe-ember-light');
  assert.equal(skinThemeId(branding('mediamax'), 'vibe-ember', 'default', 'light'), 'vibe-ember');
  assert.equal(skinThemeId(branding('mediamax'), 'vibe-ember', 'system', 'light'), 'vibe-ember-light');
  assert.equal(skinThemeId(branding('mediamax'), 'vibe-ember', 'custom', 'light'), 'vibe-ember');
});
