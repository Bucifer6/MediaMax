// Link codes have 4 characters (a TV shows them), so wrong guesses at /auth/link/preview and /auth/link/approve are
// counted per account and per client address: nobody can guess their way to a waiting TV and sign it in to their own
// account (security review of 1.0.28).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { createUser, issueToken, requestLinkCode, pollLinkCode, _resetLinks, LINK_GUESS_LIMITS } = await import('../src/services/auth.ts');

const app = await buildApp();
after(() => app.close());

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const tv = (deviceId: string) => requestLinkCode({ deviceId, deviceName: 'Living room TV', platform: 'androidtv' }, '192.168.1.40');
async function signedIn(username: string) {
  const u = await createUser({ username, displayName: username, password: 'password123' });
  return { id: u.id, token: issueToken(u.id, { deviceId: `${username}-phone`, deviceName: 'Phone', platform: 'ios' }).token };
}
const approve = (token: string, code: string, ip: string) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/link/approve', headers: bearer(token), payload: { code }, remoteAddress: ip });
const preview = (token: string, code: string, ip: string) =>
  app.inject({ method: 'GET', url: `/api/v1/auth/link/preview?code=${code}`, headers: bearer(token), remoteAddress: ip });
/** `n` codes that are not `code` (or each other). */
const wrongCodes = (code: string, n: number) =>
  [...'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'].flatMap((a) => [...'ABCDEFGH'].map((b) => `${a}${b}${a}${b}`)).filter((c) => c !== code).slice(0, n);

test('wrong codes from one account reach 429, and it cannot approve a waiting TV until the window ends', async (t) => {
  _resetLinks();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const guesser = await signedIn('lg-guesser');
  const friend = await signedIn('lg-friend');
  const waiting = tv('lg-tv-1');

  const guesses = wrongCodes(waiting.code, LINK_GUESS_LIMITS.perAccount + 1);
  for (const [i, code] of guesses.slice(0, -1).entries()) {
    // Previews count as well as approvals.
    const r = i % 2 ? await preview(guesser.token, code, '203.0.113.7') : await approve(guesser.token, code, '203.0.113.7');
    assert.equal(r.statusCode, 404, `wrong code ${i + 1}`);
  }
  const blocked = await approve(guesser.token, guesses.at(-1)!, '203.0.113.7');
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.json().error, 'rate_limited');
  assert.ok(blocked.json().retryAfter > 0 && blocked.json().retryAfter <= LINK_GUESS_LIMITS.windowMs / 1000);
  assert.ok(Number(blocked.headers['retry-after']) > 0);

  // The right code no longer helps that account, from any address: the TV is not linked to it.
  assert.equal((await approve(guesser.token, waiting.code, '203.0.113.7')).statusCode, 429);
  assert.equal((await approve(guesser.token, waiting.code, '198.51.100.99')).statusCode, 429);
  assert.equal((await preview(guesser.token, waiting.code, '198.51.100.99')).statusCode, 429, 'nor does it see the device name');
  assert.equal(pollLinkCode(waiting.pollToken).status, 'pending');

  // Another account still can.
  const p = await preview(friend.token, waiting.code, '198.51.100.20');
  assert.equal(p.statusCode, 200);
  assert.equal(p.json().deviceName, 'Living room TV');
  assert.equal((await approve(friend.token, waiting.code, '198.51.100.20')).statusCode, 200);
  const linked = pollLinkCode(waiting.pollToken);
  assert.ok(linked.status === 'linked' && linked.user?.id === friend.id);

  // Once the window has passed, the guesser can link a device again.
  t.mock.timers.tick(LINK_GUESS_LIMITS.windowMs + 1000);
  const next = tv('lg-tv-2');
  assert.equal((await approve(guesser.token, next.code, '203.0.113.7')).statusCode, 200);
  const mine = pollLinkCode(next.pollToken);
  assert.ok(mine.status === 'linked' && mine.user?.id === guesser.id);
  _resetLinks();
});

test('wrong codes from one address count across accounts; right codes never count', async () => {
  _resetLinks();
  const waiting = tv('lg-tv-3');
  const ip = '203.0.113.50';
  const accounts = Math.ceil(LINK_GUESS_LIMITS.perAddress / LINK_GUESS_LIMITS.perAccount);
  const guesses = wrongCodes(waiting.code, LINK_GUESS_LIMITS.perAccount);
  for (let a = 0; a < accounts; a++) {
    const { token } = await signedIn(`lg-shared-${a}`);
    for (const code of guesses) assert.equal((await approve(token, code, ip)).statusCode, 404);
  }
  // A fresh account at that address is turned away even with the right code; the same account elsewhere is not.
  const late = await signedIn('lg-shared-late');
  assert.equal((await approve(late.token, waiting.code, ip)).statusCode, 429);
  const elsewhere = '2001:db8:1:2::7';
  for (let i = 0; i < LINK_GUESS_LIMITS.perAccount + 2; i++) assert.equal((await preview(late.token, waiting.code, elsewhere)).statusCode, 200, `preview ${i + 1}`);
  assert.equal((await approve(late.token, waiting.code, elsewhere)).statusCode, 200);
  _resetLinks();
});

test('an IPv6 client is counted by its /64, as sign-in counts it', async () => {
  _resetLinks();
  const waiting = tv('lg-tv-4');
  const guesses = wrongCodes(waiting.code, LINK_GUESS_LIMITS.perAddress);
  for (const [i, code] of guesses.entries()) {
    // A new account and a new address in the same /64 for every guess.
    const { token } = await signedIn(`lg-v6-${i}`);
    assert.equal((await approve(token, code, `2001:db8:5:6::${(i + 1).toString(16)}`)).statusCode, 404);
  }
  const next = await signedIn('lg-v6-next');
  assert.equal((await approve(next.token, waiting.code, '2001:db8:5:6:ffff::1')).statusCode, 429);
  _resetLinks();
});
