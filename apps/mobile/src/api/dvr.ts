/** DVR calls the phone didn't have yet (web api/endpoints.ts dvr.updateRule). Kept apart from client.ts like decide.ts. */
import type { CreateRecordingRuleRequest, RecordingRule } from './types';
import type { MediaMaxClient } from './client';

export const dvr = (api: MediaMaxClient) => ({
  updateRule: (id: string, body: Partial<CreateRecordingRuleRequest>) => api.patch<RecordingRule>(`/dvr/rules/${encodeURIComponent(id)}`, body),
});
