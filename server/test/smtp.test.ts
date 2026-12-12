import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import type { AddressInfo } from 'node:net';

const { sendMail } = await import('../src/services/notify/smtp.ts');

/* A mail server without STARTTLS (as seen when someone on the way removes it from the EHLO answer). */
const lines: string[] = [];
const server = net.createServer((sock) => {
  let buf = '';
  let inData = false;
  sock.write('220 mock\r\n');
  sock.on('data', (d) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      lines.push(line);
      if (inData) {
        if (line === '.') {
          inData = false;
          sock.write('250 queued\r\n');
        }
        continue;
      }
      if (/^EHLO/i.test(line)) sock.write('250-mock\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (/^AUTH/i.test(line)) sock.write('235 ok\r\n');
      else if (/^DATA/i.test(line)) {
        inData = true;
        sock.write('354 go\r\n');
      } else if (/^QUIT/i.test(line)) sock.end('221 bye\r\n');
      else sock.write('250 ok\r\n');
    }
  });
  sock.on('error', () => {});
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
after(() => server.close());
const cfg = { host: '127.0.0.1', port: (server.address() as AddressInfo).port, username: 'me@example.com', password: 'hunter2' };
const mail = { from: 'vibe@example.com', to: ['admin@example.com'], subject: 'Hi', text: 'Hello' };

/** Run `fn` with every new connection reporting an internet address as its peer. */
async function asInternet<T>(fn: () => Promise<T>): Promise<T> {
  const connect = net.connect;
  (net as { connect: unknown }).connect = (...args: unknown[]) => {
    const s = (connect as (...a: unknown[]) => net.Socket)(...args);
    Object.defineProperty(s, 'remoteAddress', { get: () => '203.0.113.25' });
    return s;
  };
  try {
    return await fn();
  } finally {
    (net as { connect: unknown }).connect = connect;
  }
}

test('SMTP: a relay on this computer or the home network may take the password without TLS', async () => {
  lines.length = 0;
  await sendMail(cfg, mail);
  assert.ok(lines.some((l) => l.startsWith('AUTH PLAIN ')));
  assert.ok(lines.includes('.'));
});

test('SMTP: no password in clear text to an internet server that offers no STARTTLS', async () => {
  lines.length = 0;
  await assert.rejects(asInternet(() => sendMail(cfg, mail)), /did not offer STARTTLS/);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(lines.some((l) => l.startsWith('EHLO')), 'the server was reached');
  assert.equal(lines.some((l) => /^AUTH/i.test(l)), false, 'no AUTH command sent');
  // Without a password nothing secret is sent, so a plain connection is still fine.
  lines.length = 0;
  await asInternet(() => sendMail({ ...cfg, username: null, password: null }, mail));
  assert.ok(lines.includes('.'));
});
