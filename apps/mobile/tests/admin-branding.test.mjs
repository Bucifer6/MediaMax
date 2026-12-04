// Branding studio helpers (src/admin/brandingColors.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoTextOn, contrast, contrastGrade, daysInMonth, formatMonthDay, isDrawableColor, parseMonthDay, parseRowLimit, toHex } from '../src/admin/brandingColors.ts';

test('toHex normalises short, long and alpha hex; rejects the rest', () => {
  assert.equal(toHex('#ABC'), '#aabbcc');
  assert.equal(toHex(' #D23A72 '), '#d23a72');
  assert.equal(toHex('#d23a72cc'), '#d23a72');
  assert.equal(toHex('red'), null);
  assert.equal(toHex('rgb(0,0,0)'), null);
  assert.equal(toHex('#12345'), null);
  assert.equal(toHex(null), null);
});

test('isDrawableColor accepts hex, rgb/hsl and colour words', () => {
  assert.ok(isDrawableColor('#fff'));
  assert.ok(isDrawableColor('rgba(0, 0, 0, 0.5)'));
  assert.ok(isDrawableColor('hsl(200 50% 40%)'));
  assert.ok(isDrawableColor('transparent'));
  assert.ok(!isDrawableColor(''));
  assert.ok(!isDrawableColor('url(x)'));
});

test('contrast and grades follow WCAG', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(contrast('#777', '#777'), 1);
  assert.equal(contrast('red', '#fff'), null);
  assert.equal(contrastGrade(4.5), 'aa');
  assert.equal(contrastGrade(3.2), 'aaLarge');
  assert.equal(contrastGrade(2.9), 'fail');
});

test('autoTextOn picks dark text on light fills', () => {
  assert.equal(autoTextOn('#ffffff'), '#111111');
  assert.equal(autoTextOn('#D23A72'), '#ffffff');
  assert.equal(autoTextOn('gold'), null);
});

test('month-day parse and format clamp to the calendar', () => {
  assert.deepEqual(parseMonthDay('12-01'), { month: 12, day: 1 });
  assert.deepEqual(parseMonthDay('02-31'), { month: 2, day: 29 });
  assert.deepEqual(parseMonthDay('nonsense'), { month: 1, day: 1 });
  assert.equal(formatMonthDay(4, 31), '04-30');
  assert.equal(formatMonthDay(13, 0), '12-01');
  assert.equal(daysInMonth(2), 29);
  assert.equal(daysInMonth(11), 30);
});

test('parseRowLimit', () => {
  assert.equal(parseRowLimit(''), undefined);
  assert.equal(parseRowLimit('abc'), undefined);
  assert.equal(parseRowLimit('20'), 20);
  assert.equal(parseRowLimit('0'), 1);
  assert.equal(parseRowLimit('500'), 100);
});
