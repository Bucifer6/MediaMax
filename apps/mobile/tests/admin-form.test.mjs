import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBitrate,
  formatList,
  formatUptime,
  getPath,
  inviteState,
  isDirty,
  matchesQuery,
  moveItem,
  parseListInput,
  parseNumberInput,
  relativeParts,
  setPath,
  taskInterval,
  toggleInSelection,
  topLevelPatch,
} from '../src/admin/form.ts';

test('getPath / setPath: dotted paths, copies along the way', () => {
  const s = { transcoding: { hwAccel: 'none', threads: 0 }, serverName: 'Home' };
  assert.equal(getPath(s, 'transcoding.hwAccel'), 'none');
  assert.equal(getPath(s, 'missing.deep'), undefined);
  const next = setPath(s, 'transcoding.hwAccel', 'vaapi');
  assert.equal(next.transcoding.hwAccel, 'vaapi');
  assert.equal(next.transcoding.threads, 0);
  assert.equal(s.transcoding.hwAccel, 'none', 'original untouched');
  assert.notEqual(next.transcoding, s.transcoding);
  assert.deepEqual(setPath({}, 'a.b.c', 1), { a: { b: { c: 1 } } });
});

test('topLevelPatch sends only the changed top-level keys, whole', () => {
  const a = { serverName: 'Home', transcoding: { hwAccel: 'none', threads: 0 }, dvr: { recordingsPath: '/r' } };
  const b = setPath(a, 'transcoding.threads', 4);
  assert.deepEqual(topLevelPatch(a, b), { transcoding: { hwAccel: 'none', threads: 4 } });
  assert.deepEqual(topLevelPatch(a, a), {});
  assert.equal(isDirty(a, b), true);
  assert.equal(isDirty(a, { ...a }), false);
  assert.equal(isDirty(null, b), false);
});

test('parseNumberInput: clamps, rounds, nullable empties, keeps editing on junk', () => {
  assert.equal(parseNumberInput('12', { min: 1, max: 10 }), 10);
  assert.equal(parseNumberInput('0', { min: 1 }), 1);
  assert.equal(parseNumberInput('2.6'), 3);
  assert.equal(parseNumberInput('2,5', { integer: false }), 2.5);
  assert.equal(parseNumberInput('', { nullable: true }), null);
  assert.equal(parseNumberInput(''), undefined);
  assert.equal(parseNumberInput('abc'), undefined);
});

test('list fields: comma or new-line separated, trimmed, unique', () => {
  assert.deepEqual(parseListInput('en, fr ,, de\nen'), ['en', 'fr', 'de']);
  assert.equal(formatList(['a', 'b']), 'a, b');
  assert.equal(formatList(null), '');
});

test('toggleInSelection: null means all, and selecting everything returns to null', () => {
  const all = ['a', 'b', 'c'];
  assert.deepEqual(toggleInSelection(null, 'b', all), ['a', 'c']);
  assert.equal(toggleInSelection(['a', 'c'], 'b', all), null);
  assert.deepEqual(toggleInSelection([], 'a', all), ['a']);
});

test('moveItem swaps neighbours and ignores moves off the ends', () => {
  assert.deepEqual(moveItem([1, 2, 3], 0, 1), [2, 1, 3]);
  assert.deepEqual(moveItem([1, 2, 3], 0, -1), [1, 2, 3]);
  assert.deepEqual(moveItem([1, 2, 3], 2, 1), [1, 2, 3]);
});

test('formatting: uptime, bitrate, relative time units, task intervals', () => {
  assert.equal(formatUptime(3 * 86400 + 4 * 3600 + 12 * 60), '3d 4h 12m');
  assert.equal(formatUptime(4 * 3600), '4h 0m');
  assert.equal(formatUptime(125), '2m');
  assert.equal(formatBitrate(8000), '8.0 Mbps');
  assert.equal(formatBitrate(20000), '20 Mbps');
  assert.equal(formatBitrate(640), '640 kbps');
  assert.equal(formatBitrate(null), '—');
  assert.deepEqual(relativeParts(-3 * 3600000), { value: -3, unit: 'hour' });
  assert.deepEqual(relativeParts(2 * 86400000), { value: 2, unit: 'day' });
  assert.equal(relativeParts(30000), null);
  assert.deepEqual(taskInterval(null), { unit: 'manual' });
  assert.deepEqual(taskInterval(2880), { unit: 'days', count: 2 });
  assert.deepEqual(taskInterval(120), { unit: 'hours', count: 2 });
  assert.deepEqual(taskInterval(45), { unit: 'minutes', count: 45 });
});

test('inviteState: expired, used up, active', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(inviteState({ expiresAt: '2026-05-01T00:00:00Z', maxUses: null, uses: 0 }, now), 'expired');
  assert.equal(inviteState({ expiresAt: null, maxUses: 1, uses: 1 }, now), 'usedUp');
  assert.equal(inviteState({ expiresAt: '2026-07-01T00:00:00Z', maxUses: 3, uses: 1 }, now), 'active');
});

test('matchesQuery: every word somewhere in the fields, case-insensitive', () => {
  assert.equal(matchesQuery(['Living room TV', 'alice', 'androidtv'], 'alice tv'), true);
  assert.equal(matchesQuery(['Phone', 'bob'], 'alice'), false);
  assert.equal(matchesQuery(['x'], '  '), true);
});

test('parentPath: POSIX and Windows parents, top level is empty', async () => {
  const { parentPath } = await import('../src/admin/form.ts');
  assert.equal(parentPath('/media/movies'), '/media');
  assert.equal(parentPath('/media/movies/'), '/media');
  assert.equal(parentPath('/media'), '/');
  assert.equal(parentPath('/'), '');
  assert.equal(parentPath(''), '');
  assert.equal(parentPath('D:\\Media\\Films'), 'D:\\Media');
  assert.equal(parentPath('D:\\Media'), 'D:\\');
  assert.equal(parentPath('D:\\'), '');
});

test('compactObject drops unset values but keeps zero and filled lists', async () => {
  const { compactObject } = await import('../src/admin/form.ts');
  assert.deepEqual(compactObject({ a: undefined, b: null, c: false, d: NaN, e: [], f: 0, g: ['x'], h: true, i: '' }), { f: 0, g: ['x'], h: true, i: '' });
});

test('settingsPatch: a changed list of entries goes with its number, and what the server adds comes into the form without a change of its own', async () => {
  const { settingsToSave, withAdded } = await import('../src/admin/settingsPatch.ts');
  const was = { transcoding: { maxConcurrent: 4, targets: [{ id: 'a' }], targetsRev: 1 } };
  const now = { transcoding: { maxConcurrent: 4, targets: [{ id: 'a' }, { id: 'new', added: 2 }], targetsRev: 2 } };
  const untouched = withAdded(was, was, now);
  assert.equal(isDirty(untouched.loaded, untouched.draft), false);
  const edited = withAdded(was, setPath(was, 'transcoding.targets', []), now);
  assert.deepEqual(settingsToSave(edited.loaded, edited.draft), { transcoding: { targets: [{ id: 'new', added: 2 }], targetsRev: 2 } });
});
