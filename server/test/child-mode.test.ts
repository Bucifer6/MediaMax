// Standalone build helpers: `--vibe-child=<name>` picks a helper only from argv[1..2] and only a known name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { childMode, startChild } from '../src/childMode.ts';

test('child mode: only a known helper name in argv[1] or argv[2]', () => {
  assert.equal(childMode(['/opt/vibe', '--vibe-child=beat-this']), 'beat-this');
  assert.equal(childMode(['/opt/vibe', '/opt/vibe', '--vibe-child=beat-this']), 'beat-this', 'SEA repeats the executable');
  assert.equal(childMode(['/opt/vibe']), null);
  assert.equal(childMode(['/opt/vibe', '--vibe-child=../../etc']), null, 'unknown names start the server');
  assert.equal(childMode(['/opt/vibe', '--vibe-child=']), null);
  assert.equal(childMode(['/opt/vibe', 'serve', 'x', '--vibe-child=beat-this']), null, 'later arguments do not count');
});

test('outside the standalone build a helper is forked from its script, with IPC', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-child-'));
  const script = path.join(dir, 'echo.cjs');
  fs.writeFileSync(script, "process.on('message', (m) => { process.send({ echo: m }); process.disconnect(); });");
  const c = startChild('beat-this', script, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }, false);
  const reply = await new Promise((resolve, reject) => {
    c.on('message', resolve);
    c.on('error', reject);
    c.send({ hi: 1 });
  });
  assert.deepEqual(reply, { echo: { hi: 1 } });
  fs.rmSync(dir, { recursive: true, force: true });
});
