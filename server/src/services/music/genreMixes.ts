/**
 * Made for you genre and region mixes (kinds `genre-<key>`), refreshed weekly on Mondays (publish.ts): **Latino**
 * (family Latin), **Hip Hop & Rap** (family Hip Hop), **Manele** (a genre tag with the word "manele" or "manea"),
 * **Romanian** (an artist from Romania, or a Romanian-language tag), and one per other big family the library holds
 * 100+ songs of. A person gets the ones with 30+ songs they may hear, at most 8 (Manele and Romanian always among them),
 * those they play most first (publish.ts stores that order); each is 50 songs of their favourites (at most a third) and
 * the rest by taste and freshness, at most 3 per artist, in DJ flow order.
 *
 * Which songs belong to which mix does not depend on the listener: genreMixPools works it out once for the library
 * (publish.ts keeps it for a whole pass, like New releases); genreMixCandidates keeps what the person may hear.
 * Carols stay out (the Christmas Mix has them).
 */
import { artistCountry } from './artistCountry.js';
import type { FeatureMap, TrackFeatures } from './featureMap.js';
import { freshTracks } from './fresh.js';
import { FAMILY_ORDER, norm, type Family } from './genres.js';
import { allowedTrack, dot, flow, genreScorer, rngFor, type MadeForYouCtx } from './madeForYou.js';
import type { ListeningProfile } from './profile.js';

export const SPECIAL_MIXES = ['latin', 'hip-hop', 'manele', 'romanian'] as const;

const DAY = 86400000;
const MIX_SIZE = 50;
/** Favourites and most-played: at most a third of the mix. */
const MAX_FAVOURITES = 17;
const PER_ARTIST = 3;
/** A person sees a mix when they may hear at least this many of its songs. */
const MIN_CANDIDATES = 30;
/** A mix that the per-artist limit leaves shorter than this is not worth publishing (as Daily Mix). */
const MIN_MIX = 15;
/** A family gets a mix of its own when the library has at least this many of its songs. */
const MIN_FAMILY_SONGS = 100;
const MAX_MIXES = 8;
/** Mixes that always have a place among the 8 when the person may hear 30+ of their songs. */
const ALWAYS_OFFERED = ['manele', 'romanian'];
/** Songs played this recently come in only when the mix can't reach 50 without them. */
const RECENT_DAYS = 7;

/** Manele (and its singular, manea); Romanian-language or Romania tags. */
const MANELE = /\bmane(le|a)\b/;
const ROMANIAN = /\b(romania|romanian|romanesc|romaneasca|romanesti|manele|manea)\b/;
/** Families with a special mix of their own (same key as mixKey gives them). */
const SPECIAL_FAMILIES: Family[] = ['Latin', 'Hip Hop'];

/** Slug of a family: lower case, `&` → `and`, spaces → `-` ('R&B & Soul' → 'r-and-b-and-soul'). */
export function mixKey(family: Family): string {
  return family.toLowerCase().replace(/&/g, ' and ').trim().split(/\s+/).join('-');
}

/** Full-title translation keys of the special mixes ("Latino Mix", "Mix românesc" …). */
const SPECIAL_TITLE_KEYS: Record<(typeof SPECIAL_MIXES)[number], string> = {
  latin: 'music.made.genreMix.latin',
  'hip-hop': 'music.made.genreMix.hipHop',
  manele: 'music.made.genreMix.manele',
  romanian: 'music.made.genreMix.romanian',
};

/**
 * A genre mix's title as a translation key and its values: a special mix has a title of its own; a big genre's is
 * "{name} Mix" with the family's name, untranslated (a key no family has any more reads as its words: "foo-bar" →
 * "Foo Bar"). Null for a kind that is no genre mix.
 */
