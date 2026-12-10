/** Damaged-track reasons (server services/damaged.ts): labels for the report sheet and the admin list. */
import type { DamagedReason } from '@/api/types';
import { t as tr } from '@/i18n';

/** What a listener can pick when reporting (unreadable is only found by the server). */
export const REPORT_REASONS: DamagedReason[] = ['stutters', 'skips', 'wont-play', 'noise', 'cut-off', 'other'];

export function damagedReasonLabel(r: DamagedReason): string {
  switch (r) {
    case 'stutters': return tr('app.damaged.reason.stutters');
    case 'skips': return tr('app.damaged.reason.skips');
    case 'wont-play': return tr('app.damaged.reason.wontPlay');
    case 'noise': return tr('app.damaged.reason.noise');
    case 'cut-off': return tr('app.damaged.reason.cutOff');
    case 'unreadable': return tr('app.damaged.reason.unreadable');
    default: return tr('app.damaged.reason.other');
  }
}
