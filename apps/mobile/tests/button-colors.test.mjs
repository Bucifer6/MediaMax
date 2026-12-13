// Button colours by variant (src/components/buttonColors.ts): the `overlay` variant for buttons on the players' fixed
// dark surfaces reads in every built-in theme, light ones included (the error overlay's "Close" was 1.13:1 in Vibe Rose
// Light, owner report 2026-12-13). Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buttonColors, OVERLAY_BUTTON } from '../src/components/buttonColors.ts';
import { AA_NON_TEXT, AA_TEXT, DARK_BACKDROP, composite, contrastRatio, minContrast } from '../src/theme/contrast.ts';

/** Every built-in theme's colours, read from the server's presets so a new theme is covered without editing this file. */
function builtInThemes() {
  const src = readFileSync(new URL('../../../server/src/services/themes.ts', import.meta.url), 'utf8');
  const out = [];
  for (const m of src.matchAll(/id: '([^']+)'[^\n]*mode: '(dark|light)'[\s\S]*?colors: \{([^}]*)\}/g)) {
    const colors = Object.fromEntries([...m[3].matchAll(/(\w+): '(#[0-9A-Fa-f]{3,8})'/g)].map((c) => [c[1], c[2]]));
    out.push({ id: m[1], dark: m[2] === 'dark', colors });
  }
  return out;
}
const THEMES = builtInThemes();

/** What an overlay button is drawn on: the error overlay's 85% black scrim over black and over a white picture, the
 * player's dark backdrop, the Up Next / "Are you still watching?" cards, and a bright picture with nothing over it
 * (TV control bar, skip buttons). */
const SCRIM = 'rgba(0, 0, 0, 0.85)';
const CARD = 'rgba(20, 20, 28, 0.94)';
const UNDER = [
  composite(SCRIM, '#000000'),
  composite(SCRIM, '#FFFFFF'),
  ...DARK_BACKDROP,
  composite(CARD, '#000000'),
  composite(CARD, '#FFFFFF'),
  '#FFFFFF',
  '#000000',
];
/** The button's own fill over each of those: what its label is actually read against. */
const fills = UNDER.map((u) => composite(OVERLAY_BUTTON.bg, u));

test('the built-in themes are all read (light ones included)', () => {
  assert.ok(THEMES.length >= 20, `found ${THEMES.length}`);
  assert.ok(THEMES.some((t) => t.id === 'mediamax-light' && !t.dark));
  for (const t of THEMES) for (const k of ['primary', 'primaryText', 'text', 'danger']) assert.ok(t.colors[k], `${t.id} has ${k}`);
});

test('overlay: the label is at least 4.5:1 on its fill over every dark surface and a bright picture, in every theme', () => {
  for (const t of THEMES) {
    const c = buttonColors('overlay', t.colors, t.dark, '#888888');
    const worst = minContrast(c.fg, fills);
    assert.ok(worst >= AA_TEXT, `${t.id}: label ${worst.toFixed(2)}:1`);
  }
});

test('overlay: the outline is at least 3:1 against the dark surfaces it marks the button on', () => {
  for (const u of [composite(SCRIM, '#000000'), composite(SCRIM, '#FFFFFF'), ...DARK_BACKDROP, composite(CARD, '#000000')]) {
    const r = contrastRatio(OVERLAY_BUTTON.border, u);
    assert.ok(r >= AA_NON_TEXT, `outline on ${u}: ${r.toFixed(2)}:1`);
  }
});

test('overlay: the focused (TV) icon colour is at least 3:1 on the fill, in every theme', () => {
  const onFill = [composite(OVERLAY_BUTTON.bg, '#000000'), composite(OVERLAY_BUTTON.bg, '#FFFFFF')];
  for (const t of THEMES) {
    const c = buttonColors('overlay', t.colors, t.dark, '#888888');
    const worst = minContrast(c.focusIcon, onFill);
    assert.ok(worst >= AA_NON_TEXT, `${t.id}: focus icon ${c.focusIcon} ${worst.toFixed(2)}:1`);
  }
});

test('overlay colours are the same in every theme (fixed, like the surfaces it sits on)', () => {
  const seen = new Set(THEMES.map((t) => {
    const c = buttonColors('overlay', t.colors, t.dark, '#888888');
    return `${c.bg}|${c.fg}|${c.border}`;
  }));
  assert.equal(seen.size, 1);
});

test('why: the theme-following secondary button is unreadable on the dark scrim in a light theme', () => {
  const light = THEMES.find((t) => t.id === 'mediamax-light');
  const c = buttonColors('secondary', light.colors, false, '#888888');
  const onScrim = composite(c.bg, composite(SCRIM, '#000000'));
  assert.ok(contrastRatio(c.fg, onScrim) < AA_NON_TEXT, 'near-black label on near-black: use overlay on fixed dark surfaces');
});

test('the other variants keep their colours', () => {
  const vibe = THEMES.find((t) => t.id === 'mediamax').colors;
  assert.deepEqual(buttonColors('primary', vibe, true, '#444444'), { bg: vibe.primary, fg: vibe.primaryText, border: null, focusIcon: vibe.primaryText });
  assert.deepEqual(buttonColors('danger', vibe, true, '#444444'), { bg: vibe.danger, fg: '#fff', border: null, focusIcon: vibe.primary });
  assert.deepEqual(buttonColors('ghost', vibe, true, '#444444'), { bg: 'transparent', fg: vibe.text, border: '#444444', focusIcon: vibe.primary });
  const sec = buttonColors('secondary', vibe, true, '#444444');
  assert.equal(sec.fg, vibe.text);
  assert.equal(sec.border, null);
  assert.match(sec.bg, /^rgba\(/, 'the theme text colour, translucent');
});
