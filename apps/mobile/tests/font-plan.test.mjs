// Typefaces (src/theme/fontPlan.ts): the Vibe pairing by default, a theme's own loaded font everywhere, the system
// font only when asked for, and the static weight files picked for a weight / italic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fontPlan, isDisplayVariant, numericWeight, vibeFont } from '../src/theme/fontPlan.ts';

const LUMEN = "'Figtree Variable', 'Figtree', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const vibe = (face) => ({ kind: 'vibe', face });

test('Vibe themes (fontUrl null) get Figtree body and Outfit display', () => {
  assert.deepEqual(fontPlan({ fontFamily: LUMEN }), { body: vibe('figtree'), display: vibe('outfit') });
  // The app's fallback theme says 'System': it is the Vibe brand theme.
  assert.deepEqual(fontPlan({ fontFamily: 'System' }), { body: vibe('figtree'), display: vibe('outfit') });
  assert.deepEqual(fontPlan({ fontFamily: null }), { body: vibe('figtree'), display: vibe('outfit') });
});

test("a font native can't load (Google Fonts CSS) falls back to the Vibe pairing", () => {
  assert.deepEqual(fontPlan({ fontFamily: "'Inter', system-ui, sans-serif" }), { body: vibe('figtree'), display: vibe('outfit') });
  assert.deepEqual(fontPlan({ fontFamily: "'Playfair Display', Georgia, serif" }), { body: vibe('figtree'), display: vibe('outfit') });
});

test('a theme set in Outfit uses the bundled Outfit everywhere', () => {
  assert.deepEqual(fontPlan({ fontFamily: "'Outfit', system-ui, sans-serif" }), { body: vibe('outfit'), display: vibe('outfit') });
});

test('an explicit system-ui theme keeps the system font', () => {
  assert.deepEqual(fontPlan({ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }), { body: { kind: 'system' }, display: { kind: 'system' } });
});

test("a theme's loaded font file overrides both faces", () => {
  const remote = { kind: 'remote', family: 'Baloo' };
  assert.deepEqual(fontPlan({ fontFamily: "'Baloo', cursive" }, 'Baloo'), { body: remote, display: remote });
  // Even over a Figtree stack.
  assert.deepEqual(fontPlan({ fontFamily: LUMEN }, 'Brand Sans'), { body: { kind: 'remote', family: 'Brand Sans' }, display: { kind: 'remote', family: 'Brand Sans' } });
});

test('display variants: hero and titles; headings only on TV', () => {
  assert.equal(isDisplayVariant('hero', false), true);
  assert.equal(isDisplayVariant('title', false), true);
  assert.equal(isDisplayVariant('heading', false), false);
  assert.equal(isDisplayVariant('heading', true), true);
  assert.equal(isDisplayVariant('body', true), false);
  assert.equal(isDisplayVariant('caption', true), false);
});

test('weights map to the nearest bundled file (heavier on a tie)', () => {
  assert.equal(numericWeight(undefined), 400);
  assert.equal(numericWeight('bold'), 700);
  assert.equal(numericWeight('normal'), 400);
  assert.equal(numericWeight('600'), 600);
  assert.deepEqual(vibeFont('figtree', '700'), { fontFamily: 'Figtree_700Bold', fontWeight: '700', fontStyle: 'normal' });
  assert.deepEqual(vibeFont('figtree', undefined), { fontFamily: 'Figtree_400Regular', fontWeight: '400', fontStyle: 'normal' });
  assert.equal(vibeFont('figtree', '300').fontFamily, 'Figtree_400Regular');
  assert.equal(vibeFont('figtree', 900).fontFamily, 'Figtree_900Black');
  // Outfit ships 500–800.
  assert.equal(vibeFont('outfit', '400').fontFamily, 'Outfit_500Medium');
  assert.equal(vibeFont('outfit', '900').fontFamily, 'Outfit_800ExtraBold');
  assert.equal(vibeFont('outfit', '650').fontFamily, 'Outfit_700Bold');
});

test('italic uses the italic files where there are some, else asks the platform to slant', () => {
  assert.deepEqual(vibeFont('figtree', '400', true), { fontFamily: 'Figtree_400Regular_Italic', fontWeight: '400', fontStyle: 'italic' });
  assert.deepEqual(vibeFont('figtree', '800', true), { fontFamily: 'Figtree_700Bold_Italic', fontWeight: '700', fontStyle: 'italic' });
  assert.deepEqual(vibeFont('outfit', '600', true), { fontFamily: 'Outfit_600SemiBold', fontWeight: '600', fontStyle: 'italic' });
});
