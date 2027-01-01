import type { AppNotification } from '@/api/types';

/** Where a notification leads in the app (null: nowhere to go). Admin isn't on a TV. */
export function notificationTarget(n: Pick<AppNotification, 'kind' | 'itemId' | 'link'>, isTV: boolean): string | null {
  // "/admin" is Overview on the web. There a computer that asks to help is answered, and here on a page of its own.
  if (n.link && /^\/admin([/?#]|$)/.test(n.link)) return isTV ? null : '/admin/overview';
  if (n.link?.startsWith('/requests')) {
    // "/requests?id=…" (the web's modal) is its own page in the app.
    const id = /[?&]id=([^&#]+)/.exec(n.link)?.[1];
    return id ? `/requests/${id}` : '/requests';
  }
  if (n.link?.startsWith('/issues')) return n.link;
  if (n.itemId) return `/item/${n.itemId}`;
  if (n.kind === 'new-episode') return '/calendar';
  return null;
}
