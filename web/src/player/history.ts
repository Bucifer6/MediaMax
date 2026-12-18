// The server's /dj/mix accepts up to 2000 history ids, oldest first (last = previous track).
export const MIX_HISTORY_MAX = 2000;

export function mixHistory(ids: string[]): string[] {
  return ids.length > MIX_HISTORY_MAX ? ids.slice(-MIX_HISTORY_MAX) : ids;
}
