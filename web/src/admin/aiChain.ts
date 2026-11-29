/**
 * Admin → AI: provider presets (grouped Local / Free tier / Paid) and pure helpers for the chain editor and the DJ
 * restrictions editor (no DOM, unit-tested in web/test/admin-ai-chain.test.ts).
 */
import type { AiLlmKind, AiLlmProvider, AiProviderHealth, AiTtsProvider, DjRules } from '@mediamax/shared';
import { t as tr } from '../i18n';

/** Where a provider runs / what it costs (presets are grouped by it). */
export type ProviderGroup = 'local' | 'free' | 'paid';
export const GROUP_LABEL: Record<ProviderGroup, string> = { get local() { return tr('admin.aiChain.local'); }, get free() { return tr('admin.aiChain.freeTier'); }, get paid() { return tr('admin.aiChain.paid'); } };

export type LlmPreset = { id: string; label: string; group: ProviderGroup; kind: AiLlmKind; url: string; model: string; key: boolean; note: string };
// Model names change over time; these are sensible starting points, editable after adding.
export const LLM_PRESETS: LlmPreset[] = [
  { id: 'ollama', get label() { return tr('admin.aiChain.ollama'); }, group: 'local', kind: 'ollama', url: 'http://localhost:11434', model: 'llama3.2:3b', key: false, get note() { return tr('admin.aiChain.freeAndPrivateInstall'); } },
  { id: 'lmstudio', get label() { return tr('admin.aiChain.lmStudio'); }, group: 'local', kind: 'openai', url: 'http://localhost:1234/v1', model: 'local-model', key: false, get note() { return tr('admin.aiChain.startTheLocalServer'); } },
  { id: 'llamacpp', get label() { return tr('admin.aiChain.llamaCppServer'); }, group: 'local', kind: 'openai', url: 'http://localhost:8080/v1', model: 'local', key: false, get note() { return tr('admin.aiChain.llamaServerLlamaCpp'); } },
  { id: 'localai', get label() { return tr('admin.aiChain.localai'); }, group: 'local', kind: 'openai', url: 'http://localhost:8080/v1', model: 'llama-3.2-3b-instruct', key: false, get note() { return tr('admin.aiChain.selfHostedOpenaiCompatible'); } },
  { id: 'groq', get label() { return tr('admin.aiChain.groq'); }, group: 'free', kind: 'openai', url: 'https://api.groq.com/openai/v1', model: 'llama-3.1-8b-instant', key: true, get note() { return tr('admin.aiChain.veryFastFreeTier'); } },
  { id: 'gemini', get label() { return tr('admin.aiChain.googleGeminiFreeTier'); }, group: 'free', kind: 'gemini', url: 'https://generativelanguage.googleapis.com', model: 'gemini-2.0-flash', key: true, get note() { return tr('admin.aiChain.freeTierViaGoogle'); } },
  { id: 'openrouter', get label() { return tr('admin.aiChain.openrouterFreeModels'); }, group: 'free', kind: 'openai', url: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free', key: true, get note() { return tr('admin.aiChain.modelsEndingInFree'); } },
  { id: 'mistral', get label() { return tr('admin.aiChain.mistral'); }, group: 'free', kind: 'openai', url: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', key: true, get note() { return tr('admin.aiChain.freeExperimentPlanAt'); } },
  { id: 'cerebras', get label() { return tr('admin.aiChain.cerebras'); }, group: 'free', kind: 'openai', url: 'https://api.cerebras.ai/v1', model: 'llama3.1-8b', key: true, get note() { return tr('admin.aiChain.freeTierWithDaily'); } },
  { id: 'openai', get label() { return tr('admin.aiChain.openai'); }, group: 'paid', kind: 'openai', url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: true, get note() { return tr('admin.aiChain.smallModelsCostFractions'); } },
  { id: 'anthropic', get label() { return tr('admin.aiChain.anthropic'); }, group: 'paid', kind: 'anthropic', url: 'https://api.anthropic.com', model: 'claude-haiku-5-5', key: true, get note() { return tr('admin.aiChain.messagesApiWithYour'); } },
  { id: 'gemini-paid', get label() { return tr('admin.aiChain.googleGeminiPaid'); }, group: 'paid', kind: 'gemini', url: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash', key: true, get note() { return tr('admin.aiChain.aBillingEnabledGemini'); } },
  { id: 'deepseek', get label() { return tr('admin.aiChain.deepseek'); }, group: 'paid', kind: 'openai', url: 'https://api.deepseek.com', model: 'deepseek-chat', key: true, get note() { return tr('admin.aiChain.payAsYouGo'); } },
];

export type TtsPreset = { id: string; label: string; group: ProviderGroup; patch: Omit<AiTtsProvider, 'id' | 'name' | 'enabled'>; key: boolean; note: string };
export const TTS_PRESETS: TtsPreset[] = [
  { id: 'piper', get label() { return tr('admin.aiChain.piperProgramOnThis'); }, group: 'local', patch: { kind: 'piper', url: '', voiceModel: '/config/voices/en_GB-alan-medium.onnx' }, key: false, get note() { return tr('admin.aiChain.openSourceNeuralVoices'); } },
  { id: 'piper-http', get label() { return tr('admin.aiChain.piperHttpServer'); }, group: 'local', patch: { kind: 'piper', url: 'http://localhost:5000' }, key: false, get note() { return tr('admin.aiChain.pipersOwnWebServer'); } },
  { id: 'kokoro', get label() { return tr('admin.aiChain.kokoroFastapi'); }, group: 'local', patch: { kind: 'kokoro', url: 'http://localhost:8880/v1', model: 'kokoro', voice: 'af_heart' }, key: false, get note() { return tr('admin.aiChain.naturalOpenSourceVoices'); } },
  { id: 'openai-local', get label() { return tr('admin.aiChain.openaiCompatibleSelfHosted'); }, group: 'local', patch: { kind: 'openai', url: 'http://localhost:8000/v1', model: 'tts-1', voice: 'alloy' }, key: false, get note() { return tr('admin.aiChain.openedaiSpeechLocalaiOr'); } },
  { id: 'elevenlabs', get label() { return tr('admin.aiChain.elevenlabs'); }, group: 'paid', patch: { kind: 'elevenlabs', url: 'https://api.elevenlabs.io', model: 'eleven_flash_v2_5', voice: '' }, key: true, get note() { return tr('admin.aiChain.veryNaturalVoicesSmall'); } },
  { id: 'openai-tts', get label() { return tr('admin.aiChain.openaiSpeech'); }, group: 'paid', patch: { kind: 'openai', url: 'https://api.openai.com/v1', model: 'tts-1', voice: 'alloy' }, key: true, get note() { return tr('admin.aiChain.payPerCharacterHost'); } },
];

const newId = (base: string) => `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function llmFromPreset(p: LlmPreset): AiLlmProvider {
  return { id: newId(p.id), name: p.label, kind: p.kind, url: p.url, model: p.model, enabled: true, paid: p.group === 'paid', dailyCap: p.group === 'paid' ? 200 : null };
}
export function ttsFromPreset(p: TtsPreset): AiTtsProvider {
  return { id: newId(p.id), name: p.label, enabled: true, paid: p.group === 'paid', dailyCap: p.group === 'paid' ? 300 : null, ...p.patch };
}

/** Move item `from` to position `to` (drag or up/down). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

/** Health dot: green = working, amber = cooling down, red = last call failed, grey = off / not used yet. */
export function healthTone(p: { enabled: boolean }, h: AiProviderHealth | undefined): 'ok' | 'cooling' | 'error' | 'idle' {
  if (!p.enabled) return 'idle';
  if (!h) return 'idle';
  if (h.cooldownUntil && Date.parse(h.cooldownUntil) > Date.now()) return 'cooling';
  if (!h.ok && h.lastError) return 'error';
  return h.lastUsedAt ? 'ok' : 'idle';
}


/** Drop empty fields so "{}" means no restrictions. */
export function compactRules(r: DjRules): DjRules {
  const out: DjRules = {};
  for (const [k, v] of Object.entries(r) as [keyof DjRules, unknown][]) {
    if (v === undefined || v === null || v === false || (typeof v === 'number' && !Number.isFinite(v)) || (Array.isArray(v) && !v.length)) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  return out;
}
