/**
 * Stremio add-ons for Vibe: point it at one or more Stremio add-on manifests (…/manifest.json) and their catalogs
 * appear as rows, their streams in the stream picker and their subtitles as a subtitle provider. Nothing is
 * configured by default: the admin adds the add-ons they trust.
 *
 * Protocol (https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md):
 *   GET <base>/manifest.json
 *   GET <base>/catalog/<type>/<id>.json            → { metas: [{ id, type, name, poster, releaseInfo }] }
 *   GET <base>/stream/<type>/<id>.json             → { streams: [{ url | infoHash + fileIdx, name, title, behaviorHints }] }
 *   GET <base>/subtitles/<type>/<id>.json          → { subtitles: [{ id, url, lang }] }
 * Series ids are "<imdb>:<season>:<episode>".
 */

const TIMEOUT_MS = 8000;

function bases(ctx) {
  const raw = String(ctx.settings.get('manifests') ?? '');
  return raw.split(/[\s,]+/).map((s) => s.trim()).filter((s) => /^https:\/\/\S+\/manifest\.json$/i.test(s)).slice(0, 10).map((s) => s.replace(/\/manifest\.json$/i, ''));
}

/** Add-on answers are remote content: always through the server's SSRF guard (no private / LAN addresses). */
let guardedFetch = null;
async function getJson(url, signal) {
  const res = await guardedFetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json', 'User-Agent': 'Vibe-Stremio-Addons/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const manifestCache = new Map();
async function manifest(base) {
  const hit = manifestCache.get(base);
  if (hit && Date.now() - hit.at < 3600000) return hit.m;
  const m = await getJson(`${base}/manifest.json`);
  manifestCache.set(base, { at: Date.now(), m });
  return m;
}

const has = (m, resource, type) => (m.resources ?? []).some((r) => (typeof r === 'string' ? r === resource : r?.name === resource && (!r.types || r.types.includes(type)))) && (!m.types || m.types.includes(type));

/** Quality / HDR / audio from the release text (add-ons put them in name and title). */
export function describe(text) {
  const t = String(text ?? '');
  const quality = /\b(2160p|4k|uhd)\b/i.test(t) ? '2160p' : /\b1440p\b/i.test(t) ? '1440p' : /\b1080p\b/i.test(t) ? '1080p' : /\b720p\b/i.test(t) ? '720p' : /\b480p\b/i.test(t) ? '480p' : null;
  const hdr = [/\b(dv|dovi|dolby ?vision)\b/i.test(t) && 'Dolby Vision', /\bhdr10\+|hdr10plus\b/i.test(t) && 'HDR10+', /\bhdr(10)?\b/i.test(t) && 'HDR'].filter(Boolean);
  const audio = [/\batmos\b/i.test(t) && 'Atmos', /\b(truehd)\b/i.test(t) && 'TrueHD', /\b(dts-?hd|dts:x|dtsx)\b/i.test(t) && 'DTS-HD', /\b(ddp|dd\+|eac3)\b/i.test(t) && 'DD+', /\b(5\.1|7\.1)\b/.exec(t)?.[0]].filter(Boolean);
  const size = /([\d.]+)\s*(GB|MB)\b/i.exec(t);
  const sizeBytes = size ? Math.round(Number(size[1]) * (size[2].toUpperCase() === 'GB' ? 1024 ** 3 : 1024 ** 2)) : null;
  return { quality, hdr: [...new Set(hdr)], audio: [...new Set(audio)], sizeBytes };
}

export function toStream(s, addonName) {
  const text = `${s.name ?? ''} ${s.title ?? s.description ?? ''}`;
  const d = describe(text);
  const base = {
    name: `${addonName}${s.name ? ` · ${String(s.name).replace(/\s+/g, ' ').slice(0, 80)}` : ''}`,
    description: String(s.title ?? s.description ?? '').slice(0, 400) || null,
    ...d,
    sizeBytes: s.behaviorHints?.videoSize ?? d.sizeBytes,
    bingeGroup: s.behaviorHints?.bingeGroup ?? null,
    subtitles: (s.subtitles ?? []).filter((x) => /^https:\/\//.test(x?.url ?? '')).map((x) => ({ url: x.url, language: x.lang ?? null })),
  };
  if (typeof s.url === 'string' && /^https?:\/\//i.test(s.url)) {
    return { ...base, url: s.url, headers: s.behaviorHints?.proxyHeaders?.request ?? {}, cached: true };
  }
  if (typeof s.infoHash === 'string' && /^[a-f0-9]{40}$/i.test(s.infoHash)) {
    return { ...base, resolve: { kind: 'infohash', value: s.infoHash.toLowerCase(), ...(Number.isInteger(s.fileIdx) ? { fileIdx: s.fileIdx } : {}) }, cached: false };
  }
  return null;
}

export const stremioId = (q) => (q.type === 'episode' ? `${q.imdbId}:${q.season}:${q.episode}` : q.imdbId);

export async function activate(ctx) {
  guardedFetch = ctx.net.safeFetch;
  ctx.sources.registerStreamProvider({
    id: 'streams',
    name: 'Stremio add-ons',
    async streams(q) {
      if (!q.imdbId) return [];
      const type = q.type === 'episode' ? 'series' : 'movie';
      const out = [];
      await Promise.all(bases(ctx).map(async (base) => {
        try {
          const m = await manifest(base);
          if (!has(m, 'stream', type)) return;
          const j = await getJson(`${base}/stream/${type}/${encodeURIComponent(stremioId(q))}.json`, q.signal);
          for (const s of j.streams ?? []) {
            const st = toStream(s, m.name ?? 'Add-on');
            if (st) out.push(st);
          }
        } catch (e) {
          ctx.log.debug(`${base}: ${e.message}`);
        }
      }));
      return out;
    },
  });

  ctx.sources.registerCatalogProvider({
    id: 'catalogs',
    name: 'Stremio add-ons',
    async rows() {
      const rows = [];
      await Promise.all(bases(ctx).map(async (base) => {
        try {
          const m = await manifest(base);
          for (const c of (m.catalogs ?? []).filter((c) => (c.type === 'movie' || c.type === 'series') && !(c.extra ?? []).some((e) => e.isRequired)).slice(0, 6)) {
            const j = await getJson(`${base}/catalog/${c.type}/${encodeURIComponent(c.id)}.json`);
            rows.push({
              id: `${String(m.id ?? 'addon').replace(/[^\w.-]/g, '_')}.${String(c.id).replace(/[^\w.-]/g, '_')}`.slice(0, 120),
              title: `${c.name ?? c.id} · ${m.name ?? 'Add-on'}`,
              type: c.type === 'series' ? 'show' : 'movie',
              items: (j.metas ?? []).slice(0, 40).map((x) => ({
                id: String(x.id), type: x.type === 'series' ? 'show' : 'movie', title: String(x.name ?? x.id),
                year: Number.parseInt(String(x.releaseInfo ?? ''), 10) || null, posterUrl: x.poster ?? null,
                imdbId: /^tt\d+$/.test(String(x.imdb_id ?? x.id)) ? String(x.imdb_id ?? x.id) : null,
              })),
            });
          }
        } catch (e) {
          ctx.log.debug(`${base} catalog: ${e.message}`);
        }
      }));
      return rows;
    },
  });

  ctx.subtitles.registerProvider({
    id: 'subtitles',
    name: 'Stremio add-ons',
    configured: () => bases(ctx).length > 0,
    async search(q) {
      const type = q.season != null ? 'series' : 'movie';
      const imdb = type === 'series' ? q.showImdbId : q.imdbId;
      if (!imdb) return [];
      const id = type === 'series' ? `${imdb}:${q.season}:${q.episode}` : imdb;
      const out = [];
      await Promise.all(bases(ctx).map(async (base) => {
        try {
          const m = await manifest(base);
          if (!has(m, 'subtitles', type)) return;
          const j = await getJson(`${base}/subtitles/${type}/${encodeURIComponent(id)}.json`);
          for (const s of (j.subtitles ?? []).slice(0, 50)) {
            if (!/^https:\/\//.test(s?.url ?? '')) continue;
            out.push({ id: s.url, language: String(s.lang ?? 'und').slice(0, 3), release: `${m.name ?? 'Add-on'} ${s.id ?? ''}`.trim(), fileName: `${s.id ?? 'sub'}.srt` });
          }
        } catch (e) {
          ctx.log.debug(`${base} subtitles: ${e.message}`);
        }
      }));
      return out;
    },
    async download(r) {
      // The URL came from an add-on: fetched through the server's SSRF guard (no private / LAN addresses).
      const res = await ctx.net.safeFetch(r.id, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { data: Buffer.from(await res.arrayBuffer()), fileName: r.fileName ?? 'subtitle.srt' };
    },
  });
}
