// Hosted AI services only receive what someone types or plays with that person's permission (services/ai/hosted.ts):
// the apps ask first, and until they do (or after a "no") the server leaves hosted providers out of every
// language-model, voice and embedding call made for that person. Local providers keep working.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const calls: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown) => {
  const url = String(input instanceof Request ? input.url : input);
  calls.push(url);
  return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }], data: [{ embedding: [1, 0], index: 0 }] }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { setKv } = await import('../src/services/settings.ts');
setKv('server', {
  ai: {
    llm: { provider: 'openai', url: 'https://api.openai.com/v1', model: 'gpt', apiKey: 'sk-x', maxRequestsPerDay: 0 },
    llmProviders: [
      { id: 'cloud', name: 'OpenAI', kind: 'openai', url: 'https://api.openai.com/v1', model: 'gpt', enabled: true, apiKey: 'sk-x' },
      { id: 'home', name: 'Ollama', kind: 'ollama', url: 'http://192.168.1.20:11434', model: 'llama', enabled: false },
    ],
    ttsProviders: [{ id: 'voice', name: 'ElevenLabs', kind: 'elevenlabs', url: '', voice: 'v1', enabled: true, apiKey: 'el' }],
    ask: { embeddingSource: 'api', embeddingModel: 'text-embedding-3-small' },
    features: { dj: true, ask: true, recaps: true, autoSubtitles: false },
  },
});
const { buildApp } = await import('../src/app.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { llmChat, llmEmbed, llmProviders, resetLlmBudget } = await import('../src/services/ai/llm.ts');
const { resetChainState } = await import('../src/services/ai/chain.ts');
const { isLocalEndpoint, isLocalProvider, consentAllows, withAiUser, hostedRecipients } = await import('../src/services/ai/hosted.ts');
const { getSettings, updateSettings, publicSettings } = await import('../src/services/settings.ts');
const { ttsProviders } = await import('../src/services/ai/tts.ts');

const app = await buildApp();
after(() => app.close());
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

beforeEach(() => {
  calls.length = 0;
  resetChainState();
  resetLlmBudget();
});

test('local and hosted endpoints', () => {
  for (const u of ['http://localhost:11434', 'http://127.0.0.1:8880/v1', 'http://192.168.1.20:11434', 'http://10.0.0.5', 'http://172.20.1.1',
    'http://ollama:11434', 'http://nas.local:8000', 'http://box.lan', 'http://ai.home.arpa', 'http://[::1]:11434', 'http://[fd00::5]', 'http://100.64.0.9']) {
    assert.ok(isLocalEndpoint(u), u);
  }
  for (const u of ['https://api.openai.com/v1', 'https://openrouter.ai/api/v1', 'http://8.8.8.8', 'https://ai.example.com', '', null, 'http://172.32.0.1']) {
    assert.ok(!isLocalEndpoint(u), String(u));
  }
  assert.ok(!isLocalProvider({ kind: 'anthropic', url: '' }), 'Anthropic with no URL is api.anthropic.com');
  assert.ok(!isLocalProvider({ kind: 'elevenlabs', url: '' }));
  assert.ok(isLocalProvider({ kind: 'piper', url: '' }), 'Piper with a voice file runs on the server');
});

test('who may use hosted AI before and after answering', () => {
  assert.equal(consentAllows(null, 'ios'), false, 'the apps ask first');
  assert.equal(consentAllows(null, 'androidtv'), false);
  assert.equal(consentAllows(null, 'web'), true, 'the web app keeps working as before');
  assert.equal(consentAllows(null, undefined), true, 'API keys and tasks');
  assert.equal(consentAllows(true, 'ios'), true);
  assert.equal(consentAllows(false, 'web'), false, 'a "no" holds everywhere');
});

test('the hosted services the apps name in their prompt', () => {
  const r = hostedRecipients(getSettings().ai!, ttsProviders());
  assert.deepEqual(r, [
    { name: 'OpenAI', host: 'api.openai.com' },
    { name: 'ElevenLabs', host: 'api.elevenlabs.io' },
    { name: 'OpenAI-compatible API', host: 'api.openai.com' },
  ]);
});

test('calls made for an app user who has not answered never reach a hosted service', async () => {
  const u = await createUser({ username: 'ai-consent-1', displayName: 'A', password: 'password123' });
  // Inside a request from the iPhone app: no hosted chat, voice or embedding.
  const reply = await withAiUser(u.id, 'ios', () => llmChat('s', 'my private question', { feature: 'ask' }));
  assert.equal(reply, null);
  assert.equal(await withAiUser(u.id, 'ios', () => llmEmbed(['my private question'], 'text-embedding-3-small')), null);
  assert.equal(withAiUser(u.id, 'ios', () => llmProviders()).length, 0);
  assert.deepEqual(calls, [], 'nothing was sent');
  // The web app (not asked) and the person after saying yes do reach it.
  assert.equal(await withAiUser(u.id, 'web', () => llmChat('s', 'q', { feature: 'ask' })), 'OK');
  assert.equal(calls.length, 1);
});

test('a local provider still answers when hosted ones are off limits', async () => {
  const u = await createUser({ username: 'ai-consent-2', displayName: 'B', password: 'password123' });
  const pub = publicSettings().ai!;
  updateSettings({ ai: { ...pub, llmProviders: pub.llmProviders!.map((p) => ({ ...p, enabled: true })) } });
  try {
    assert.deepEqual(withAiUser(u.id, 'android', () => llmProviders().map((p) => p.id)), ['home']);
    await withAiUser(u.id, 'android', () => llmChat('s', 'q', { feature: 'ask' }));
    assert.equal(calls.length, 1);
    assert.ok(calls[0].startsWith('http://192.168.1.20:11434'), calls[0]);
  } finally {
    updateSettings({ ai: { ...publicSettings().ai!, llmProviders: publicSettings().ai!.llmProviders!.map((p) => ({ ...p, enabled: p.id === 'cloud' })) } });
  }
});

test('over HTTP: the app asks, the answer is stored and applies to every request of that person', async () => {
  const u = await createUser({ username: 'ai-consent-3', displayName: 'C', password: 'password123' });
  const phone = issueToken(u.id, { deviceId: 'ai-phone', deviceName: 'iPhone', platform: 'ios' }).token;
  const browser = issueToken(u.id, { deviceId: 'ai-web', deviceName: 'Browser', platform: 'web' }).token;

  const first = await app.inject({ method: 'GET', url: '/api/v1/ai/features', headers: bearer(phone) });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().consent, null);
  assert.equal(first.json().askUsesModel, false, 'not asked yet: the app gets no hosted model');
  assert.equal(first.json().hosted.length, 3);
  const web = await app.inject({ method: 'GET', url: '/api/v1/ai/features', headers: bearer(browser) });
  assert.equal(web.json().askUsesModel, true);

  const bad = await app.inject({ method: 'PUT', url: '/api/v1/ai/consent', headers: bearer(phone), payload: { allow: 'yes' } });
  assert.equal(bad.statusCode, 400);
  const yes = await app.inject({ method: 'PUT', url: '/api/v1/ai/consent', headers: bearer(phone), payload: { allow: true } });
  assert.equal(yes.statusCode, 200);
  assert.equal(yes.json().consent, true);
  assert.equal(yes.json().askUsesModel, true, 'the same request already sees the answer');

  const no = await app.inject({ method: 'PUT', url: '/api/v1/ai/consent', headers: bearer(phone), payload: { allow: false } });
  assert.equal(no.json().consent, false);
  const webAfter = await app.inject({ method: 'GET', url: '/api/v1/ai/features', headers: bearer(browser) });
  assert.equal(webAfter.json().askUsesModel, false, 'a "no" from the phone applies in the browser too');
  assert.equal(calls.length, 0);
});
