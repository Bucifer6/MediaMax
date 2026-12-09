import { deezerPlaylistId, resolveDeezerShortLink } from './deezer.js';

const isYouTubeHost = (h: string) => h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be';

/** A pasted Deezer / YouTube / YouTube Music playlist link → source + playlist id; null for anything else. */
export async function parsePlaylistLink(raw: string): Promise<{ source: 'deezer' | 'youtube'; id: string } | null> {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (host === 'link.deezer.com') {
    const target = await resolveDeezerShortLink(u);
    const id = target && deezerPlaylistId(target);
    return id ? { source: 'deezer', id } : null;
  }
  const dz = deezerPlaylistId(u);
  if (dz) return { source: 'deezer', id: dz };
  if (isYouTubeHost(host)) {
    const list = u.searchParams.get('list');
    if (!list || !/^[\w-]{2,128}$/.test(list)) return null;
    if (host === 'youtu.be' || u.pathname === '/playlist' || u.pathname === '/watch') return { source: 'youtube', id: list };
  }
  return null;
}
