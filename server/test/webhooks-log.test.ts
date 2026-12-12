import { test } from 'node:test';
import assert from 'node:assert/strict';

const { updateSettings } = await import('../src/services/settings.ts');
const { initWebhooks } = await import('../src/services/webhooks.ts');
const { bus } = await import('../src/services/events.ts');
const { recentLogLines } = await import('../src/util/log.ts');

test('a webhook that fails is logged by name and site, without the secret in its path or query', async () => {
  // Nothing listens on port 1: every delivery fails.
  updateSettings({ webhooks: [
    { id: 'w1', url: 'http://127.0.0.1:1/api/webhook/secret-hook-id?token=abc123', events: ['user.login'], enabled: true, name: 'Lights' },
    { id: 'w2', url: 'http://127.0.0.1:1/hooks/other-secret', events: ['user.login'], enabled: true },
  ] } as any);
  initWebhooks();
  bus.emit('user.login', { user: { id: 'u1', displayName: 'U' }, device: { deviceName: 'Phone' } });
  const failures = () => recentLogLines(200).filter((l) => l.includes('webhooks:') && l.includes('failed for user.login'));
  for (let i = 0; i < 100 && failures().length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  const lines = failures();
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('"Lights" (http://127.0.0.1:1)')), lines.join('\n'));
  assert.ok(lines.some((l) => /Webhook http:\/\/127\.0\.0\.1:1 failed/.test(l)), lines.join('\n'));
  for (const l of lines) assert.doesNotMatch(l, /secret-hook-id|abc123|other-secret/);
});
