import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, versionCodeOf } from '../src/utils/versions.ts';

test('version compare: numbers, v prefix, pre-releases before the release', () => {
  assert.ok(compareVersions('1.10.0', '1.9.2') > 0);
  assert.equal(compareVersions('v0.8.0', '0.8.0'), 0);
  assert.ok(compareVersions('0.8.0-beta.1', '0.8.0') < 0);
  assert.ok(compareVersions('0.8.0', '0.8.0-beta.2') > 0);
  assert.ok(compareVersions('0.8.0-beta.10', '0.8.0-beta.9') > 0, 'numeric pre-release parts');
});

test('build codes: betas above the previous release, below their own final', () => {
  assert.equal(versionCodeOf('0.8.0'), 80099);
  assert.equal(versionCodeOf('0.8.1-beta.1'), 80101);
  assert.ok(versionCodeOf('0.8.1-beta.1') > versionCodeOf('0.8.0'));
  assert.ok(versionCodeOf('0.8.1') > versionCodeOf('0.8.1-beta.40'));
  assert.equal(versionCodeOf('0.9.0-beta'), 90000);
});
