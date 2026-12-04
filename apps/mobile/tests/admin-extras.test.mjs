import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLUGIN_SECRET_MASK,
  arrTimeLeft,
  catalogState,
  cleanWebhookId,
  formatTimeLeft,
  hostOf,
  isClockTime,
  isRepositoryUrl,
  pluginInitialValue,
  pluginSettingsPayload,
} from '../src/admin/extras.ts';

test('arrTimeLeft / formatTimeLeft read download-client times', () => {
  assert.equal(arrTimeLeft(null), null);
  assert.deepEqual(arrTimeLeft('1.02:03:04'), { d: 1, h: 2, min: 3, s: 4 });
  assert.equal(arrTimeLeft('soon'), 'soon');
  assert.equal(formatTimeLeft(null), '—');
  assert.equal(formatTimeLeft('1.02:03:04'), '1 d 2 h');
  assert.equal(formatTimeLeft('02:03:04'), '2 h 3 min');
  assert.equal(formatTimeLeft('00:05:09'), '5 min');
  assert.equal(formatTimeLeft('00:00:09'), '9 s');
  assert.equal(formatTimeLeft('weird'), 'weird');
});

test('isRepositoryUrl wants https, http only for localhost', () => {
  assert.ok(isRepositoryUrl('https://example.com/repo.json'));
  assert.ok(isRepositoryUrl('http://localhost:8080/repo.json'));
  assert.ok(isRepositoryUrl('http://127.0.0.1/repo.json'));
  assert.ok(!isRepositoryUrl('http://example.com/repo.json'));
  assert.ok(!isRepositoryUrl('ftp://example.com'));
  assert.ok(!isRepositoryUrl('example.com'));
  assert.ok(!isRepositoryUrl('http://localhost.evil.com/x'));
});

test('hostOf, isClockTime, cleanWebhookId', () => {
  assert.equal(hostOf('https://a.b.c:8080/x?y'), 'a.b.c:8080');
  assert.equal(hostOf('not a url'), 'not a url');
  assert.ok(isClockTime('02:30'));
  assert.ok(isClockTime('23:59'));
  assert.ok(!isClockTime('24:00'));
  assert.ok(!isClockTime('2:30'));
  assert.equal(cleanWebhookId('vibe hook!_1-a'), 'vibehook_1-a');
});

test('catalogState compares the newest version with the installed one', () => {
  const versions = [{ version: '1.2.0' }, { version: '1.10.0' }, { version: '1.9.0' }];
  assert.deepEqual(catalogState({ versions, installedVersion: null }), { state: 'new', latest: '1.10.0' });
  assert.deepEqual(catalogState({ versions, installedVersion: '1.9.0' }), { state: 'update', latest: '1.10.0' });
  assert.deepEqual(catalogState({ versions, installedVersion: null }, '1.10.0'), { state: 'current', latest: '1.10.0' });
  assert.deepEqual(catalogState({ versions: [], installedVersion: '1.0.0' }), { state: 'current', latest: null });
});

test('pluginInitialValue', () => {
  assert.equal(pluginInitialValue({ type: 'boolean', default: true }, undefined), true);
  assert.equal(pluginInitialValue({ type: 'boolean' }, 'true'), true);
  assert.equal(pluginInitialValue({ type: 'number', default: 5 }, undefined), '5');
  assert.equal(pluginInitialValue({ type: 'string' }, null), '');
});

test('pluginSettingsPayload validates and skips untouched secrets', () => {
  const defs = [
    { key: 'name', type: 'string', required: true },
    { key: 'n', type: 'number' },
    { key: 'key', type: 'secret', required: true },
    { key: 'on', type: 'boolean', required: true },
    { key: 'pick', type: 'select' },
  ];
  const ok = pluginSettingsPayload(defs, { name: 'x', n: '3', key: PLUGIN_SECRET_MASK, on: false, pick: '' }, new Set());
  assert.deepEqual(ok, { values: { name: 'x', n: 3, on: false, pick: null }, errors: {} });
  const bad = pluginSettingsPayload(defs, { name: '', n: 'abc', key: '', on: true, pick: 'a' }, new Set(['key']));
  assert.deepEqual(bad.errors, { name: 'required', n: 'number', key: 'required' });
  const changedSecret = pluginSettingsPayload(defs, { name: 'x', n: '', key: 'secret', on: true, pick: 'a' }, new Set(['key']));
  assert.deepEqual(changedSecret.values, { name: 'x', n: null, key: 'secret', on: true, pick: 'a' });
  const unsetSecret = pluginSettingsPayload(defs, { name: 'x', n: '', key: '', on: true, pick: 'a' }, new Set());
  assert.deepEqual(unsetSecret.errors, { key: 'required' });
});
