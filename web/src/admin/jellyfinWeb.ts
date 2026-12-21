import type { JellyfinWebState } from '@mediamax/shared';

/** Percent done for the progress bar (rounded, never 100 before the install is ready); null when there is nothing to measure (no total yet, or idle). */
export function webPercent(w: JellyfinWebState): number | null {
  if (w.state === 'ready') return 100;
  if (w.state === 'downloading' && w.total > 0) return Math.min(99, Math.round((w.received * 100) / w.total));
  return null;
}

/** Megabytes (1 MB = 1,048,576 bytes) with one decimal. */
export function mb(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1);
}

/** Which status line the admin page shows. */
export function webLine(w: JellyfinWebState): 'idle' | 'update' | 'downloading' | 'checking' | 'ready' | 'error' {
  if (w.state === 'downloading') return w.source === 'upload' || w.source === 'file' ? 'checking' : 'downloading';
  if ((w.state === 'idle' || w.state === 'error') && w.installedVersion && w.installedVersion !== w.version) return 'update';
  return w.state;
}
