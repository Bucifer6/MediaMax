import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { caddyfile, DEFAULT_NETWORK, findCaddy } from '../src/services/network.js';

const settings = (p: Partial<typeof DEFAULT_NETWORK.builtinHttps> = {}) => ({
  ...DEFAULT_NETWORK, mode: 'builtin' as const,
  builtinHttps: { ...DEFAULT_NETWORK.builtinHttps, domain: 'media.example.com', email: 'admin@example.com', ...p },
});

test('network defaults: direct mode, built-in proxy off, private networks trusted', () => {
  assert.equal(DEFAULT_NETWORK.mode, 'direct');
  assert.deepEqual(DEFAULT_NETWORK.trustedProxies, ['loopback', 'linklocal', 'uniquelocal']);
});

test('caddyfile proxies to Vibe, streams unbuffered, redacts tokens in the access log', () => {
  const c = caddyfile(settings(), 8484, '/logs/caddy-access.log');
  assert.match(c, /^\tadmin off$/m);
  assert.match(c, /^media\.example\.com \{$/m);
  assert.match(c, /reverse_proxy 127\.0\.0\.1:8484 \{\n\t\tflush_interval -1/);
  assert.match(c, /email admin@example\.com/);
  assert.match(c, /Strict-Transport-Security/);
  assert.match(c, /replace token REDACTED/);
  assert.doesNotMatch(c, /acme-staging/);
  // Balanced braces.
  assert.equal((c.match(/\{/g) ?? []).length, (c.match(/\}/g) ?? []).length);
});

test('caddyfile honours staging, custom ports and HSTS off', () => {
  const c = caddyfile(settings({ staging: true, hsts: false, httpPort: 8080, httpsPort: 8443, email: null }), 9000, '/x.log');
  assert.match(c, /acme-staging-v02/);
  assert.match(c, /http_port 8080/);
  assert.match(c, /https_port 8443/);
  assert.match(c, /127\.0\.0\.1:9000/);
  assert.doesNotMatch(c, /Strict-Transport-Security/);
  assert.doesNotMatch(c, /^\temail/m);
});

// When a Caddy binary is present (CI image, dev machine with MEDIAMAX_CADDY), let Caddy itself check the config.
const caddy = findCaddy();
test('caddyfile passes `caddy validate`', { skip: !caddy && 'no caddy binary' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-caddy-'));
  try {
    const file = path.join(dir, 'Caddyfile');
    fs.writeFileSync(file, caddyfile(settings({ staging: true }), 8484, path.join(dir, 'access.log')));
    execFileSync(caddy!, ['validate', '--config', file, '--adapter', 'caddyfile'], {
      env: { ...process.env, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir }, stdio: 'pipe',
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Caddy itself hides the credentials in its access log', { skip: !caddy && 'no caddy binary', timeout: 30000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-caddy-log-'));
  const listen = async (s: net.Server) => { await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r())); return (s.address() as net.AddressInfo).port; };
  const upstream = http.createServer((_req, res) => res.end('ok'));
  const upstreamPort = await listen(upstream);
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  const accessLog = path.join(dir, 'access.log');
  // The generated site, on plain HTTP and a free port (no certificate).
  const file = path.join(dir, 'Caddyfile');
  fs.writeFileSync(file, caddyfile(settings({ httpPort: port, email: null, hsts: false }), upstreamPort, accessLog).replace(/^media\.example\.com \{$/m, `http://127.0.0.1:${port} {`));
  const child = spawn(caddy!, ['run', '--config', file, '--adapter', 'caddyfile'], { env: { ...process.env, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir }, stdio: 'ignore' });
  try {
    const query = ['token', 'api_key', 'apiKey', 'ApiKey', 'pollToken', 'key', 'secret', 'tag', 'p', 't', 's'];
    const headers = ['X-Api-Key', 'X-Emby-Token', 'X-Emby-Authorization', 'X-MediaBrowser-Token', 'X-Worker-Key', 'X-Worker-Ticket', 'Authorization'];
    const url = `http://127.0.0.1:${port}/x?${query.map((k) => `${k}=hidden-${k}`).join('&')}&sort=shown`;
    let ok = false;
    for (let i = 0; i < 100 && !ok; i++) {
      ok = await fetch(url, { headers: Object.fromEntries(headers.map((h) => [h, `hidden-${h}`])) }).then((r) => r.ok, () => false);
      if (!ok) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ok, 'Caddy answered');
    let text = '';
    for (let i = 0; i < 50 && !text; i++) {
      text = fs.existsSync(accessLog) ? fs.readFileSync(accessLog, 'utf8') : '';
      if (!text) await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(text, /sort=shown/);
    assert.deepEqual(text.match(/hidden-[\w-]+/g) ?? [], []);
  } finally {
    child.kill();
    await new Promise((r) => child.once('close', r));
    upstream.close();
    upstream.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
