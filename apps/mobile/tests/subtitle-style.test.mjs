// Subtitle appearance and in-player sync (src/player/subtitleStyle.ts): defaults and reset, the look drawn for each
// preset and fine-tune field, lift, the delay steps and the word-replacement clean-up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SUBTITLE_STYLE, RESET_SUBTITLE_STYLE, cleanReplacements, formatSubDelay, isDefaultSubtitleStyle, nudgeSubDelay, rangeChoices,
  rangeDefault, replacementsChanged, subtitleFontFamily, subtitleLift, subtitleLook, subtitleStyleOf, syncMovedKind,
} from '../src/player/subtitleStyle.ts';

test('defaults, reset and the "is default" check', () => {
  assert.deepEqual(subtitleStyleOf(null), DEFAULT_SUBTITLE_STYLE);
  assert.equal(isDefaultSubtitleStyle(undefined), true);
  assert.equal(isDefaultSubtitleStyle({ size: 'large' }), false);
  assert.equal(isDefaultSubtitleStyle({ fontScale: 120 }), false);
  // Reset clears every free-form field (null = cleared on the server) and keeps the presets' defaults.
  assert.equal(RESET_SUBTITLE_STYLE.fontScale, null);
  assert.equal(RESET_SUBTITLE_STYLE.textColor, null);
  assert.equal(RESET_SUBTITLE_STYLE.size, 'medium');
  assert.equal(isDefaultSubtitleStyle(RESET_SUBTITLE_STYLE), true);
  // Clean-up switches are not part of the look.
  assert.equal(isDefaultSubtitleStyle({ stripSdh: true, hdrStyleEnabled: true }), true);
});

test('size presets and the free text size', () => {
  assert.equal(subtitleLook({ size: 'small' }, 'ios').scale, 0.75);
  assert.equal(subtitleLook({ size: 'xlarge' }, 'ios').scale, 1.65);
  assert.equal(subtitleLook({ size: 'small', fontScale: 140 }, 'ios').scale, 1.4);
});

test('colours: preset, custom, HDR comfort', () => {
  assert.equal(subtitleLook({ color: 'yellow' }, 'ios').color, '#FFE94D');
  assert.equal(subtitleLook({ color: 'yellow', textColor: '#ff0000' }, 'ios').color, '#ff0000');
  assert.equal(subtitleLook({ textColor: '#ff0000' }, 'ios', '#b3b3b3').color, '#b3b3b3');
});

test('boxes: translucent / solid, custom colour, opacity and corners', () => {
  assert.equal(subtitleLook({ background: 'box' }, 'ios').backgroundColor, 'rgba(0,0,0,0.62)');
  assert.equal(subtitleLook({ background: 'boxSolid' }, 'ios').backgroundColor, 'rgba(0,0,0,1)');
  const look = subtitleLook({ background: 'box', backgroundColor: '#102030', backgroundOpacity: 40, cornerRadius: 8 }, 'ios');
  assert.equal(look.backgroundColor, 'rgba(16,32,48,0.4)');
  assert.equal(look.borderRadius, 8);
  // No box: no background, no corners, whatever the box fields say.
  const plain = subtitleLook({ background: 'shadow', backgroundColor: '#102030', cornerRadius: 8 }, 'ios');
  assert.equal(plain.backgroundColor, 'transparent');
  assert.equal(plain.borderRadius, 0);
});

test('edges: outline (colour, width), drop shadow (opacity, blur), none', () => {
  const outline = subtitleLook({ background: 'shadow', edge: 'outline', outlineColor: '#ff0000', outlineWidth: 4 }, 'ios');
  assert.equal(outline.textShadowColor, 'rgba(255,0,0,0.95)');
  assert.equal(outline.textShadowRadius, 10);
  const shadow = subtitleLook({ background: 'shadow', edge: 'shadow', shadowOpacity: 50, shadowBlur: 7 }, 'ios');
  assert.equal(shadow.textShadowColor, 'rgba(0,0,0,0.5)');
  assert.equal(shadow.textShadowRadius, 7);
  assert.deepEqual(shadow.textShadowOffset, { width: 2, height: 2 });
  assert.equal(subtitleLook({ background: 'shadow', edge: 'none' }, 'ios').textShadowColor, undefined);
  assert.equal(subtitleLook({ background: 'none' }, 'ios').textShadowColor, undefined);
});

