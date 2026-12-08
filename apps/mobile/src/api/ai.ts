import type { AiFeatures, AskFilter, AskResponse, RecapResponse } from './types';
import type { MediaMaxClient as ApiClient } from './client';

/** Ask (natural-language search) and "Previously on…" recaps. The server applies library access and ratings. */
export const aiFeatures = (api: ApiClient) => api.get<AiFeatures>('/ai/features');

/** The person's answer to "may hosted AI services receive what you ask for and play?" (applies on all their devices). */
export const setAiConsent = (api: ApiClient, allow: boolean) => api.request<AiFeatures>('PUT', '/ai/consent', { body: { allow } });

export const askLibrary = (api: ApiClient, q: string, opts: { filter?: AskFilter; remove?: string[]; limit?: number } = {}, signal?: AbortSignal) =>
  api.post<AskResponse>('/ask', { q, limit: 60, ...opts }, { signal });

export const getRecap = (api: ApiClient, itemId: string, force = false) =>
  api.get<RecapResponse>(`/items/${encodeURIComponent(itemId)}/recap`, force ? { force: 1 } : undefined);
