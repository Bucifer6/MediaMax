import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { config } = await import('../src/config.ts');
const log = await import('../src/util/log.ts');

const file = path.join(config.logDir, 'vibe.log');
const settle = () => new Promise((r) => setTimeout(r, 50));

test('vibe.log moves aside at the size limit and keeps only a few old copies', async () => {
  log._setLogLimits({ maxBytes: 2000, keep: 2 });
  const l = log.logger('rotation-test');
  for (let i = 0; i < 200; i++) l.info(`line ${i} ${'x'.repeat(80)}`);
  await settle();
  const files = fs.readdirSync(config.logDir).filter((f) => f.startsWith('vibe.log')).sort();
  // The current file plus at most `keep` old ones; nothing beyond .2.
  assert.deepEqual(files, ['vibe.log', 'vibe.log.1', 'vibe.log.2']);
  for (const f of files) assert.ok(fs.statSync(path.join(config.logDir, f)).size <= 2000 + 200, `${f} is over the limit`);
  // The newest line is in the current file, the older ones in .1, and the first lines are gone.
  assert.match(fs.readFileSync(file, 'utf8'), /line 199 /);
  assert.ok(fs.readFileSync(`${file}.1`, 'utf8').length > 0);
  assert.doesNotMatch(files.map((f) => fs.readFileSync(path.join(config.logDir, f), 'utf8')).join(''), /line 0 /);
  // Lines keep reaching the in-memory log for the admin page.
  assert.match(log.recentLogLines(1)[0], /line 199 /);
});

test('old crash reports are pruned to the newest few', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-reports-'));
  try {
    const now = Date.now() / 1000;
    for (let i = 0; i < 8; i++) {
      const f = path.join(dir, `report.20261201.0000${i}.123.0.00${i}.json`);
      fs.writeFileSync(f, '{}');
      fs.utimesSync(f, now - (8 - i) * 60, now - (8 - i) * 60); // report 7 is the newest
    }
    fs.writeFileSync(path.join(dir, 'vibe.log'), 'keep me');
    assert.equal(log.pruneCrashReports(3, dir), 5);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['report.20261201.00005.123.0.005.json', 'report.20261201.00006.123.0.006.json', 'report.20261201.00007.123.0.007.json', 'vibe.log']);
    assert.equal(log.pruneCrashReports(3, path.join(dir, 'missing')), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
