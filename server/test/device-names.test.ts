// Device names are stored without words ("Chrome · Windows"), so every interface language can show them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const { DEVICE_NAME_MIGRATION } = await import('../src/db.ts');
const { deviceFromRequest } = await import('../src/http.ts');

test('names generated for browsers are language-neutral', () => {
  const req = { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } };
  assert.equal(deviceFromRequest(req as never).deviceName, 'Chrome · Windows');
});

test('the migration rewrites old browser names and leaves everything else alone', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE devices (device_name TEXT, platform TEXT); CREATE TABLE download_rules (device_name TEXT, platform TEXT);');
  const rows: [string, string][] = [
    ['Chrome on Windows', 'web'], ['Safari on iPhone', 'web'], ['Edge 131 on Fire TV', 'web'], ['Navegador on Linux', 'web'], ['Navigateur', 'web'],
    ['Firefox', 'web'], ['Party on Android', 'android'], ['Living room TV', 'web'], ['Chrome on Windows', 'android'],
  ];
  const ins = db.prepare('INSERT INTO devices VALUES (?, ?)');
  for (const [n, p] of rows) ins.run(n, p);
  db.prepare('INSERT INTO download_rules VALUES (?, ?)').run('Chrome on macOS', 'web');
  db.exec(DEVICE_NAME_MIGRATION);
  assert.deepEqual(db.prepare('SELECT device_name AS n FROM devices').all().map((r) => r.n), [
    'Chrome · Windows', 'Safari · iPhone', 'Edge 131 · Fire TV', 'Browser · Linux', 'Browser',
    'Firefox', 'Party on Android', 'Living room TV', 'Chrome on Windows',
  ]);
  assert.equal(db.prepare('SELECT device_name AS n FROM download_rules').get()!.n, 'Chrome · macOS');
});
