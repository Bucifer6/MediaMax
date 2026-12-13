// The prepared-statement cache is bounded: SQL text that changes with its arguments (a `?` per id) used to add a
// statement per distinct length for as long as the server ran.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');

test('the statement cache keeps at most 2,000 statements, dropping the least recently used', () => {
  const hot = 'SELECT 1 AS hot';
  db.get(hot);
  for (let n = 0; n < 2100; n++) {
    db.get(`SELECT ${n} AS n`);
    if (n % 500 === 0) db.get(hot); // used now and then: stays cached
  }
  assert.ok(db.preparedCount <= 2000, `${db.preparedCount} statements cached`);
  const prepare = mock.method(db.raw, 'prepare');
  try {
    db.get(hot);
    db.get('SELECT 2099 AS n'); // the most recent
    assert.equal(prepare.mock.callCount(), 0, 'recently used statements are still cached');
    db.get('SELECT 0 AS n'); // the oldest: dropped, prepared again
    assert.equal(prepare.mock.callCount(), 1);
    assert.equal(db.get<{ n: number }>('SELECT 0 AS n')!.n, 0);
    assert.equal(prepare.mock.callCount(), 1, 'and cached again');
  } finally {
    prepare.mock.restore();
  }
});