export function genreMixTitle(kind: string): { key: string; vars?: { name: string } } | null {
  if (!kind.startsWith('genre-')) return null;
  const key = kind.slice('genre-'.length);
  const special = SPECIAL_TITLE_KEYS[key as keyof typeof SPECIAL_TITLE_KEYS];
  if (special) return { key: special };
  const name = FAMILY_ORDER.find((f) => mixKey(f) === key) ?? key.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return { key: 'music.made.genreMix', vars: { name } };
}

/**
 * Every mix's songs in the library, whoever listens: key → track ids (carols left out). Families other than Latin and
 * Hip Hop count only with 100+ songs.
 */
export function genreMixPools(map: FeatureMap): Map<string, string[]> {
  const special = new Map<string, string[]>(SPECIAL_MIXES.map((k) => [k, []]));
  const families = new Map<Family, string[]>();
  const tagged = new Map<number, { manele: boolean; romanian: boolean }>();
  const fromRomania = new Map<string, boolean>();
  const tagOf = (g: number) => {
    let r = tagged.get(g);
    if (!r) {
      const text = norm(map.genreName(g) ?? '');
      tagged.set(g, (r = { manele: MANELE.test(text), romanian: ROMANIAN.test(text) }));
    }
    return r;
  };
  const romanianArtist = (a: string) => {
    let r = fromRomania.get(a);
    if (r === undefined) fromRomania.set(a, (r = artistCountry(a) === 'RO'));
    return r;
  };
  for (let i = 0; i < map.size; i++) {
    const t = map.at(i);
    if (t.christmas) continue;
    for (const f of t.families) {
      if (f === 'Latin') special.get('latin')!.push(t.id);
      else if (f === 'Hip Hop') special.get('hip-hop')!.push(t.id);
      else {
        const l = families.get(f);
        if (l) l.push(t.id);
        else families.set(f, [t.id]);
      }
    }
    const tags = t.genres.map(tagOf);
    if (tags.some((x) => x.manele)) special.get('manele')!.push(t.id);
    if (tags.some((x) => x.romanian) || (t.artistId && romanianArtist(t.artistId))) special.get('romanian')!.push(t.id);
  }
  const out = new Map(special);
  for (const f of FAMILY_ORDER) {
    const l = families.get(f);
    if (!SPECIAL_FAMILIES.includes(f) && l && l.length >= MIN_FAMILY_SONGS) out.set(mixKey(f), l);
  }
  return out;
}

/**
 * The songs of each mix the person may hear (key → track ids; mixes with none left out). Uses `ctx.genrePools` when
 * the caller computed the library's pools once for a pass.
 */
export function genreMixCandidates(ctx: MadeForYouCtx): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [key, ids] of ctx.genrePools ?? genreMixPools(ctx.map)) {
    const allowed = ids.filter((id) => allowedTrack(ctx, id));
    if (allowed.length) out.set(key, allowed);
  }
  return out;
}

/**
 * One mix from `ids` (songs of the mix the person may hear): 50 songs, at most 17 of them the person's liked and
 * most-played (by how much, with a little weekly variety), the rest by taste (sound and genres) and then freshness, at
 * most 3 per artist; songs played in the last 7 days only when the mix can't reach 50 without them; ordered with
 * `flow`. None when `ids` has fewer than 30 songs (or the per-artist limit leaves fewer than 15). `key` (the mix's)
 * seeds the day's variety.
 */