test('weight and fonts', () => {
  assert.equal(subtitleLook({}, 'ios').weight, '600');
  assert.equal(subtitleLook({ bold: false }, 'ios').weight, '400');
  assert.equal(subtitleLook({ font: 'mono' }, 'android').weight, '500');
  assert.equal(subtitleFontFamily('default', 'ios'), undefined);
  assert.equal(subtitleFontFamily('serif', 'ios'), 'Georgia');
  assert.equal(subtitleFontFamily('serif', 'android'), 'serif');
  assert.equal(subtitleFontFamily('mono', 'android'), 'monospace');
});

test('lift: vertical offset wins over "raised"', () => {
  assert.equal(subtitleLift({}, 1000, 50), 0);
  assert.equal(subtitleLift({ position: 'raised' }, 1000, 50), 50);
  assert.equal(subtitleLift({ position: 'raised', verticalOffset: 15 }, 1000, 50), 150);
});

test('fine-tune ranges', () => {
  assert.deepEqual(rangeChoices('outlineWidth'), [1, 2, 3, 4, 5]);
  assert.equal(rangeChoices('fontScale')[0], 50);
  assert.equal(rangeChoices('fontScale').at(-1), 200);
  // A saved value between steps (set on the web's slider) stays selectable.
  assert.ok(rangeChoices('fontScale', 115).includes(115));
  assert.ok(!rangeChoices('fontScale', 999).includes(999));
  assert.equal(rangeDefault('backgroundOpacity', subtitleStyleOf({ background: 'boxSolid' })), 100);
  assert.equal(rangeDefault('backgroundOpacity', subtitleStyleOf({ background: 'box' })), 62);
});

test('subtitle delay: 0.1 s steps, ±10 s, reset', () => {
  assert.equal(nudgeSubDelay(0, 100), 100);
  assert.equal(nudgeSubDelay(100, -100), 0);
  assert.equal(nudgeSubDelay(9950, 1000), 10000);
  assert.equal(nudgeSubDelay(-9900, -1000), -10000);
  assert.equal(nudgeSubDelay(1234, 0), 1200);
  assert.equal(nudgeSubDelay(5000, null), 0);
  assert.equal(formatSubDelay(0), '0.0s');
  assert.equal(formatSubDelay(300), '+0.3s');
  assert.equal(formatSubDelay(-1250), '−1.25s');
});

test('AutoSync result kinds', () => {
  assert.equal(syncMovedKind({ ratio: 1, offsetMs: 1200, groups: [] }), 'offset');
  assert.equal(syncMovedKind({ ratio: 1.0427, offsetMs: 0, groups: [] }), 'rate');
  assert.equal(syncMovedKind({ ratio: 1, offsetMs: 0, groups: [{ fromMs: 0, offsetMs: 300 }] }), 'parts');
});

test('word replacements: trimmed, empty rows dropped, capped', () => {
  assert.deepEqual(cleanReplacements([{ from: ' damn ', to: ' darn' }, { from: '  ', to: 'x' }]), [{ from: 'damn', to: 'darn' }]);
  const many = Array.from({ length: 60 }, (_, i) => ({ from: `w${i}`, to: '' }));
  assert.equal(cleanReplacements(many).length, 50);
  assert.equal(cleanReplacements([{ from: 'x'.repeat(80), to: '' }])[0].from.length, 60);
  assert.equal(replacementsChanged([{ from: 'damn ', to: 'darn' }], [{ from: 'damn', to: 'darn' }]), false);
  assert.equal(replacementsChanged([{ from: 'damn', to: 'dang' }], [{ from: 'damn', to: 'darn' }]), true);
  // A new empty row is not a change until it has a word.
  assert.equal(replacementsChanged([{ from: 'a', to: 'b' }, { from: '', to: '' }], [{ from: 'a', to: 'b' }]), false);
  assert.equal(replacementsChanged([], undefined), false);
});
