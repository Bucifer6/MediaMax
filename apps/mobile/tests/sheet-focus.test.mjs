// TV initial focus in OptionSheet (src/utils/sheetFocus.ts): a destructive first option must not be pre-focused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preferredOptionKey } from '../src/utils/sheetFocus.ts';

test('the selected option wins', () => {
  assert.equal(preferredOptionKey([{ key: 'a' }, { key: 'b', selected: true }]), 'b');
});

test('a confirmation with Delete first focuses Cancel', () => {
  assert.equal(preferredOptionKey([{ key: 'yes', destructive: true }, { key: 'no' }]), 'no');
});

test('disabled options are skipped; all-destructive falls back to the first enabled', () => {
  assert.equal(preferredOptionKey([{ key: 'a', disabled: true }, { key: 'b' }]), 'b');
  assert.equal(preferredOptionKey([{ key: 'x', destructive: true }]), 'x');
  assert.equal(preferredOptionKey([]), undefined);
});
