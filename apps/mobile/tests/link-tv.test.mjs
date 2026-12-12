// Phone "Link a TV" (run: npm test in apps/mobile): the code is looked up first, so the person sees which device it
// signs in and where it asked from before approving (app/link-tv.tsx), as the web's Link a device page does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MediaMaxClient } from '../src/api/client.ts';

const device = { deviceId: 'd', deviceName: 'Phone', platform: 'ios', appVersion: '1' };

test('the preview is a read that approves nothing', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, auth: init?.headers?.Authorization });
    return Response.json({ deviceName: 'Living room TV', platform: 'androidtv', homeNetwork: false, sameNetwork: false, requestedAt: '2026-12-12T12:00:00Z' });
  };
  const api = new MediaMaxClient({ baseUrl: 'https://vibe.example.com', token: 'tok', device });
  const p = await api.linkPreview('K7PQ');
  assert.equal(p.deviceName, 'Living room TV');
  assert.equal(p.homeNetwork || p.sameNetwork, false, 'outside the home network: the screen warns');
  assert.deepEqual(calls, [{ url: 'https://vibe.example.com/api/v1/auth/link/preview?code=K7PQ', method: 'GET', auth: 'Bearer tok' }]);
});
