import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { applyPendingRestore } from '../src/util/restore.ts';
import { createTarGz } from '../src/util/tar.ts';

test('restore validates before replacement and recovers an interrupted filesystem swap', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-restore-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = fs.mkdirSync(path.join(root, 'data'), { recursive: true })!;
  const live = path.join(root, 'external.db');
  const pending = path.join(data, 'restore-pending.tar.gz');
  const incoming = path.join(root, 'snapshot');
  const apply = () => applyPendingRestore(data, live, ['vibe.db', 'mediamax.db']);
  fs.writeFileSync(live, 'previous');
  fs.writeFileSync(incoming, 'invalid');
  fs.writeFileSync(pending, createTarGz([{ name: 'vibe.db', file: incoming }]));
  assert.throws(apply);
  assert.equal(fs.readFileSync(live, 'utf8'), 'previous');
  assert.ok(fs.readdirSync(data).some(name => name.startsWith('restore-failed-')));

  fs.unlinkSync(incoming);
  const db = new DatabaseSync(incoming);
  db.exec('CREATE TABLE users(id INTEGER)');
  db.close();
  fs.writeFileSync(pending, createTarGz([{ name: 'mediamax.db', file: incoming }]));
  const id = randomUUID();
  fs.writeFileSync(path.join(data, '.restore-journal.json'), JSON.stringify({
    id, database: live, existed: [true, false, false, false, false, false, false, false, false, false],
  }));
  fs.renameSync(live, live + '.restore-old-' + id);
  fs.writeFileSync(live, 'partial swap');
  const valid = fs.readFileSync(pending);
  fs.writeFileSync(pending, 'incomplete archive');
  assert.throws(apply);
  assert.equal(fs.readFileSync(live, 'utf8'), 'previous');
  fs.writeFileSync(pending, valid);
  apply();
  assert.deepEqual(fs.readFileSync(live), fs.readFileSync(incoming));
  assert.equal(fs.existsSync(live + '.restore-old-' + id), false);
  assert.equal(fs.existsSync(pending), false);
});
