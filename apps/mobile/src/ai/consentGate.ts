/**
 * Asks once, before the first use of Ask, the AI DJ or recaps, whether the hosted AI services this server uses may
 * receive what the person asks for, their DJ requests and the titles they play or watch (App Store guideline
 * 5.1.2(i)). The server enforces the answer (server/src/services/ai/hosted.ts): until there is one, a request from
 * the app uses only AI that runs on the server or the local network, so nothing leaves home without a yes.
 *
 * Pure: the prompt itself is passed in (src/ai/consent.ts shows it with Alert), so the logic is tested under Node.
 */
import type { AiHostedRecipient } from '../api/types';
import type { MediaMaxClient } from '../api/client';
import { aiFeatures, setAiConsent } from '../api/ai';

export type AskAiConsent = (hosted: AiHostedRecipient[]) => Promise<boolean | null>;

/**
 * A `beforeAi` hook for one signed-in session (MediaMaxClient). Asks at most once at a time; once the person answered
 * (or the server uses no hosted service, or is too old to know), it never asks again in this session. A prompt that
 * was dismissed without an answer (null) is asked again next time. Never throws.
 */
export function aiConsentGate(ask: AskAiConsent): (api: MediaMaxClient) => Promise<void> {
  let settled = false;
  let pending: Promise<void> | null = null;
  return (api) => {
    if (settled) return Promise.resolve();
    pending ??= (async () => {
      try {
        const f = await aiFeatures(api);
        if (!Array.isArray(f.hosted) || !f.hosted.length || f.consent === true || f.consent === false) {
          settled = true;
          return;
        }
        const allow = await ask(f.hosted);
        if (allow === null) return;
        await setAiConsent(api, allow);
        settled = true;
      } catch {
        // Offline or an error: carry on; the server keeps hosted services out until it has an answer.
      }
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
}

/** "OpenAI (api.openai.com), ElevenLabs (api.elevenlabs.io)" */
export function recipientsText(hosted: AiHostedRecipient[]): string {
  return hosted.map((r) => (r.host && r.host !== r.name ? `${r.name} (${r.host})` : r.name)).join(', ');
}
