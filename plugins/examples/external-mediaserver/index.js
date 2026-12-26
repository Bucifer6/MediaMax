/**
 * External media servers for Vibe: offers copies that live on your other servers (Jellyfin, Emby or Plex) in the
 * stream picker, matched by IMDb id, played straight from them (Vibe proxies the stream; the server's token never
 * reaches a client). Read-only: nothing is changed on the other server.
 *
 * Settings: server type, base URL, and an API key / X-Plex-Token (write-only).
 *  - Jellyfin / Emby: GET /Items?Recursive=true&AnyProviderIdEquals=imdb.<tt>&IncludeItemTypes=Movie|Episode&Fields=MediaSources
 *                     stream: /Videos/<id>/stream?static=true&MediaSourceId=<source> (X-Emby-Token header)
 *  - Plex:            GET /hubs/search?query=<title> → match Guid "imdb://<tt>", episodes via /library/metadata/<show>/allLeaves
 *                     stream: <server><Part.key> (X-Plex-Token header)
 */

/**
 * fetch (GET) for a server that gets a key in a header of its own. Plain fetch follows redirects by itself and drops only
 * Authorization and cookies on the way to another host, so that host would get X-Emby-Token / X-Plex-Token. Here a redirect
 * is followed only within the same origin, or from http to https of the same host name.
 */
const keyedFetch = async (url, init) => {
  for (let redirects = 0; redirects <= 5; redirects++) {
    const res = await fetch(url, { ...init, redirect: 'manual' });
    const location = [301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location');
    if (!location) return res;
    await res.body?.cancel();
    const from = new URL(url);
    const to = new URL(location, from);
    const toHttps = from.protocol === 'http:' && to.protocol === 'https:' && to.hostname === from.hostname;
    // Only the origin is named: the path and query may hold a token.
    if (to.origin !== from.origin && !toHttps) throw new Error(`The other server's address redirects elsewhere, to ${to.origin}. The key was not sent there.`);
    url = to.href;
  }
  throw new Error('Too many redirects');
};

const json = async (url, headers) => {
  const res = await keyedFetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(10000) });
  if (res.status === 401) throw new Error('The other server refused the key');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const height = (h) => (h >= 2000 ? '2160p' : h >= 1400 ? '1440p' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h >= 460 ? '480p' : h ? 'sd' : null);

export async function jellyfinStreams(base, key, q, label) {
  const headers = { 'X-Emby-Token': key };
  const type = q.type === 'episode' ? 'Series' : 'Movie';
  const found = await json(`${base}/Items?Recursive=true&IncludeItemTypes=${type}&AnyProviderIdEquals=imdb.${encodeURIComponent(q.imdbId)}&Limit=1`, headers);
  let item = found.Items?.[0];
  if (!item) return [];
  if (q.type === 'episode') {
    const eps = await json(`${base}/Shows/${item.Id}/Episodes?Season=${q.season}&Fields=MediaSources`, headers);
    item = (eps.Items ?? []).find((e) => e.IndexNumber === q.episode && e.ParentIndexNumber === q.season);
    if (!item) return [];
  } else {
    item = (await json(`${base}/Items?Ids=${item.Id}&Fields=MediaSources`, headers)).Items?.[0] ?? item;
  }
  return (item.MediaSources ?? []).map((s) => {
    const v = (s.MediaStreams ?? []).find((m) => m.Type === 'Video');
    return {
      name: `${label}${s.Name ? ` · ${s.Name}` : ''}`,
      description: [s.Container, v?.Codec, v?.VideoRangeType && v.VideoRangeType !== 'SDR' ? v.VideoRangeType : null].filter(Boolean).join(' · ') || null,
      url: `${base}/Videos/${item.Id}/stream?static=true&MediaSourceId=${encodeURIComponent(s.Id)}`,
      headers,
      quality: height(v?.Height ?? 0),
      hdr: v?.VideoRangeType && v.VideoRangeType !== 'SDR' ? [v.VideoRangeType] : [],
      sizeBytes: s.Size ?? null,
      cached: true,
    };
  });
}

export async function plexStreams(base, key, q, label) {
  const headers = { 'X-Plex-Token': key };
  const hubs = await json(`${base}/hubs/search?query=${encodeURIComponent(q.title)}&limit=10`, headers);
  const metas = (hubs.MediaContainer?.Hub ?? []).flatMap((h) => h.Metadata ?? []);
  const want = q.type === 'episode' ? 'show' : 'movie';
  const guidOk = (m) => (m.Guid ?? []).some((g) => g.id === `imdb://${q.imdbId}`);
  let match = null;
  for (const m of metas.filter((x) => x.type === want)) {
    const full = (await json(`${base}/library/metadata/${m.ratingKey}`, headers)).MediaContainer?.Metadata?.[0];
    if (full && guidOk(full)) {
      match = full;
      break;
    }
  }
  if (!match) return [];
  if (q.type === 'episode') {
    const leaves = (await json(`${base}/library/metadata/${match.ratingKey}/allLeaves`, headers)).MediaContainer?.Metadata ?? [];
    match = leaves.find((e) => e.parentIndex === q.season && e.index === q.episode);
    if (!match) return [];
  }
  return (match.Media ?? []).flatMap((md) => (md.Part ?? []).map((p) => ({
    name: `${label}${md.videoResolution ? ` · ${md.videoResolution}` : ''}`,
    description: [md.container, md.videoCodec, md.audioCodec].filter(Boolean).join(' · ') || null,
    url: `${base}${p.key}`,
    headers,
    quality: height(md.height ?? 0),
    hdr: [],
    sizeBytes: p.size ?? null,
    cached: true,
  })));
}

export async function activate(ctx) {
  const cfg = () => ({
    type: String(ctx.settings.get('serverType') ?? ''),
    base: String(ctx.settings.get('url') ?? '').trim().replace(/\/+$/, ''),
    key: String(ctx.settings.get('apiKey') ?? '').trim(),
    label: String(ctx.settings.get('label') ?? '') || 'Other server',
  });
  ctx.sources.registerStreamProvider({
    id: 'streams',
    name: 'Other media servers',
    // The admin's own servers usually live on the home network: allowed for this provider only.
    allowPrivateUrls: true,
    async streams(q) {
      const c = cfg();
      if (!q.imdbId || !c.key || !/^https?:\/\//i.test(c.base)) return [];
      if (c.type === 'plex') return plexStreams(c.base, c.key, q, c.label);
      if (c.type === 'jellyfin' || c.type === 'emby') return jellyfinStreams(c.base, c.key, q, c.label);
      return [];
    },
  });
}
