// Further pages of a newest-first list (src/utils/paging.ts), e.g. the admin activity log (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendNew } from '../src/utils/paging.ts';

const rows = (...ids) => ids.map((id) => ({ id: String(id) }));

test('a page that overlaps the list adds only the rows it does not have yet', () => {
  // 5, 4 and 3 shown; two entries logged since push them down, so the next page repeats 4 and 3.
  assert.deepEqual(appendNew(rows(5, 4, 3), rows(4, 3, 2, 1)), rows(5, 4, 3, 2, 1));
  assert.deepEqual(appendNew(rows(5, 4), rows(5, 4)), rows(5, 4), 'nothing new');
  assert.deepEqual(appendNew([], rows(2, 1)), rows(2, 1));
});
