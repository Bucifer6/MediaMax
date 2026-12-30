import { securityEvent } from '../util/securityLog.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ArtistCredit, Item, Paged, User } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { config } from '../config.js';
import { authenticateApiKey, dummyHash, getUser, MAX_USERNAME, verifySecret } from '../services/auth.js';
import { accessClause, assertPlaylistTakes, assertWritablePlaylist, getItem, getChildren, itemsByIds, queryItems, queryWhere, selectItems, setFavorite, reportProgress, allowedLibraryIds, addToContainer, createContainer, deletePlaylistRow, removeFromContainer, listContainers } from '../services/items.js';
import { imageIdFromUrl, resolveImage } from '../services/images.js';
import { isLocalAddress } from '../services/dlna.js';
import { getLyrics } from '../services/lyrics.js';
import { similarSongs } from '../services/dj/mix.js';
import { creditsFor } from '../services/music/credits.js';
import { dispatchNowPlaying } from '../services/scrobble.js';
import { recordSubsonicPlay } from '../services/playback.js';
import { outsideScheduleMessage, watchingAllowed } from '../services/parental.js';
import { parseJson, toInt } from '../util/misc.js';
import { logger } from '../util/log.js';
import { sha256 } from '../util/ids.js';
import { limitAddress, Pending, sweepExpired, type Failure } from '../util/lockout.js';
import { fileExists } from '../util/fileAsync.js';

/**
 * Subsonic / OpenSubsonic API (music) at /rest/*.view — lets Symfonium, Feishin, play:Sub, Amperfy, Substreamer,
 * Sonos bridges etc. use the Vibe music library. Auth: OpenSubsonic `apiKey` (Vibe API key) or `u`+`p`
 * (password, plain or `enc:` hex). Salted-token auth (`t`+`s`) needs plaintext passwords, which Vibe never stores.
 */
const log = logger('subsonic');
const API_VERSION = '1.16.1';

type Obj = Record<string, unknown>;
class SubsonicError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

