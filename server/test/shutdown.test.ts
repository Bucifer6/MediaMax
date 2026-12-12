/**
 * Stopping the server (Docker, systemd) while plugins are still loading must still be a clean shutdown, and a normal
 * shutdown gives plugins their deactivate().
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsx = ['--disable-warning=ExperimentalWarning', '--import', 'tsx'];

/** A data folder with one enabled plugin whose activate() and deactivate() are `activate` and `deactivate`. */
function dataWithPlugin(activate: string, deactivate: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-shutdown-'));
  const plugin = path.join(dir, 'plugins', 'example.lifecycle');
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ id: 'example.lifecycle', name: 'Lifecycle', version: '1', main: 'index.cjs' }));
  fs.writeFileSync(path.join(plugin, 'index.cjs'), `const fs = require('fs');\nconst dir = ${JSON.stringify(dir)};\nexports.activate = async () => { ${activate} };\nexports.deactivate = () => { ${deactivate} };\n`);
  const enable = "const { setKv } = await import('./src/services/settings.ts'); setKv('plugin:example.lifecycle', { enabled: true, source: 'local', repository: null, installedAt: '', settings: {} });";
  execFileSync(process.execPath, [...tsx, '--input-type=module', '-e', enable], { cwd: serverDir, env: { ...process.env, MEDIAMAX_DATA: dir }, stdio: 'ignore' });
  return dir;
}

/** Start the server, send SIGTERM once `ready` exists in the data folder, and report how it ended. */
async function stopWhen(dir: string, ready: string) {
  const p = spawn(process.execPath, [...tsx, 'src/index.ts'], {
    cwd: serverDir,
    env: { ...process.env, MEDIAMAX_DATA: dir, MEDIAMAX_PORT: '0', MEDIAMAX_HOST: '127.0.0.1', MEDIAMAX_NO_SCHEDULER: '1', MEDIAMAX_LOG_LEVEL: 'info' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  p.stdout!.on('data', (d) => (out += d));
  p.stderr!.on('data', (d) => (out += d));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => p.on('exit', (code, signal) => resolve({ code, signal })));
  const end = Date.now() + 30000;
  while (!fs.existsSync(path.join(dir, ready)) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(path.join(dir, ready)), `the plugin never reached "${ready}":\n${out}`);
  p.kill('SIGTERM');
  const t = setTimeout(() => p.kill('SIGKILL'), 20000);
  const how = await exited;
  clearTimeout(t);
  return { ...how, out };
}

test('SIGTERM while a plugin is still activating shuts the server down cleanly', { timeout: 60000 }, async () => {
  const dir = dataWithPlugin("fs.writeFileSync(dir + '/activating', ''); await new Promise((r) => setTimeout(r, 15000));", '');
  try {
    const r = await stopWhen(dir, 'activating');
    assert.equal(r.signal, null, 'not killed by the signal');
    assert.equal(r.code, 0);
    assert.match(r.out, /SIGTERM received, shutting down/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a normal shutdown calls the plugins\' deactivate()', { timeout: 60000 }, async () => {
  const dir = dataWithPlugin("fs.writeFileSync(dir + '/active', '');", "fs.writeFileSync(dir + '/deactivated', '');");
  try {
    const r = await stopWhen(dir, 'active');
    assert.equal(r.code, 0, r.out);
    assert.ok(fs.existsSync(path.join(dir, 'deactivated')), 'deactivate() ran');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
