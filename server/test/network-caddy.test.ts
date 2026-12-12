import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/*
 * A stand-in for the caddy binary: `validate` passes, `run` stays up and notes its start. While the "stubborn" file
 * exists it ignores SIGTERM, like Caddy waiting for an open video stream, so stopping it takes the SIGKILL.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-fake-caddy-'));
const bin = path.join(dir, 'caddy');
const runs = path.join(dir, 'runs.log');
const stubborn = path.join(dir, 'stubborn');
fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('fs');
const cmd = process.argv[2];
if (cmd === 'version') { console.log('v2.8.4'); process.exit(0); }
if (cmd === 'validate') process.exit(0);
fs.appendFileSync(${JSON.stringify(runs)}, process.pid + '\\n');
process.on('SIGTERM', () => { if (!fs.existsSync(${JSON.stringify(stubborn)})) process.exit(0); });
setInterval(() => {}, 1000);
`);
fs.chmodSync(bin, 0o755);
process.env.MEDIAMAX_CADDY = bin;

const network = await import('../src/services/network.ts');
const started = () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').trim().split('\n').filter(Boolean) : []);
const waitFor = async (fn: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
after(() => {
  for (const pid of started()) {
    try {
      process.kill(Number(pid), 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a Caddy that had to be killed to stop is not taken for a crash of the one started after it', { timeout: 30000 }, async () => {
  fs.writeFileSync(stubborn, '');
  network.saveNetwork({ mode: 'builtin', builtinHttps: { domain: 'media.example.com' } as any });
  await waitFor(() => started().length === 1, 5000, 'first start');
  // A settings change restarts Caddy; the old one ignores SIGTERM and is killed after 5 s.
  network.saveNetwork({ builtinHttps: { hsts: false } as any });
  await waitFor(() => started().length === 2, 10000, 'second start');
  fs.rmSync(stubborn);
  // Old code: the killed process's late exit counted as a crash, logged "Caddy stopped (SIGKILL)" and restarted the
  // new Caddy 2 s later.
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(started().length, 2, 'no restart of the new Caddy');
  const st = await network.builtinStatus();
  assert.equal(st.running, true);
  assert.equal(st.error, null);
  await network.stopNetwork();
  assert.equal((await network.builtinStatus()).running, false);
});
