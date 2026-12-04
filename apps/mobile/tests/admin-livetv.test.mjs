import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  confidencePct,
  formatOffset,
  guideOffsets,
  hasLogin,
  isTuner,
  moveCategory,
  parseChannelNumber,
  sortByPriority,
  sortCategories,
  sourceDraft,
  sourcePayload,
  upsertById,
} from '../src/admin/liveTv.ts';

test('tuner and login types', () => {
  assert.equal(isTuner('satip'), true);
  assert.equal(isTuner('xtream'), false);
  assert.equal(hasLogin('enigma2'), true);
  assert.equal(hasLogin('m3u'), false);
});

test('upsertById replaces or appends', () => {
  assert.deepEqual(upsertById(undefined, { id: 'a', v: 1 }), [{ id: 'a', v: 1 }]);
  assert.deepEqual(upsertById([{ id: 'a', v: 1 }, { id: 'b', v: 2 }], { id: 'a', v: 3 }), [{ id: 'a', v: 3 }, { id: 'b', v: 2 }]);
});

test('categories sort by sortOrder then name, and move renumbers', () => {
  const list = sortCategories([
    { id: 'c', name: 'C', sortOrder: 1 },
    { id: 'b', name: 'B', sortOrder: 0 },
    { id: 'a', name: 'A', sortOrder: 0 },
  ]);
  assert.deepEqual(list.map((c) => c.id), ['a', 'b', 'c']);
  const r = moveCategory(list, 2, -1);
  assert.deepEqual(r.list.map((c) => [c.id, c.sortOrder]), [['a', 0], ['c', 1], ['b', 2]]);
  assert.deepEqual(r.changed.map((c) => c.id), ['c', 'b']);
  assert.equal(moveCategory(list, 0, -1), null);
  assert.equal(moveCategory(list, 2, 1), null);
});

test('source payload: blanks to null, password kept when editing, tuner options only for tuners', () => {
  const d = { ...sourceDraft(), url: ' http://x ', username: ' ', epgUrl: '' };
  const p = sourcePayload(d, { maxStreams: 2 }, false, 'Xtream');
  assert.equal(p.name, 'Xtream');
  assert.equal(p.url, 'http://x');
  assert.equal(p.username, null);
  assert.equal(p.epgUrl, null);
  assert.equal(p.password, null);
  assert.equal('options' in p, false);
  const edit = sourcePayload({ ...d, type: 'tvheadend' }, { profile: 'pass' }, true, 'T');
  assert.equal('password' in edit, false);
  assert.deepEqual(edit.options, { profile: 'pass' });
  assert.equal(sourcePayload({ ...d, password: 'pw' }, {}, true, 'X').password, 'pw');
});

test('source draft from an existing source never carries the password', () => {
  const d = sourceDraft({ name: 'N', type: 'm3u', url: 'u', username: null, password: '••••', epgUrl: null, enabled: false, proxyStreams: false, importVod: false, importSeries: false, userAgent: null, refreshIntervalHours: 6 });
  assert.equal(d.password, '');
  assert.equal(d.type, 'm3u');
  assert.equal(d.enabled, false);
  assert.equal(d.refreshIntervalHours, 6);
});

test('guide offsets and formatting', () => {
  const o = guideOffsets();
  assert.equal(o.length, 49);
  assert.equal(o[0], -12);
  assert.equal(o[24], 0);
  assert.equal(o[48], 12);
  assert.equal(formatOffset(0), null);
  assert.equal(formatOffset(undefined), null);
  assert.equal(formatOffset(1.5), '+1.5 h');
  assert.equal(formatOffset(-2), '-2 h');
});

test('channel number input', () => {
  assert.equal(parseChannelNumber(''), null);
  assert.equal(parseChannelNumber(' 12 '), 12);
  assert.equal(parseChannelNumber('1.5'), undefined);
  assert.equal(parseChannelNumber('-3'), undefined);
});

test('priority order and confidence', () => {
  assert.deepEqual(sortByPriority([{ priority: 1 }, { priority: 50 }, { priority: 10 }]).map((x) => x.priority), [50, 10, 1]);
  assert.equal(confidencePct(0.834), 83);
  assert.equal(confidencePct(null), null);
});
