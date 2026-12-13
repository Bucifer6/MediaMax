import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permissionsPatch, sharedPermissions } from '../src/admin/bulkPermissions.ts';

const base = { movie: 'request', show: 'request', movie4k: 'none', show4k: 'none', music: 'none', book: 'none', manageRequests: false, reportIssues: true, watchlistAutoRequest: false };

test('sharedPermissions: keeps what every user has, leaves out what they differ on', () => {
  const a = { ...base };
  const b = { ...base, movie: 'auto', manageRequests: true };
  const shared = sharedPermissions([a, b]);
  assert.equal(shared.show, 'request');
  assert.equal(shared.reportIssues, true);
  assert.equal('movie' in shared, false);
  assert.equal('manageRequests' in shared, false);
  assert.deepEqual(sharedPermissions([a]), a);
  assert.deepEqual(sharedPermissions([]), {});
});

test('permissionsPatch: only the keys changed here, a differing key once it is set', () => {
  const start = sharedPermissions([{ ...base }, { ...base, movie: 'auto' }]);
  assert.deepEqual(permissionsPatch(start, start), {});
  // Setting the shared value again sends nothing; picking a level for the differing key sends it.
  assert.deepEqual(permissionsPatch(start, { ...start, show: 'request' }), {});
  assert.deepEqual(permissionsPatch(start, { ...start, movie: 'request' }), { movie: 'request' });
  assert.deepEqual(permissionsPatch(start, { ...start, show: 'auto', reportIssues: false }), { show: 'auto', reportIssues: false });
  // A switch toggled on and back off is still a choice for users who differed on it.
  const mixedSwitch = sharedPermissions([{ ...base }, { ...base, watchlistAutoRequest: true }]);
  assert.deepEqual(permissionsPatch(mixedSwitch, { ...mixedSwitch, watchlistAutoRequest: false }), { watchlistAutoRequest: false });
});