/** Characters XML 1.0 doesn't allow (control characters from badly ripped tags): one made a whole response unreadable. */
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
function xmlEscape(s: string) {
  return s.replace(XML_INVALID, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
/** Subsonic XML: scalars become attributes, objects/arrays become child elements. */
function toXml(name: string, value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => toXml(name, v)).join('');
  if (value === null || typeof value !== 'object') return `<${name}>${xmlEscape(String(value ?? ''))}</${name}>`;
  const attrs: string[] = [];
  const children: string[] = [];
  for (const [k, v] of Object.entries(value as Obj)) {
    if (v === undefined || v === null) continue;
    if (k === 'value' && typeof v === 'string') children.push(xmlEscape(v));
    else if (typeof v === 'object') children.push(toXml(k, v));
    else attrs.push(`${k}="${xmlEscape(String(v))}"`);
  }
  return `<${name}${attrs.length ? ' ' + attrs.join(' ') : ''}${children.length ? `>${children.join('')}</${name}>` : '/>'}`;
}

function send(req: FastifyRequest, reply: FastifyReply, body: Obj = {}, status: 'ok' | 'failed' = 'ok') {
  const f = param(req, 'f');
  const payload = { status, version: API_VERSION, type: 'mediamax', serverVersion: config.version, openSubsonic: true, ...body };
  // JSONP: the JSON wrapped in a call to `callback`, only a plain function name (anything else could run as script).
  const callback = f === 'jsonp' ? param(req, 'callback') : undefined;
  if (callback && callback.length <= 100 && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(callback)) {
    reply.header('Content-Type', 'application/javascript; charset=utf-8');
    return `${callback}(${JSON.stringify({ 'subsonic-response': payload })});`;
  }
  if (f === 'json' || f === 'jsonp') {
    reply.header('Content-Type', 'application/json');
    return { 'subsonic-response': payload };
  }
  reply.header('Content-Type', 'text/xml; charset=utf-8');
  return `<?xml version="1.0" encoding="UTF-8"?>${toXml('subsonic-response', { xmlns: 'http://subsonic.org/restapi', ...payload }).replace('<subsonic-response ', '<subsonic-response ')}`;
}

function param(req: FastifyRequest, k: string): string | undefined {
  const q = req.query as Obj;
  const b = (req.body ?? {}) as Obj;
  const v = q[k] ?? b[k];
  return Array.isArray(v) ? String(v[0]) : v == null ? undefined : String(v);
}
function params(req: FastifyRequest, k: string): string[] {
  const v = (req.query as Obj)[k] ?? ((req.body ?? {}) as Obj)[k];
  return v == null ? [] : Array.isArray(v) ? v.map(String) : [String(v)];
}

const failures = new Map<string, Failure>();
const pending = new Pending();

/**
 * Per-IP limit on failed sign-ins (wrong password, unknown user, invalid API key), on top of the lockout per account
 * and address: one address can't spray guesses across many usernames. Only failures count, so a client syncing thousands of
 * covers and streams with valid credentials is never slowed down.
 */
const IP_MAX_FAILURES = 30;
const IP_WINDOW_MS = 15 * 60000;
const ipFailures = new Map<string, Failure>();
const ipKey = (req: FastifyRequest) => `ip:${limitAddress(req.ip)}`;
function checkIp(req: FastifyRequest) {
  const k = ipKey(req);
  const f = ipFailures.get(k);
  if ((f && f.until > Date.now() ? f.n : 0) + pending.count(k) >= IP_MAX_FAILURES) throw new SubsonicError(40, 'Too many failed attempts, try later');
}
function recordIpFailure(req: FastifyRequest) {
  const k = ipKey(req);
  const cur = ipFailures.get(k);
  if (!cur || cur.until < Date.now()) {
    sweepExpired(ipFailures);
    ipFailures.set(k, { n: 1, until: Date.now() + IP_WINDOW_MS });
  } else cur.n++;
}

/**
 * Subsonic clients send u+p on every request; an scrypt check (~40 ms CPU) each time would starve the server during
 * a library sync. Successful checks are remembered for a while, keyed by user + presented secret + stored hash, so a
 * password change (new hash) or a different password never hits an old entry. Failures are never cached.
 */
const VERIFIED_TTL = 10 * 60000;
const VERIFIED_MAX = 1000;
const verified = new Map<string, number>(); // key → expiry; insertion order = age
const verifiedKey = (userId: string, secret: string, hash: string) => sha256(`${userId}\0${secret}\0${hash}`);
async function verifyCached(userId: string, secret: string, hash: string): Promise<boolean> {
  const k = verifiedKey(userId, secret, hash);
  const exp = verified.get(k);
  if (exp && exp > Date.now()) return true;
  if (exp) verified.delete(k);
  if (!(await verifySecret(secret, hash))) return false;
  while (verified.size >= VERIFIED_MAX) verified.delete(verified.keys().next().value!);
  verified.set(k, Date.now() + VERIFIED_TTL);
  return true;
}
/** Tests only. */
export const _subsonicAuthCache = { size: () => verified.size, clear: () => { verified.clear(); ipFailures.clear(); failures.clear(); }, max: VERIFIED_MAX, ipMax: IP_MAX_FAILURES };

async function authenticate(req: FastifyRequest): Promise<User> {
  const apiKey = param(req, 'apiKey');
  if (apiKey) {
    checkIp(req);
    const ctx = authenticateApiKey(apiKey);
    if (!ctx) {
      recordIpFailure(req);
      throw new SubsonicError(44, 'Invalid API key');
    }
    return ctx.user;
  }
  const u = param(req, 'u');
  if (param(req, 't')) throw new SubsonicError(41, 'Token authentication is not supported. Use your password (or an API key with the apiKey parameter).');
  let p = param(req, 'p');
  if (!u || p == null) throw new SubsonicError(10, 'Required parameter is missing');
  // Longer than any account's name: refused like every unknown name, but not kept as a lockout key.
  if (u.length > MAX_USERNAME) {
    checkIp(req);
    recordIpFailure(req);
    securityEvent('AUTH_FAIL', req.ip, { user: u, reason: 'subsonic' });
    throw new SubsonicError(40, 'Wrong username or password');
  }
  // Per account and address, as in auth.ts login: someone else's wrong passwords never lock the owner out.
  // Hashed: a piece of a form body keeps the whole body in memory for as long as it is used as a key.
  const key = `s:${sha256(u.toLowerCase())}@${limitAddress(req.ip)}`;
  const f = failures.get(key);
  if ((f && f.until > Date.now() ? f.n : 0) + pending.count(key) >= 10) throw new SubsonicError(40, 'Too many failed attempts, try later');
  checkIp(req);
  if (p.startsWith('enc:')) p = Buffer.from(p.slice(4), 'hex').toString('utf8');
  const secret = p;
  const row = await pending.run(key, () => pending.run(ipKey(req), async () => {
    const nobody = await dummyHash(); // for every name, before anything depends on it
    const row = db.get('SELECT * FROM users WHERE username = ? AND disabled = 0', u);
    // Always one hash compare: a name nobody has (or an account without a password) must not answer faster.
    let passwordOk = false;
    if (row?.password_hash) passwordOk = await verifyCached(row.id, secret, row.password_hash);
    else await verifySecret(secret, nobody);
    if (!row || !passwordOk || row.totp_enabled) {
      const cur = failures.get(key);
      if (!cur || cur.until < Date.now()) sweepExpired(failures);
      failures.set(key, !cur || cur.until < Date.now() ? { n: 1, until: Date.now() + 15 * 60000 } : { ...cur, n: cur.n + 1 });
      recordIpFailure(req);
      securityEvent('AUTH_FAIL', req.ip, { user: u, reason: 'subsonic' });
      // Two-factor status is only revealed to someone who already knows the password.
      throw new SubsonicError(40, passwordOk ? 'This account uses two-factor sign-in; create an API key and use the apiKey parameter' : 'Wrong username or password');
    }
    return row;
  }));
  failures.delete(key);
  return getUser(row.id);
}

/* ------------------------------- mapping ------------------------------ */

const year = (i: Item) => i.year ?? undefined;
const secs = (ms: number | null | undefined) => (ms ? Math.round(ms / 1000) : undefined);
const starred = (i: Item) => (i.userData.favorite ? i.userData.lastPlayedAt ?? i.addedAt : undefined);

/** OpenSubsonic ArtistID3 references for a track's credited artists (id only when the artist is in the library). */
function creditedArtists(t: Item, loaded?: ArtistCredit[]): Obj[] {
  const credits = t.music?.credits ?? loaded ?? creditsFor([t.id]).get(t.id) ?? [];
  if (!credits.length) return t.grandparentId ? [{ id: t.grandparentId, name: t.grandparentTitle ?? '' }] : [];
  return credits.map((c) => ({ id: c.artistId ?? undefined, name: c.name, musicBrainzId: c.mbid ?? undefined }));
}

/** "1999-05-01" / "1999" → OpenSubsonic ItemDate. */
function itemDate(d: string | null | undefined, year?: number | null): Obj | undefined {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(d ?? '');
  if (m) return { year: Number(m[1]), month: m[2] ? Number(m[2]) : undefined, day: m[3] ? Number(m[3]) : undefined };
  return year ? { year } : undefined;
}

/** `loaded`: the song's file row and credits, read for a whole list by songsOf. */
function songOf(t: Item, loaded?: { media: Row | undefined; credits: ArtistCredit[] }): Obj {
  const m = loaded ? loaded.media : db.get('SELECT * FROM media WHERE item_id = ? LIMIT 1', t.id);
  const artists = creditedArtists(t, loaded?.credits);
  const display = t.music?.displayArtist ?? t.grandparentTitle ?? undefined;
  const suffix = (m?.container ?? (m?.path ? path.extname(m.path).slice(1) : 'mp3')).toLowerCase();
  const ct: Record<string, string> = { mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' };
  return {
    id: t.id, parent: t.parentId ?? undefined, isDir: false, title: t.title, album: t.parentTitle ?? undefined, artist: display,
    track: t.index ?? undefined, discNumber: t.parentIndex ?? undefined, year: year(t), genre: t.genres[0], coverArt: t.parentId ?? t.id,
    size: m?.size ?? undefined, contentType: ct[suffix] ?? 'audio/mpeg', suffix, duration: secs(t.durationMs), bitRate: m?.bitrate ?? undefined,
    path: m?.path ? path.basename(m.path) : undefined, albumId: t.parentId ?? undefined, artistId: t.grandparentId ?? undefined, type: 'music',
    mediaType: 'song', starred: starred(t), playCount: t.userData.playCount, played: t.userData.lastPlayedAt ?? undefined,
    userRating: t.userData.rating ? Math.round(t.userData.rating / 2) : undefined, created: t.addedAt,
    // OpenSubsonic extras
    genres: t.genres.map((g) => ({ name: g })), displayArtist: display, displayAlbumArtist: t.grandparentTitle ?? undefined,
    musicBrainzId: t.externalIds.musicbrainzRecording ?? '', artists, explicitStatus: t.music?.advisory ?? '',
    albumArtists: t.grandparentId ? [{ id: t.grandparentId, name: t.grandparentTitle ?? '' }] : [],
    replayGain: t.replayGain ? { trackGain: t.replayGain.trackGainDb ?? undefined, albumGain: t.replayGain.albumGainDb ?? undefined, trackPeak: t.replayGain.trackPeak ?? undefined, albumPeak: t.replayGain.albumPeak ?? undefined } : undefined,
  };
}
/** Songs of a list: files and credits are read for all of them at once, not two queries per song. */
function songsOf(tracks: Item[]): Obj[] {
  const media = new Map<string, Row>();
  for (let i = 0; i < tracks.length; i += 400) {
    const ids = tracks.slice(i, i + 400).map((t) => t.id);
    for (const m of db.all(`SELECT * FROM media WHERE item_id IN (${ids.map(() => '?').join(',')})`, ...ids)) if (!media.has(m.item_id)) media.set(m.item_id, m);
  }
  const credits = creditsFor(tracks.map((t) => t.id));
  return tracks.map((t) => songOf(t, { media: media.get(t.id), credits: credits.get(t.id) ?? [] }));
}
function albumOf(a: Item): Obj {
  const mu = a.music ?? {};
  const discTitles = Object.entries(mu.discTitles ?? {}).map(([disc, title]) => ({ disc: Number(disc), title }));
  return {
    musicBrainzId: a.externalIds.musicbrainzRelease ?? '',
    releaseTypes: (mu.releaseTypes ?? []).map((x) => x.replace(/^ep$/, 'EP').replace(/^\w/, (c) => c.toUpperCase())),
    originalReleaseDate: itemDate(mu.originalDate, mu.originalYear),
    recordLabels: mu.label ? [{ name: mu.label }] : [],
    isCompilation: !!mu.compilation,
    explicitStatus: mu.advisory ?? '',
    discTitles,
    artists: a.parentId ? [{ id: a.parentId, name: a.parentTitle ?? '' }] : [],
    id: a.id, name: a.title, title: a.title, album: a.title, artist: a.parentTitle ?? undefined, artistId: a.parentId ?? undefined, coverArt: a.id,
    songCount: a.childCount, duration: secs(a.durationMs) ?? 0, created: a.addedAt, year: year(a), genre: a.genres[0], starred: starred(a),
    playCount: a.userData.playCount, isDir: true, parent: a.parentId ?? undefined, genres: a.genres.map((g) => ({ name: g })),
    displayArtist: a.parentTitle ?? undefined, userRating: a.userData.rating ? Math.round(a.userData.rating / 2) : undefined, mediaType: 'album',
  };
}
function artistOf(a: Item): Obj {
  return { id: a.id, name: a.title, coverArt: a.id, artistImageUrl: undefined, albumCount: a.childCount, starred: starred(a), mediaType: 'artist', musicBrainzId: a.externalIds.musicbrainzArtist ?? '' };
}

const musicLibraries = (u: User) => db.all("SELECT * FROM libraries WHERE type = 'music' ORDER BY sort_order, name").filter((l) => allowedLibraryIds(u).includes(l.id));

/** Every artist of a library, by name. getArtists / getIndexes / getMusicDirectory have no paging, so all pages are read. */
function libraryArtists(u: User, libraryId: string): Item[] {
  const out: Item[] = [];
  for (;;) {
    const page = queryItems(u, { libraryId, type: 'artist', sort: 'title', limit: 500, offset: out.length });
    out.push(...page.items);
    if (!page.items.length || out.length >= page.total) return out;
  }
}

/** Every page of a list: Subsonic has no paging for an artist's albums, starred items or a playlist. */
function allPages(page: (offset: number) => Paged<Item>): Item[] {
  const out: Item[] = [];
  for (;;) {
    const p = page(out.length);
    out.push(...p.items);
    if (!p.items.length || out.length >= p.total) return out;
  }
}

/** Text for a LIKE pattern with ESCAPE '\\': "100%" and "_" match themselves. */
const likeText = (t: string) => t.replace(/[\\%_]/g, '\\$&');

/**
 * Search one kind (artist, album or song) with its own count and offset. Searching everything and keeping one kind
 * afterwards lost songs behind films and series with the same words. Titles starting with the words come first;
 * songs are also found by their featured artists, as in the app's search.
 */
function searchMusic(u: User, q: string, type: 'artist' | 'album' | 'track', limit: number, offset: number): Item[] {
  if (limit <= 0) return [];
  const lit = likeText(q);
  const like = `%${lit}%`;
  const featured = type === 'track' ? " OR EXISTS (SELECT 1 FROM track_artists ta WHERE ta.track_id = i.id AND ta.position > 0 AND ta.name LIKE ? ESCAPE '\\')" : '';
  return selectItems(u, `i.type = ? AND (i.title LIKE ? ESCAPE '\\' OR i.original_title LIKE ? ESCAPE '\\'${featured})`,
    [type, like, like, ...(featured ? [like] : []), lit, `${lit}%`],
    `ORDER BY CASE WHEN i.title LIKE ? ESCAPE '\\' THEN 0 WHEN i.title LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END, i.sort_title LIMIT ${limit} OFFSET ${offset}`);
}

/** A playlist this user may change (their own, not generated), else error 50. */
function writablePlaylist(u: User, id: string | undefined): Item {
  const p = ensureType(u, id, 'playlist');
  try {
    assertWritablePlaylist(db.get('SELECT * FROM items WHERE id = ?', p.id)!, u);
  } catch (e) {
    throw new SubsonicError(50, (e as Error).message);
  }
  return p;
}

/** Playlist id → its owner's username (Subsonic `owner`). */
function ownerUsernames(ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    for (const r of db.all<{ id: string; username: string }>(`SELECT i.id, u.username FROM items i JOIN users u ON u.id = i.owner_id WHERE i.id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) out.set(r.id, r.username);
  }
  return out;
}

function ensureType(u: User, id: string | undefined, type: Item['type']): Item {
  if (!id) throw new SubsonicError(10, 'Required parameter is missing: id');
  let it: Item;
  try {
    it = getItem(u, id, false);
  } catch {
    throw new SubsonicError(70, 'The requested data was not found');
  }
  if (it.type !== type) throw new SubsonicError(70, 'The requested data was not found');
  return it;
}

/** Songs like a track, album or artist (the radio picker); an unplayable seed has no similar songs, an unknown one is error 70. */
function similar(u: User, id: string | undefined, count: string | undefined, types: Item['type'][]): Item[] {
  if (!id) throw new SubsonicError(10, 'Required parameter is missing: id');
  let it: Item;
  try {
    it = getItem(u, id, false);
  } catch {
    throw new SubsonicError(70, 'The requested data was not found');
  }
  if (!types.includes(it.type)) throw new SubsonicError(70, 'The requested data was not found');
  try {
    return similarSongs(u, id, Math.min(500, Number(count ?? 50) || 50));
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode === 400) return [];
    throw e;
  }
}

/**
 * Running stream conversions (ffmpeg) by user id. Clients cache whole playlists at once; without a limit one account
 * could start an encoder per song. Past it the original file is sent.
 */
const conversions = new Map<string, number>();
const MAX_USER_CONVERSIONS = 3;
const MAX_CONVERSIONS = 12;

/* -------------------------------- routes ------------------------------ */

export default async function subsonicRoutes(app: FastifyInstance) {
  const handlers: Record<string, (req: FastifyRequest, reply: FastifyReply, u: User) => unknown> = {
    ping: () => ({}),
    getLicense: () => ({ license: { valid: true, email: 'vibe@localhost', licenseExpires: '2099-12-31T00:00:00' } }),
    getOpenSubsonicExtensions: () => ({ openSubsonicExtensions: [{ name: 'apiKeyAuthentication', versions: [1] }, { name: 'songLyrics', versions: [1] }, { name: 'formPost', versions: [1] }] }),
    getUser: (_r, _p, u) => ({
      user: { username: u.username, email: '', scrobblingEnabled: true, adminRole: u.isAdmin, settingsRole: true, downloadRole: u.allowDownloads, uploadRole: false,
        playlistRole: true, coverArtRole: true, commentRole: false, podcastRole: false, streamRole: true, jukeboxRole: false, shareRole: false, folder: musicLibraries(u).map((l) => l.id) },
    }),
    getMusicFolders: (_r, _p, u) => ({ musicFolders: { musicFolder: musicLibraries(u).map((l) => ({ id: l.id, name: l.name })) } }),
    getGenres: (_r, _p, u) => {
      const libs = musicLibraries(u).map((l) => l.id);
      if (!libs.length) return { genres: {} };
      const a = accessClause(u);
      const rows = db.all(`SELECT j.value g, SUM(CASE WHEN i.type = 'track' THEN 1 ELSE 0 END) songs, SUM(CASE WHEN i.type = 'album' THEN 1 ELSE 0 END) albums
        FROM items i, json_each(i.genres) j WHERE i.library_id IN (${libs.map(() => '?').join(',')}) AND ${a.sql} GROUP BY j.value ORDER BY j.value`, ...libs, ...a.params);
      return { genres: { genre: rows.map((r) => ({ value: r.g, songCount: r.songs, albumCount: r.albums })) } };
    },
    getArtists: (req, _p, u) => {
      const folder = param(req, 'musicFolderId');
      const libs = musicLibraries(u).filter((l) => !folder || l.id === folder);
      const artists = libs.flatMap((l) => libraryArtists(u, l.id));
      const groups = new Map<string, Obj[]>();
      for (const a of artists) {
        const letter = /^[a-z]/i.test(a.sortTitle) ? a.sortTitle[0].toUpperCase() : '#';
        const g = groups.get(letter);
        if (g) g.push(artistOf(a));
        else groups.set(letter, [artistOf(a)]);
      }
      return { artists: { ignoredArticles: 'The A An', index: [...groups.entries()].map(([name, artist]) => ({ name, artist })) } };
    },
    getIndexes: (req, reply, u) => {
      const r = handlers.getArtists(req, reply, u) as { artists: Obj };
      return { indexes: { ...r.artists, lastModified: Date.now() } };
    },
    getArtist: (req, _p, u) => {
      const a = ensureType(u, param(req, 'id'), 'artist');
      const albums = allPages((offset) => getChildren(u, a.id, { sort: 'year', limit: 2000, offset }));
      return { artist: { ...artistOf(a), album: albums.map(albumOf) } };
    },
    getAlbum: (req, _p, u) => {
      const a = ensureType(u, param(req, 'id'), 'album');
      const songs = getChildren(u, a.id, { sort: 'index', limit: 2000 }).items;
      return { album: { ...albumOf(a), song: songsOf(songs) } };
    },
    getSong: (req, _p, u) => ({ song: songOf(ensureType(u, param(req, 'id'), 'track')) }),
    getMusicDirectory: (req, _p, u) => {
      const id = param(req, 'id');
      if (!id) throw new SubsonicError(10, 'Required parameter is missing: id');
      const lib = musicLibraries(u).find((l) => l.id === id);
      if (lib) {
        const artists = libraryArtists(u, lib.id);
        return { directory: { id, name: lib.name, child: artists.map((a) => ({ id: a.id, parent: id, isDir: true, title: a.title, artist: a.title, coverArt: a.id })) } };
      }
      let it: Item;
      try {
        it = getItem(u, id, false);
      } catch {
        throw new SubsonicError(70, 'The requested data was not found');
      }
      const kids = allPages((offset) => getChildren(u, id, { sort: it.type === 'album' ? 'index' : 'year', limit: 2000, offset }));
      const songs = songsOf(kids.filter((k) => k.type === 'track'));
      return { directory: { id, name: it.title, parent: it.parentId ?? it.libraryId ?? undefined, child: kids.map((k) => (k.type === 'track' ? songs.shift()! : { ...albumOf(k), title: k.title })) } };
    },
    getAlbumList2: (req, _p, u) => {
      const type = param(req, 'type') ?? 'newest';
      const size = toInt(param(req, 'size'), 10, 1, 500);
      const offset = toInt(param(req, 'offset'), 0, 0);
      const folder = param(req, 'musicFolderId');
      const libs = musicLibraries(u).filter((l) => !folder || l.id === folder);
      if (!libs.length) return { albumList2: {} };
      // The lists below page in SQL: their filter or order needs more than the album row (a filter after paging empties pages).
      const inLibs = `i.type = 'album' AND i.library_id IN (${libs.map(() => '?').join(',')})`;
      if (type === 'byYear') {
        // fromYear > toYear asks for newest first.
        const from = toInt(param(req, 'fromYear'), 0);
        const to = toInt(param(req, 'toYear'), 9999);
        const r = queryWhere(u, `${inLibs} AND i.year BETWEEN ? AND ?`, [...libs.map((l) => l.id), Math.min(from, to), Math.max(from, to)], 'year', from > to ? 'desc' : 'asc', size, offset);
        return { albumList2: { album: r.items.map(albumOf) } };
      }
      if (type === 'alphabeticalByArtist') {
        const items = selectItems(u, inLibs, libs.map((l) => l.id), `ORDER BY COALESCE(p.sort_title, '') ASC, i.sort_title ASC LIMIT ${size} OFFSET ${offset}`);
        return { albumList2: { album: items.map(albumOf) } };
      }
      if (type === 'recent' || type === 'frequent') {
        // Albums have no plays of their own: rank them by their tracks' (newest play, or plays added up). The
        // viewer's plays drive the join (CROSS JOIN), not every track in the library.
        const played = type === 'recent' ? 'ud.last_played_at IS NOT NULL' : 'ud.play_count > 0';
        const rank = type === 'recent' ? 'MAX(ud.last_played_at) DESC' : 'SUM(ud.play_count) DESC, MAX(ud.last_played_at) DESC';
        const ids = db.all<{ id: string }>(`SELECT t.parent_id id FROM user_data ud CROSS JOIN items t ON t.id = ud.item_id
          WHERE ud.user_id = ? AND ${played} AND t.type = 'track' AND t.parent_id IS NOT NULL AND t.library_id IN (${libs.map(() => '?').join(',')})
          GROUP BY t.parent_id ORDER BY ${rank} LIMIT ? OFFSET ?`, u.id, ...libs.map((l) => l.id), size, offset).map((r) => r.id);
        return { albumList2: { album: itemsByIds(u, ids).map(albumOf) } };
      }
      const sortMap: Record<string, [any, 'asc' | 'desc']> = {
        newest: ['addedAt', 'desc'], random: ['random', 'asc'],
        alphabeticalByName: ['title', 'asc'], highest: ['rating', 'desc'], starred: ['title', 'asc'], byGenre: ['title', 'asc'],
      };
      const [sort, order] = Object.hasOwn(sortMap, type) ? sortMap[type] : sortMap.newest;
      const q: Record<string, unknown> = { type: 'album', sort, order, limit: size, offset };
      if (libs.length === 1) q.libraryId = libs[0].id;
      if (type === 'starred') q.favorite = true;
      if (type === 'byGenre') q.genre = param(req, 'genre');
      const items = queryItems(u, q as any).items.filter((a) => libs.some((l) => l.id === a.libraryId));
      return { albumList2: { album: items.map(albumOf) } };
    },
    getRandomSongs: (req, _p, u) => {
      const size = Math.min(500, Number(param(req, 'size') ?? 10) || 10);
      const songs = queryItems(u, { type: 'track', sort: 'random', limit: size, genre: param(req, 'genre') }).items;
      return { randomSongs: { song: songsOf(songs) } };
    },
    getSimilarSongs: (req, _p, u) => ({ similarSongs: { song: songsOf(similar(u, param(req, 'id'), param(req, 'count'), ['track', 'album', 'artist'])) } }),
    getSimilarSongs2: (req, _p, u) => ({ similarSongs2: { song: songsOf(similar(u, param(req, 'id'), param(req, 'count'), ['artist'])) } }),
    getSongsByGenre: (req, _p, u) => {
      const songs = queryItems(u, { type: 'track', genre: param(req, 'genre'), limit: Math.min(500, Number(param(req, 'count') ?? 10) || 10), offset: Number(param(req, 'offset') ?? 0) || 0 }).items;
      return { songsByGenre: { song: songsOf(songs) } };
    },
    search3: (req, _p, u) => {
      const q = (param(req, 'query') ?? '').replace(/^"|"$/g, '').trim();
      // Each kind pages on its own (artistCount / artistOffset …); a count of 0 leaves that kind out.
      const pick = (type: 'artist' | 'album' | 'track', kind: string) => {
        const n = toInt(param(req, `${kind}Count`), 20, 0, 500);
        const offset = toInt(param(req, `${kind}Offset`), 0, 0);
        if (!n) return [];
        // An empty query lists everything (clients use this to sync the library).
        return q ? searchMusic(u, q, type, n, offset) : queryItems(u, { type, sort: 'title', limit: n, offset }).items;
      };
      return { searchResult3: { artist: pick('artist', 'artist').map(artistOf), album: pick('album', 'album').map(albumOf), song: songsOf(pick('track', 'song')) } };
    },
    getStarred2: (_r, _p, u) => {
      const fav = (type: string) => allPages((offset) => queryItems(u, { type, favorite: true, limit: 500, offset }));
      return { starred2: { artist: fav('artist').map(artistOf), album: fav('album').map(albumOf), song: songsOf(fav('track')) } };
    },
    star: (req, _p, u) => {
      for (const id of [...params(req, 'id'), ...params(req, 'albumId'), ...params(req, 'artistId')]) setFavorite(u, id, true);
      return {};
    },
    unstar: (req, _p, u) => {
      for (const id of [...params(req, 'id'), ...params(req, 'albumId'), ...params(req, 'artistId')]) setFavorite(u, id, false);
      return {};
    },
    scrobble: (req, _p, u) => {
      const submission = param(req, 'submission') !== 'false';
      const times = params(req, 'time').map(Number);
      params(req, 'id').forEach((id, i) => {
        try {
          const it = getItem(u, id, false);
          if (submission) {
            // The client decided the song counts as played; `time` (ms) is when it was listened to. Its history row
            // goes to stats, Your DJ and the scrobblers (playback.ts). A scrobble sent again for that play changes nothing.
            if (it.type === 'track' && !recordSubsonicPlay(u.id, id, times[i] > 0 ? times[i] : null, it.durationMs)) return;
            reportProgress(u, id, it.durationMs ?? 0, it.durationMs, 'stopped', { newPlay: true });
          } else {
            reportProgress(u, id, 1000, it.durationMs, 'playing');
            void dispatchNowPlaying(u.id, id);
          }
        } catch {
          /* ignore unknown ids */
        }
      });
      return {};
    },
    getPlaylists: (_r, _p, u) => {
      // Own playlists (made for you included), then the ones others shared with everyone (public).
      // Music playlists only: Subsonic apps play songs (podcast, audiobook and video playlists stay in the Vibe apps).
      const lists = [...listContainers(u, 'playlist', 'mine', 'music'), ...listContainers(u, 'playlist', 'made', 'music'), ...listContainers(u, 'playlist', 'shared', 'music')];
      const owners = ownerUsernames(lists.map((p) => p.id));
      return {
        playlists: { playlist: lists.map((p) => ({ id: p.id, name: p.title, owner: owners.get(p.id) ?? '', public: !!p.shared, songCount: p.childCount, duration: 0, created: p.addedAt, changed: p.addedAt, coverArt: p.id })) },
      };
    },
    getPlaylist: (req, _p, u) => {
      const p = ensureType(u, param(req, 'id'), 'playlist');
      const entries = allPages((offset) => getChildren(u, p.id, { limit: 2000, offset })).filter((i) => i.type === 'track');
      return { playlist: { id: p.id, name: p.title, owner: ownerUsernames([p.id]).get(p.id) ?? '', public: !!p.shared, songCount: entries.length, duration: entries.reduce((a, s) => a + (secs(s.durationMs) ?? 0), 0), created: p.addedAt, changed: p.addedAt, coverArt: p.id, entry: songsOf(entries) } };
    },
    createPlaylist: (req, reply, u) => {
      const existing = param(req, 'playlistId');
      const songs = params(req, 'songId');
      let id = existing;
      if (existing) {
        writablePlaylist(u, existing);
        assertPlaylistTakes(existing, songs);
        db.run('DELETE FROM collection_items WHERE collection_id = ?', existing);
        addToContainer(existing, songs, u);
      } else {
        id = createContainer('playlist', param(req, 'name') ?? 'New playlist', u.id, songs, undefined, u);
      }
      return handlers.getPlaylist({ ...req, query: { ...(req.query as Obj), id } } as FastifyRequest, reply, u);
    },
    updatePlaylist: (req, _p, u) => {
      const p = writablePlaylist(u, param(req, 'playlistId'));
      const name = param(req, 'name')?.trim().slice(0, 200);
      if (name) db.run('UPDATE items SET title = ? WHERE id = ?', name, p.id);
      const idx = params(req, 'songIndexToRemove').map(Number).sort((a, b) => b - a);
      if (idx.length) {
        const entries = allPages((offset) => getChildren(u, p.id, { limit: 2000, offset }));
        for (const i of idx) if (entries[i]) removeFromContainer(p.id, entries[i].id);
      }
      assertPlaylistTakes(p.id, params(req, 'songIdToAdd'));
      addToContainer(p.id, params(req, 'songIdToAdd'), u);
      return {};
    },
    deletePlaylist: (req, _p, u) => {
      const p = writablePlaylist(u, param(req, 'id'));
      deletePlaylistRow(p.id, u.id);
      return {};
    },
    getLyricsBySongId: async (req, _p, u) => {
      const s = ensureType(u, param(req, 'id'), 'track');
      const l = await getLyrics(s.id);
      return { lyricsList: { structuredLyrics: l ? [{ lang: 'xxx', synced: l.synced, displayArtist: s.grandparentTitle ?? undefined, displayTitle: s.title, line: l.lines.map((x) => ({ start: x.startMs ?? undefined, value: x.text })) }] : [] } };
    },
    getLyrics: async (req, _p, u) => {
      const title = param(req, 'title');
      const hit = title ? searchMusic(u, title, 'track', 50, 0).find((i) => !param(req, 'artist') || i.grandparentTitle === param(req, 'artist')) : undefined;
      const l = hit ? await getLyrics(hit.id) : null;
      return { lyrics: { artist: hit?.grandparentTitle ?? undefined, title: hit?.title, value: l ? l.lines.map((x) => x.text).join('\n') : '' } };
    },
    getNowPlaying: () => ({ nowPlaying: {} }),
    getScanStatus: (_r, _p, u) => {
      const a = accessClause(u);
      return { scanStatus: { scanning: false, count: db.get<{ n: number }>(`SELECT COUNT(*) n FROM items i WHERE i.type = 'track' AND ${a.sql}`, ...a.params)!.n } };
    },
  };

  // Binary endpoints
  const stream = async (req: FastifyRequest, reply: FastifyReply, u: User) => {
    if (!u.allowRemote && !u.isAdmin && req.ip && !isLocalAddress(req.ip)) throw new SubsonicError(50, 'Your account can only stream on the home network');
    const t = ensureType(u, param(req, 'id'), 'track');
    const m = db.get('SELECT * FROM media WHERE item_id = ? LIMIT 1', t.id);
    if (!m?.path || !(await fileExists(m.path))) throw new SubsonicError(70, 'File not found');
    const maxBitRate = Number(param(req, 'maxBitRate') ?? 0);
    const format = param(req, 'format');
    const needTranscode = (format && format !== 'raw' && format !== m.container) || (maxBitRate > 0 && (m.bitrate ?? 0) > maxBitRate);
    // Past the conversion limits the original file is sent, as for accounts that may not transcode (format and
    // maxBitRate are preferences in the Subsonic API).
    const mine = conversions.get(u.id) ?? 0;
    const busy = mine >= MAX_USER_CONVERSIONS || [...conversions.values()].reduce((a, n) => a + n, 0) >= MAX_CONVERSIONS;
    if (!needTranscode || !u.allowTranscode || busy) {
      const { sendFileRange } = await import('./playback.js');
      const ct: Record<string, string> = { mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac' };
      return sendFileRange(req, reply, m.path, ct[(m.container ?? '').toLowerCase()] ?? 'application/octet-stream');
    }
    const target = format === 'opus' ? 'opus' : 'mp3';
    const kbps = Math.max(32, Math.min(320, maxBitRate || 192));
    const args = ['-v', 'error', '-i', m.path, '-map', '0:a:0', '-vn', ...(target === 'opus' ? ['-c:a', 'libopus', '-b:a', `${kbps}k`, '-f', 'ogg'] : ['-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-f', 'mp3']), 'pipe:1'];
    const p = spawn(config.ffmpeg, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    conversions.set(u.id, mine + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const n = (conversions.get(u.id) ?? 1) - 1;
      if (n > 0) conversions.set(u.id, n);
      else conversions.delete(u.id);
    };
    p.on('error', () => {
      release();
      p.stdout.destroy();
    });
    p.on('close', release);
    req.raw.on('close', () => p.kill('SIGKILL'));
    reply.header('Content-Type', target === 'opus' ? 'audio/ogg' : 'audio/mpeg');
    return reply.send(p.stdout);
  };
  const coverArt = async (req: FastifyRequest, reply: FastifyReply, u: User) => {
    const id = param(req, 'id');
    if (!id) throw new SubsonicError(10, 'Required parameter is missing: id');
    let imgId: string | null = null;
    try {
      const it = getItem(u, id.replace(/^(al|ar|tr|pl)-/, ''), false);
      imgId = imageIdFromUrl(it.posterUrl ?? it.thumbUrl);
    } catch {
      /* fall through */
    }
    if (!imgId) throw new SubsonicError(70, 'Cover art not found');
    const img = await resolveImage(imgId, Number(param(req, 'size') ?? 0) || undefined);
    reply.type(img.mime).header('Cache-Control', 'public, max-age=604800');
    return fs.createReadStream(img.path);
  };

  const handle = async (req: FastifyRequest<{ Params: { method: string } }>, reply: FastifyReply) => {
    const method = req.params.method.replace(/\.view$/, '');
    try {
      const u = await authenticate(req);
      // download = keeping the file for offline use: the same "Allow downloads" switch as the web download.
      if (method === 'download' && !u.allowDownloads && !u.isAdmin) throw new SubsonicError(50, 'Downloads are not enabled for your account');
      // Playing outside the viewing schedule (parental.ts); keeping a file for offline use is not playing.
      if (method === 'stream' && !watchingAllowed(u)) throw new SubsonicError(50, outsideScheduleMessage(u));
      if (method === 'stream' || method === 'download') return await stream(req, reply, u);
      if (method === 'getCoverArt') return await coverArt(req, reply, u);
      // Own keys only: `constructor.view` must not call Object with the request.
      const h = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
      if (!h) throw new SubsonicError(0, `Method "${method}" is not supported by Vibe`);
      return send(req, reply, (await h(req, reply, u)) as Obj);
    } catch (e) {
      const code = e instanceof SubsonicError ? e.code : 0;
      if (!(e instanceof SubsonicError)) log.warn(`${method} failed: ${(e as Error).message}`);
      return send(req, reply, { error: { code, message: (e as Error).message } }, 'failed');
    }
  };
  // OpenSubsonic "formPost": accept urlencoded bodies.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    const out: Record<string, string | string[]> = {};
    for (const [k, v] of new URLSearchParams(String(body))) out[k] = k in out ? ([] as string[]).concat(out[k], v) : v;
    done(null, out);
  });
  app.get('/rest/:method', handle);
  app.post('/rest/:method', handle);
  void parseJson;
}
