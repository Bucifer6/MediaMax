/**
 * An id list passed as JSON must drive its join: `json_each(?) j CROSS JOIN items i ON i.id = j.value`. With a plain
 * JOIN, SQLite may scan every item and walk the whole list for each one when the WHERE offers an index on items
 * (Your DJ's "New music": 1,500 ids × 30,000 tracks, seconds per top-up with the server frozen).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '..', 'src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

test('JSON id lists are joined with CROSS JOIN, so the list drives the join', () => {
  const bad: string[] = [];
  for (const f of files(SRC)) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/json_each\(\?\)\s+\w+\s+(INNER\s+)?JOIN\b/i.test(line)) bad.push(`${path.relative(SRC, f)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});