export function genreMix(p: ListeningProfile, ctx: MadeForYouCtx, ids: string[], key = ''): string[] {
  if (ids.length < MIN_CANDIDATES) return [];
  const rng = rngFor(ctx, `genre-mix|${key}`);
  const fresh = ctx.fresh ?? freshTracks(ctx.now);
  const genreOf = genreScorer(p.genres);
  const recentSince = ctx.now - RECENT_DAYS * DAY;
  const favourites: { t: TrackFeatures; s: number }[] = [];
  const rest: { t: TrackFeatures; s: number }[] = [];
  for (const id of new Set(ids)) {
    const t = allowedTrack(ctx, id);
    if (!t || (p.skipped.get(id) ?? 0) >= 2) continue;
    const w = (p.plays.get(id)?.weight ?? 0) + (p.liked.has(id) ? 1 : 0);
    if (w > 0) {
      favourites.push({ t, s: w * (0.85 + rng() * 0.3) });
      continue;
    }
    const tim = p.centroid ? ctx.map.timbre(t.idx) : null;
    const taste = 0.6 * (p.centroid && tim ? dot(p.centroid, tim) : 0.3) + 0.4 * genreOf(t);
    rest.push({ t, s: taste + 0.25 * (fresh.get(id) ?? 0) + rng() * 0.1 });
  }
  const bestFirst = (a: { t: TrackFeatures; s: number }, b: { t: TrackFeatures; s: number }) => b.s - a.s || (a.t.id < b.t.id ? -1 : 1);
  favourites.sort(bestFirst);
  rest.sort(bestFirst);

  const out: string[] = [];
  const perArtist = new Map<string, number>();
  let favs = 0;
  const take = (list: { t: TrackFeatures }[], recent: boolean, favourite: boolean) => {
    for (const { t } of list) {
      if (out.length >= MIX_SIZE || (favourite && favs >= MAX_FAVOURITES)) return;
      if (((p.plays.get(t.id)?.last ?? 0) >= recentSince) !== recent || out.includes(t.id)) continue;
      const a = t.artistId ?? t.id;
      if ((perArtist.get(a) ?? 0) >= PER_ARTIST) continue;
      perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
      out.push(t.id);
      if (favourite) favs++;
    }
  };
  take(favourites, false, true);
  take(rest, false, false);
  take(favourites, true, true);
  take(rest, true, false);
  return out.length >= MIN_MIX ? flow(ctx, out, rng) : [];
}

/**
 * The person's genre mixes, at most 8, in their order: every mix with 30+ songs they may hear, ranked by how much they
 * play its songs (plays weighted as in their profile, a liked song counting one), then by its size, then key. Manele
 * and Romanian are always among them when they make a mix; the other places go to the best ranked. `artistIds`: the
 * mix's artists, most songs first (cover and overview).
 */
export function genreMixes(p: ListeningProfile, ctx: MadeForYouCtx): { kind: `genre-${string}`; trackIds: string[]; artistIds: string[] }[] {
  const ranked = [...genreMixCandidates(ctx)]
    .filter(([, ids]) => ids.length >= MIN_CANDIDATES)
    .map(([key, ids]) => {
      let w = 0;
      for (const id of ids) w += (p.plays.get(id)?.weight ?? 0) + (p.liked.has(id) ? 1 : 0);
      return { key, ids, w };
    })
    .sort((a, b) => b.w - a.w || b.ids.length - a.ids.length || (a.key < b.key ? -1 : 1));
  const withFresh: MadeForYouCtx = { ...ctx, fresh: ctx.fresh ?? freshTracks(ctx.now) };
  const made = new Map<string, string[]>();
  const make = (key: string, ids: string[]) => {
    const trackIds = genreMix(p, withFresh, ids, key);
    if (trackIds.length) made.set(key, trackIds);
  };
  for (const { key, ids } of ranked) if (ALWAYS_OFFERED.includes(key)) make(key, ids);
  const others = MAX_MIXES - made.size;
  let filled = 0;
  for (const { key, ids } of ranked) {
    if (filled >= others) break;
    if (ALWAYS_OFFERED.includes(key)) continue;
    make(key, ids);
    if (made.has(key)) filled++;
  }
  const out: { kind: `genre-${string}`; trackIds: string[]; artistIds: string[] }[] = [];
  for (const { key } of ranked) {
    const trackIds = made.get(key);
    if (!trackIds) continue;
    const counts = new Map<string, number>();
    for (const id of trackIds) {
      const a = ctx.map.byId(id)?.artistId;
      if (a) counts.set(a, (counts.get(a) ?? 0) + 1);
    }
    const artistIds = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([a]) => a);
    out.push({ kind: `genre-${key}`, trackIds, artistIds });
  }
  return out;
}
