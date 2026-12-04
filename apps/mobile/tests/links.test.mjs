import test from 'node:test';
import assert from 'node:assert/strict';
import { linkServer, passwordCheck, sameServer } from '../src/utils/links.ts';

test('linkServer takes the first trimmed value', () => {
  assert.equal(linkServer(undefined), '');
  assert.equal(linkServer(' https://media.example.com '), 'https://media.example.com');
  assert.equal(linkServer(['http://a', 'http://b']), 'http://a');
});

test('sameServer ignores scheme, case and trailing slashes', () => {
  assert.ok(sameServer('https://Media.example.com/', 'http://media.example.com'));
  assert.ok(sameServer('192.168.1.5:8096', 'http://192.168.1.5:8096//'));
  assert.ok(!sameServer('https://a.example.com', 'https://b.example.com'));
  assert.ok(!sameServer('', 'https://a.example.com'));
});

test('passwordCheck follows the web rules', () => {
  assert.deepEqual(passwordCheck('', ''), { tooShort: false, mismatch: false, ok: false });
  assert.deepEqual(passwordCheck('short', ''), { tooShort: true, mismatch: false, ok: false });
  assert.deepEqual(passwordCheck('longenough', 'longenougX'), { tooShort: false, mismatch: true, ok: false });
  assert.deepEqual(passwordCheck('longenough', 'longenough'), { tooShort: false, mismatch: false, ok: true });
});
