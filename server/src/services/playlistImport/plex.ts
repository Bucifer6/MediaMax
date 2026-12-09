import type { SourcePlaylistData, SourcePlaylistInfo, SourceTrack } from '@mediamax/shared';
import { notFound } from '../../util/errors.js';
import { type Conn, storedConfig, UpstreamError } from '../import/common.js';
import { type PlexContainer, type PlexMd, pms, pmsAll, plexSelfConn, plexServers } from '../import/plex.js';
import { plexPins } from '../import/self.js';
import { MAX_PLAYLIST_TRACKS } from './deezer.js';
import { clipTrack } from './normalise.js';
import type { SourceCtx } from './signin.js';

/**
 * Plex, with the user's own plex.tv PIN sign-in (shared with "Import my watch history"): the audio playlists on every
 * server their account can use. Playlist ids are `<server id>:<ratingKey>`. Tracks carry the file path and, when
 * Plex has one, the MusicBrainz id, so they match the library exactly. Plex has no liked list.
 */

const ended = () => new UpstreamError('Plex sign-in has expired: sign in again', 'signin_expired', 401);

async function servers(ctx: SourceCtx) {
  if (!ctx.token) throw ended(); // the session ended (30 minutes are up)
  ctx.servers ??= await plexServers(plexPins.clientId(), ctx.token);
  return ctx.servers;
}

async function conn(ctx: SourceCtx, serverId: string): Promise<Conn> {
  if (!ctx.token) throw ended();
  ctx.conns ??= new Map();
  const have = ctx.conns.get(serverId);
  if (have) return have;
  const res = (await servers(ctx)).find((s) => s.id === serverId);
  if (!res) throw notFound('That Plex server is not available to your account');
  const c = await plexSelfConn(res, storedConfig('plex').url || null);
  ctx.conns.set(serverId, c);
  return c;
}

export async function listPlex(ctx: SourceCtx): Promise<SourcePlaylistInfo[]> {
  const list = await servers(ctx);
  const out: SourcePlaylistInfo[] = [];
  let reached = 0;
  let last: unknown = null;
  for (const res of list) {
    let pls: PlexMd[];
    try {
      const c = await conn(ctx, res.id);
      pls = await pmsAll(c.url, c.apiKey, '/playlists', { playlistType: 'audio' }, !!c.publicOnly);
    } catch (e) {
      last = e; // a server that can't be reached from here is left out
      continue;
    }
    reached++;
    for (const pl of pls) {
      if (pl.ratingKey == null || (pl.playlistType && pl.playlistType !== 'audio')) continue;
      const id = `${res.id}:${pl.ratingKey}`;
      const name = String(pl.title ?? '').slice(0, 200) || 'Plex playlist';
      ctx.names.set(id, name);
      out.push({ id, name: list.length > 1 ? `${name} (${res.name})` : name, trackCount: typeof pl.leafCount === 'number' ? pl.leafCount : null, readable: true });
    }
  }
  if (!reached && last) throw last;
  return out;
}

function track(md: PlexMd): SourceTrack | null {
  if (md.type !== 'track' || md.ratingKey == null || !md.title) return null;
  const artist = md.originalTitle || md.grandparentTitle;
  const out: SourceTrack = {
    key: String(md.ratingKey),
    title: String(md.title),
    artists: artist ? [String(artist)] : [],
    album: md.parentTitle ? String(md.parentTitle) : null,
    durationMs: typeof md.duration === 'number' && md.duration > 0 ? md.duration : null,
  };
  const file = md.Media?.[0]?.Part?.[0]?.file;
  if (file) out.filePath = String(file);
  const mbid = (md.Guid ?? []).map((g) => /^mbid:\/\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(String(g?.id ?? ''))?.[1]).find(Boolean);
  if (mbid) out.mbid = mbid.toLowerCase();
  return clipTrack(out);
}

export async function readPlex(ctx: SourceCtx, id: string): Promise<SourcePlaylistData> {
  const m = /^([\w-]{1,100}):(\d{1,20})$/.exec(id);
  if (!m) throw notFound('That Plex playlist was not found');
  const [, serverId, key] = m;
  const c = await conn(ctx, serverId);
  const pub = !!c.publicOnly;
  let name = ctx.names.get(id);
  if (!name) {
    const head = (await pms<PlexContainer>(c.url, c.apiKey, `/playlists/${key}`, {}, pub))?.MediaContainer?.Metadata?.[0];
    if (!head) throw new UpstreamError('Plex did not find this playlist', 'plex_error', 404);
    name = String(head.title ?? '').slice(0, 200) || 'Plex playlist';
  }
  if (!ctx.token) throw ended();
  const items = await pmsAll(c.url, c.apiKey, `/playlists/${key}/items`, {}, pub, MAX_PLAYLIST_TRACKS + 1);
  const tracks = items.map(track).filter((t): t is SourceTrack => !!t);
  const out: SourcePlaylistData = { id, name, tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS) };
  if (tracks.length > MAX_PLAYLIST_TRACKS || items.length > MAX_PLAYLIST_TRACKS) out.truncated = true;
  return out;
}
