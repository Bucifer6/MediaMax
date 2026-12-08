// Hosted AI services: the app asks before the first request that could reach them, once, and records the answer on
// the server, which enforces it (server/src/services/ai/hosted.ts). Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MediaMaxClient, isAiRequest } from '../src/api/client.ts';
import { aiConsentGate, recipientsText } from '../src/ai/consentGate.ts';

const device = { deviceId: 'd', deviceName: 'Test', platform: 'ios', appVersion: '1' };
const HOSTED = [{ name: 'OpenAI', host: 'api.openai.com' }, { name: 'ElevenLabs', host: 'api.elevenlabs.io' }];

function fakeServer(features) {
  const log = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api/v1', '');
    const body = init?.body ? JSON.parse(init.body) : undefined;
    log.push(`${init?.method ?? 'GET'} ${path}`);
    if (path === '/ai/features') return Response.json(features);
    if (path === '/ai/consent') {
      features = { ...features, consent: body.allow };
      return Response.json(features);
    }
    return Response.json({ items: [], understood: '' });
  };
  return log;
}

test('which requests can reach the AI services', () => {
  assert.ok(isAiRequest('POST', '/ask', { q: 'x' }));
  assert.ok(isAiRequest('GET', '/items/abc/recap'));
  assert.ok(isAiRequest('GET', '/items/abc/recap?force=1'));
  assert.ok(isAiRequest('POST', '/dj/session', {}));
  assert.ok(isAiRequest('POST', '/dj/session/s1/request', {}));
  assert.ok(isAiRequest('GET', '/dj/session/suggestions'));
  assert.ok(isAiRequest('POST', '/dj/break', {}));
  assert.ok(isAiRequest('POST', '/dj/host', {}));
  assert.ok(isAiRequest('POST', '/dj/mix', { prompt: 'something upbeat' }));
  assert.ok(!isAiRequest('POST', '/dj/mix', { seedIds: ['a'] }), 'a mix without a spoken request is planned locally');
  for (const p of ['/dj/transitions', '/dj/order', '/dj/rules', '/dj/status', '/dj/feedback', '/search', '/ai/features', '/ai/consent', '/items/abc']) {
    assert.ok(!isAiRequest('POST', p, {}), p);
  }
});

test('asks once before the first AI request, records the answer, then never again', async () => {
  const log = fakeServer({ ask: true, recaps: true, askUsesModel: false, recapsUseModel: false, hosted: HOSTED, consent: null });
  const asked = [];
  const client = new MediaMaxClient({ baseUrl: 'http://server.test', token: 't', device, beforeAi: aiConsentGate(async (h) => { asked.push(h); return true; }) });
  await client.post('/search', {});
  assert.equal(asked.length, 0, 'ordinary requests never ask');
  await Promise.all([client.post('/ask', { q: 'a' }), client.post('/ask', { q: 'b' })]);
  assert.equal(asked.length, 1, 'two AI requests at once still ask once');
  assert.deepEqual(asked[0], HOSTED);
  await client.withToken('t').post('/dj/session', {});
  assert.equal(asked.length, 1);
  assert.deepEqual(log.filter((l) => l.includes('/ai/')), ['GET /ai/features', 'PUT /ai/consent']);
  assert.ok(log.indexOf('PUT /ai/consent') < log.indexOf('POST /ask'), 'the answer is stored before the question is sent');
});

test('a "no" is stored too; a dismissed prompt asks again next time', async () => {
  const log = fakeServer({ ask: true, recaps: true, askUsesModel: false, recapsUseModel: false, hosted: HOSTED, consent: null });
  let answer = null;
  let asks = 0;
  const client = new MediaMaxClient({ baseUrl: 'http://server.test', token: 't', device, beforeAi: aiConsentGate(async () => { asks++; return answer; }) });
  await client.post('/ask', { q: 'a' });
  assert.equal(asks, 1);
  assert.ok(!log.includes('PUT /ai/consent'), 'dismissed: nothing stored');
  answer = false;
  await client.post('/ask', { q: 'b' });
  assert.equal(asks, 2);
  assert.ok(log.includes('PUT /ai/consent'));
  await client.post('/ask', { q: 'c' });
  assert.equal(asks, 2);
});

test('no prompt when everything is local, already answered, or the server is older', async () => {
  for (const features of [
    { ask: true, hosted: [], consent: null },
    { ask: true, hosted: HOSTED, consent: true },
    { ask: true, hosted: HOSTED, consent: false },
    { ask: true, recaps: true, askUsesModel: true, recapsUseModel: true },
  ]) {
    fakeServer(features);
    let asks = 0;
    const client = new MediaMaxClient({ baseUrl: 'http://server.test', token: 't', device, beforeAi: aiConsentGate(async () => { asks++; return true; }) });
    await client.post('/ask', { q: 'a' });
    assert.equal(asks, 0, JSON.stringify(features));
  }
});

test('the prompt names each service and where the data goes', () => {
  assert.equal(recipientsText(HOSTED), 'OpenAI (api.openai.com), ElevenLabs (api.elevenlabs.io)');
  assert.equal(recipientsText([{ name: 'gemini', host: '' }]), 'gemini');
});

test('Ask never sends while the person is typing', () => {
  const search = readFileSync(new URL('../app/(tabs)/search.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(search, /setTimeout\(\(\) => setAskQ/);
  assert.match(search, /onPress=\{submitAsk\}/);
});
