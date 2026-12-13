// WCAG contrast helpers and the theme's text-safe "ink" tokens (src/theme/contrast.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, ensureContrast, shadeForWhite, minContrast, deriveInk, bestOn, composite, inkOn, textContrastMin, AA_TEXT, AA_NON_TEXT, AA_LARGE_TEXT, DARK_BACKDROP } from '../src/theme/contrast.ts';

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
  assert.equal(ink.onPrimarySmall, '#0B0A1F');
  assert.equal(bestOn('#FFE066'), '#0B0A1F');
});

test('translucent colours are composited over the background before measuring', () => {
  assert.equal(composite('rgba(255,255,255,0.5)', '#000000'), '#808080');
  assert.equal(composite('#FFFFFF80', '#000000'), '#808080');
  assert.equal(composite('#123456', '#FFFFFF'), '#123456'); // opaque: unchanged
  // 60 % white on black reads ~7.6:1, not the 21:1 an alpha-blind check would report.
  const r = contrastRatio('rgba(255,255,255,0.6)', '#000000');
  assert.ok(r > 7 && r < 8.5, String(r));
  // Faint white on white is invisible: about 1:1.
  assert.ok(contrastRatio('rgba(255,255,255,0.3)', '#FFFFFF') < 1.01);
  // 20 % white on near-black fails 4.5:1 and is replaced by an opaque colour that passes.
  const fixed = ensureContrast('rgba(255,255,255,0.2)', ['#0C0C10'], AA_TEXT);
  assert.match(fixed, /^#[0-9A-F]{6}$/);
  assert.ok(contrastRatio(fixed, '#0C0C10') >= AA_TEXT, fixed);
  // A translucent muted text that already passes stays translucent.
  assert.equal(ensureContrast('rgba(255,255,255,0.7)', ['#000000'], AA_TEXT), 'rgba(255,255,255,0.7)');
});

test('deriveInk measures against translucent cards as seen over the background', () => {
  // A dark theme with frosted cards (8 % white): alpha-blind, the cards counted as pure white and the light text was
  // darkened into mud. Composited, the cards are near-black and the theme's text is kept.
  const frosted = { ...VIBE, surface: 'rgba(255,255,255,0.08)', surfaceAlt: 'rgba(255,255,255,0.12)' };
  const ink = deriveInk(frosted);
  assert.equal(ink.text, VIBE.text);
  assert.equal(ink.textMuted, VIBE.textMuted);
  const seen = [VIBE.background, composite(frosted.surface, VIBE.background), composite(frosted.surfaceAlt, VIBE.background)];
  for (const k of ['text', 'textMuted', 'primary', 'accent']) assert.ok(minContrast(ink[k], seen) >= AA_TEXT, `${k} ${ink[k]}`);
});

test('large or bold text needs 3:1, small text 4.5:1', () => {
  assert.equal(textContrastMin(12, '600'), AA_TEXT); // caption
  assert.equal(textContrastMin(16, '700'), AA_TEXT); // body bold: still normal size
  assert.equal(textContrastMin(18.66, '700'), AA_LARGE_TEXT); // 14 pt bold
  assert.equal(textContrastMin(18.66, 'bold'), AA_LARGE_TEXT);
  assert.equal(textContrastMin(20, '400'), AA_TEXT);
  assert.equal(textContrastMin(24, '400'), AA_LARGE_TEXT); // 18 pt
});

test('labels on the brand fill: 3:1 kept for buttons, 4.5:1 for small text', () => {
  // White on a mid orange: 3:1 but not 4.5:1.
  const theme = { ...VIBE, primary: '#E8590C', primaryText: '#FFFFFF' };
  const r = contrastRatio('#FFFFFF', '#E8590C');
  assert.ok(r >= AA_LARGE_TEXT && r < AA_TEXT, String(r));
  const ink = deriveInk(theme);
  assert.equal(ink.onPrimary, '#FFFFFF'); // the admin's choice stays on buttons
  assert.equal(ink.onPrimarySmall, bestOn('#E8590C')); // badges / counters switch when white can't reach 4.5:1
  assert.ok(contrastRatio(ink.onPrimarySmall, '#E8590C') >= contrastRatio('#FFFFFF', '#E8590C'));
});

test('ink on the dark player / Now Playing backdrops', () => {
  // The stock pink reads on black but not on the dark grey of artwork through the scrim: lightened just enough.
  const ink = inkOn(VIBE.primary, DARK_BACKDROP, AA_TEXT);
  assert.ok(minContrast(ink, [...DARK_BACKDROP]) >= AA_TEXT, ink);
  // A brand colour that already reads there is used as-is (not the theme-surface ink).
  assert.equal(inkOn('#FF8AB3', DARK_BACKDROP, AA_TEXT), '#FF8AB3');
  // A dark brand colour on a light theme: its theme ink would darken it, on the dark backdrop it is lightened.
  const navy = '#1F3A93';
  assert.ok(contrastRatio(inkOn(navy, DARK_BACKDROP), '#000000') > contrastRatio(navy, '#000000'));
  // Memoised: same answer.
  assert.equal(inkOn(navy, DARK_BACKDROP), inkOn(navy, DARK_BACKDROP));
});

test('shadeForWhite darkens pale light-theme tile tints until white text reaches the target', () => {
  // Library tiles in light themes: tint mixed 75 % into a near-white background (Vibe Rose Light, Aurora Light, Ember Light).
  for (const pale of ['#F3C9D8', '#BFEDE6', '#FFE1C9', '#F7F7FA']) {
    const shaded = shadeForWhite(pale, 5.2);
    assert.ok(contrastRatio('#FFFFFF', shaded) >= 5.2, `${pale} → ${shaded}`);
    // 92 % white caption on it still passes AA.
    assert.ok(contrastRatio(composite('rgba(255,255,255,0.92)', shaded), shaded) >= AA_TEXT, `caption on ${shaded}`);
  }
  // Already dark enough (dark themes): unchanged.
  assert.equal(shadeForWhite('#3A1F2B', 5.2), '#3A1F2B');
});
