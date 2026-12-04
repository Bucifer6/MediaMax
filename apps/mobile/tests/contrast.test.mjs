// WCAG contrast helpers and the theme's text-safe "ink" tokens (src/theme/contrast.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, ensureContrast, minContrast, deriveInk, bestOn, AA_TEXT, AA_NON_TEXT } from '../src/theme/contrast.ts';

const VIBE = {
  primary: '#D23A72',
  primaryText: '#FFFFFF',
  background: '#0C0C10',
  surface: '#15151B',
  surfaceAlt: '#1D1D25',
  text: '#F2F1F6',
  textMuted: '#B4B2C2',
  accent: '#8C6BFF',
  border: '#2A2A33',
  success: '#3DD68C',
  warning: '#F5B53D',
  danger: '#FF5D6C',
};
const surfaces = (c) => [c.background, c.surface, c.surfaceAlt];

test('contrast ratio matches the WCAG formula', () => {
  assert.equal(contrastRatio('#000000', '#FFFFFF'), 21);
  assert.equal(contrastRatio('#777777', '#777777'), 1);
  assert.equal(contrastRatio('#fff', '#000'), contrastRatio('#000', '#fff'));
  // The audit's numbers for the stock theme.
  assert.equal(contrastRatio('#D23A72', '#0C0C10').toFixed(2), '4.27');
  assert.equal(contrastRatio('#2A2A33', '#15151B').toFixed(2), '1.28');
});

test('colours that already pass are left alone', () => {
  assert.equal(ensureContrast('#F2F1F6', surfaces(VIBE)), '#F2F1F6');
  assert.equal(ensureContrast('#B4B2C2', surfaces(VIBE)), '#B4B2C2');
});

test('the stock pink is lightened just enough to read as text on every surface', () => {
  const ink = ensureContrast(VIBE.primary, surfaces(VIBE), AA_TEXT);
  assert.notEqual(ink, VIBE.primary);
  assert.ok(minContrast(ink, surfaces(VIBE)) >= AA_TEXT);
  // Still recognisably the brand colour: not pushed to white.
  assert.ok(minContrast(ink, surfaces(VIBE)) < 5.2, ink);
});

test('light themes darken instead of lighten', () => {
  const bgs = ['#FFFFFF', '#F5F5F7', '#ECECF0'];
  const ink = ensureContrast('#FF8AB3', bgs, AA_TEXT);
  assert.ok(minContrast(ink, bgs) >= AA_TEXT);
  assert.ok(contrastRatio(ink, '#000000') < contrastRatio('#FF8AB3', '#000000'), 'darker than the input');
});

test('borders reach 3:1 for component boundaries', () => {
  const b = ensureContrast(VIBE.border, surfaces(VIBE), AA_NON_TEXT);
  assert.ok(minContrast(b, surfaces(VIBE)) >= AA_NON_TEXT);
});

test('a mid-grey background is met by moving towards the extreme that works', () => {
  const out = ensureContrast('#808080', ['#777777'], AA_TEXT);
  assert.ok(minContrast(out, ['#777777']) >= AA_TEXT, out);
});

test('impossible backgrounds (white and black at once) fall back to the better extreme', () => {
  const out = ensureContrast('#808080', ['#FFFFFF', '#000000'], AA_TEXT);
  assert.ok(out === '#FFFFFF' || out === '#0B0A1F');
});

test('invalid colours pass through', () => {
  assert.equal(ensureContrast('nope', ['#000']), 'nope');
  assert.equal(ensureContrast('#fff', ['bad']), '#fff');
});

test('deriveInk: the stock theme keeps its text colours and gets a readable pink and a 3:1 border', () => {
  const ink = deriveInk(VIBE);
  assert.equal(ink.text, VIBE.text);
  assert.equal(ink.textMuted, VIBE.textMuted);
  assert.equal(ink.onPrimary, '#FFFFFF');
  for (const k of ['text', 'textMuted', 'primary', 'accent', 'success', 'warning', 'danger']) {
    assert.ok(minContrast(ink[k], surfaces(VIBE)) >= AA_TEXT, `${k} ${ink[k]}`);
  }
  assert.ok(minContrast(ink.border, surfaces(VIBE)) >= AA_NON_TEXT);
});

test('deriveInk guards a careless admin theme', () => {
  const bad = { ...VIBE, background: '#FFFFFF', surface: '#FAFAFA', surfaceAlt: '#F0F0F0', text: '#DDDDDD', textMuted: '#EEEEEE', primary: '#FFE066', primaryText: '#FFFFFF' };
  const ink = deriveInk(bad);
  assert.ok(minContrast(ink.text, surfaces(bad)) >= AA_TEXT);
  assert.ok(minContrast(ink.textMuted, surfaces(bad)) >= AA_TEXT);
  assert.ok(minContrast(ink.primary, surfaces(bad)) >= AA_TEXT);
  // White on yellow fails, so button labels switch to the dark ink.
  assert.equal(ink.onPrimary, '#0B0A1F');
  assert.equal(bestOn('#FFE066'), '#0B0A1F');
});
