import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accentInkOverride, ensureContrast, guardThemeColors, AA_TEXT } from '../src/theme/contrast.ts';
import { contrast, parseColor } from '../src/theme/ambient.ts';
import { themeVars } from '../src/theme/applyTheme.ts';
import { DEFAULT_THEME } from '../src/theme/defaults.ts';

const ratio = (a: string, b: string) => contrast(parseColor(a)!, parseColor(b)!);

test('passing colours are untouched', () => {
  assert.equal(ensureContrast('#f2f1f6', ['#0c0c10', '#15151b']), '#f2f1f6');
});

test('failing text is adjusted to AA on every surface', () => {
  const out = ensureContrast('#D23A72', ['#0C0C10', '#15151B', '#1D1D25']);
  for (const bg of ['#0C0C10', '#15151B', '#1D1D25']) assert.ok(ratio(out, bg) >= AA_TEXT, `${out} on ${bg}`);
});

test('a careless admin theme gets readable text and button labels', () => {
  const bad = { ...DEFAULT_THEME.colors, background: '#ffffff', surface: '#fafafa', surfaceAlt: '#f0f0f0', text: '#dddddd', textMuted: '#eeeeee', primary: '#ffe066', primaryText: '#ffffff' };
  const g = guardThemeColors(bad);
  assert.ok(ratio(g.text, '#f0f0f0') >= AA_TEXT);
  assert.ok(ratio(g.textMuted, '#f0f0f0') >= AA_TEXT);
  assert.ok(ratio(g.primaryText, '#ffe066') >= AA_TEXT);
  assert.ok(ratio(g.primaryInk, '#ffffff') >= AA_TEXT);
});

test('the stock theme keeps tokens.css accent ink; a dark admin primary gets an override', () => {
  assert.equal(accentInkOverride(DEFAULT_THEME.colors, 'dark'), null);
  const navy = { ...DEFAULT_THEME.colors, primary: '#1a1a6e' };
  const ink = accentInkOverride(navy, 'dark');
  assert.ok(ink && ratio(ink, navy.surfaceAlt) >= AA_TEXT);
  assert.equal(themeVars({ ...DEFAULT_THEME, colors: navy })['--accent-ink'], ink);
  assert.equal(themeVars(DEFAULT_THEME)['--accent-ink'], undefined);
});
