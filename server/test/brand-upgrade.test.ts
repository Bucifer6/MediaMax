/**
 * Upgrades of saved branding: an install set up before the Kinora (now Vibe) brand theme existed keeps its old default
 * (Midnight); saved Home rows from before Made for you get that row once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const settings = await import('../src/services/settings.ts');
const auth = await import('../src/services/auth.ts');
// State of an older server: an account and saved branding without a theme choice.
await auth.createUser({ username: 'admin', password: 'pass1234', isAdmin: true });
// Its Home rows were saved (customised) before the Made for you row existed.
const savedRows = [
  { id: 'hero', type: 'hero', enabled: true, limit: 8 },
  { id: 'continue', type: 'continue', enabled: true, title: 'Keep Watching', limit: 12 },
  { id: 'g-rock', type: 'genre', enabled: true, title: 'Rock', genre: 'Rock', limit: 20 },
];
settings.setKv('branding', { serverName: 'Home Cinema', homeRows: savedRows });
const branding = await import('../src/services/branding.ts');

test('existing installs keep Midnight; an explicit choice is never overridden', () => {
  const b = branding.getBranding();
  assert.equal(b.defaultThemeId, 'midnight');
  assert.equal(b.serverName, 'Home Cinema');
  assert.equal(branding.updateBranding({ defaultThemeId: 'mediamax' }).defaultThemeId, 'mediamax');
  assert.equal(branding.getBranding().defaultThemeId, 'mediamax');
});

test('saved Home rows get Made for you once, after Continue Watching; turning it off sticks', async () => {
  const ids = () => branding.getBranding().homeRows.map((r) => r.id);
  assert.deepEqual(ids(), ['hero', 'continue', 'madeforyou', 'g-rock']);
  const row = branding.getBranding().homeRows[2];
  assert.deepEqual({ ...row }, { id: 'madeforyou', type: 'madeforyou', enabled: true, title: '', limit: 20 });
  assert.equal(branding.getBranding().homeRows[1].title, 'Keep Watching', 'the admin\'s own rows are kept as they were');
  assert.equal(settings.getKv('branding.defaultsVersion', 0), 3);

  // The admin turns it off; a restart (a fresh copy of the module, same database) leaves it off and doesn't add another.
  branding.updateBranding({ homeRows: branding.getBranding().homeRows.map((r) => (r.type === 'madeforyou' ? { ...r, enabled: false } : r)) });
  const restarted = await import('../src/services/branding.ts?restart');
  assert.notEqual(restarted, branding);
  const rows = restarted.getBranding().homeRows;
  assert.equal(rows.filter((r) => r.type === 'madeforyou').length, 1);
  assert.equal(rows.find((r) => r.type === 'madeforyou')!.enabled, false);
});
