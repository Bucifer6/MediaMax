/**
 * Hosted AI services and each user's permission to use them.
 *
 * Ask, the AI DJ, the DJ's voice and recaps can call providers the admin set up in Admin → AI. A provider on this
 * machine or the local network (Ollama, Piper, a self-hosted OpenAI-compatible server) keeps everything at home. A
 * hosted one (OpenAI, Anthropic, Gemini, ElevenLabs, any public URL) receives what the user typed or played: questions,
 * DJ requests, song and episode titles. The apps ask each person before that happens (App Store guideline 5.1.2(i)),
 * and the server enforces the answer: every language-model, voice and embedding call made while handling a request
 * leaves out hosted providers unless that request's user may use them (aiRequestContext, set up in app.ts).
 *
 * users.ai_consent: 1 allowed, 0 declined, NULL not asked yet. Not asked yet counts as declined for requests from the
 * apps (they ask first), and as allowed for the web app and API keys, which already worked that way before the apps
 * asked. Work that runs outside a request (library indexing, scheduled tasks) is the admin's and is not limited.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import net from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AiHostedRecipient, AiLlmProvider, AiSettings, AiTtsProvider, Platform } from '@mediamax/shared';
import { db } from '../../db.js';

/** Default endpoints of kinds whose URL may be left empty. */
const DEFAULT_URLS: Record<string, string> = {
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  elevenlabs: 'https://api.elevenlabs.io',
};

function isPrivateIp(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a === 0;
  }
  if (net.isIPv6(h)) {
    if (h === '::1' || h === '::') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^f[cd]/.test(h) || /^fe[89ab]/.test(h); // unique local, link-local
  }
  return false;
}

/**
 * An endpoint on this machine or the local network: a private, loopback or link-local address, localhost, a
 * single-label name (a Docker service such as "ollama") or a local-only domain (.local, .lan, .home.arpa, .internal).
 * Anything else, including a public name that happens to point at the LAN, counts as hosted: asking once too often
 * is better than sending data without asking.
 */
export function isLocalEndpoint(url: string | null | undefined): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `http://${url}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host) return false;
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) return isPrivateIp(host);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (!host.includes('.')) return true;
  return /\.(local|lan|home\.arpa|internal|localdomain)$/.test(host);
}

/** A provider that runs on this machine or the local network (Piper with a voice model file runs in-process). */
export function isLocalProvider(p: Pick<AiLlmProvider | AiTtsProvider, 'kind' | 'url'> & { voiceModel?: string | null }): boolean {
  if (p.kind === 'piper' && !p.url) return true;
  return isLocalEndpoint(p.url || DEFAULT_URLS[p.kind] || null);
}

/** Who receives data from a hosted provider, for the apps' permission prompt: "OpenAI (api.openai.com)". */
export function recipientOf(p: { name?: string; kind: string; url?: string | null }): AiHostedRecipient {
  let host = '';
  try {
    host = new URL(p.url || DEFAULT_URLS[p.kind] || '').hostname;
  } catch {
    /* no URL */
  }
  return { name: p.name || p.kind, host };
}

/**
 * Every hosted service that could receive someone's data: enabled hosted language models, voices, and the embedding
 * API when Ask embeds questions remotely. `tts` is the configured voice chain (tts.ts ttsProviders, unfiltered).
 */
export function hostedRecipients(ai: AiSettings, tts: AiTtsProvider[]): AiHostedRecipient[] {
  const out: AiHostedRecipient[] = [];
  const add = (r: AiHostedRecipient) => {
    if (!out.some((x) => x.name === r.name && x.host === r.host)) out.push(r);
  };
  for (const p of ai.llmProviders ?? []) {
    if (p.enabled && p.model && (p.url || DEFAULT_URLS[p.kind]) && !isLocalProvider(p)) add(recipientOf(p));
  }
  for (const p of tts) if (!isLocalProvider(p)) add(recipientOf(p));
  if (ai.ask?.embeddingSource === 'api' && ai.llm?.url && ai.llm.provider !== 'none' && !isLocalEndpoint(ai.llm.url)) {
    add(recipientOf({ name: ai.llm.provider === 'openai' ? 'OpenAI-compatible API' : ai.llm.provider, kind: ai.llm.provider, url: ai.llm.url }));
  }
  return out;
}

/* ------------------------------ per request ------------------------------ */

interface AiRequestStore {
  req: FastifyRequest;
}
const store = new AsyncLocalStorage<AiRequestStore>();

/** onRequest hook (callback style, so the whole request runs inside the context). Register before authHook. */
export function aiRequestContext(req: FastifyRequest, _reply: FastifyReply, done: () => void) {
  store.run({ req }, done);
}

/** Platforms whose apps ask before using hosted AI: they never get it before the person said yes. */
const APP_PLATFORMS: ReadonlySet<Platform> = new Set<Platform>(['ios', 'android', 'tvos', 'androidtv', 'roku']);

export type AiConsent = boolean | null;

export function getAiConsent(userId: string): AiConsent {
  const r = db.get<{ ai_consent: number | null }>('SELECT ai_consent FROM users WHERE id = ?', userId);
  return r?.ai_consent == null ? null : r.ai_consent === 1;
}

export function setAiConsent(userId: string, allow: boolean): void {
  db.run('UPDATE users SET ai_consent = ? WHERE id = ?', allow ? 1 : 0, userId);
}

/** Whether `consent` lets a request from `platform` use hosted providers (see the top of this file). */
export function consentAllows(consent: AiConsent, platform: Platform | undefined): boolean {
  if (consent !== null) return consent;
  return !platform || !APP_PLATFORMS.has(platform);
}

/**
 * Whether the AI call being made may go to hosted providers. Outside a request (tasks), or in a request nobody signed
 * in to, it may: those calls carry no one's data. Within a signed-in request, it follows that user's answer.
 */
export function hostedAllowed(): boolean {
  const auth = store.getStore()?.req.auth;
  if (!auth) return true;
  return consentAllows(getAiConsent(auth.user.id), auth.device?.platform);
}

/** Run `fn` as if inside a request from `platform` by `userId` (tests, and work queued on someone's behalf). */
export function withAiUser<T>(userId: string, platform: Platform, fn: () => T): T {
  const fake = { auth: { user: { id: userId }, device: { platform } } } as unknown as FastifyRequest;
  return store.run({ req: fake }, fn);
}

/** Leave out hosted providers when the current request may not use them. */
export function allowedProviders<P extends { kind: string; url: string | null | undefined }>(providers: P[]): P[] {
  return hostedAllowed() ? providers : providers.filter((p) => isLocalProvider(p as never));
}
