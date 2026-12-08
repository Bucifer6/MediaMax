/**
 * Made for you, stored and refreshed. Each person's generated playlists (Daily Mix 1–4, Discover Weekly, On Repeat,
 * New on <server>, and the Christmas Mix in season) are ordinary playlist rows owned by them with `items.generated = <kind>`: private, read-only
 * (assertWritablePlaylist / assertNotGenerated) and replaced in place, so links, downloads and smart-download rules
 * keep pointing at the same id. Titles are stored in English and shown through translation keys (items.ts
 * generatedTitle); the overview ("A, B, C and more") is written in the owner's language.
 *
 * The hourly task (tasks.ts `made-for-you`) refreshes what is due for each active listener (a music play in the last
 * 60 days): Daily Mixes, On Repeat and Liked Songs every day, Discover Weekly on Mondays, New on <server> and New
 * releases (through `onFriday`) on Fridays — at the first run after 04:00 server time. A person's last run per step is
 * kept in the settings kv (`mfy:<userId>:<step>` = the schedule day, YYYY-MM-DD); New releases counts as done only once
 * the person's list was written, so a MusicBrainz failure is retried at the next hourly run. Lists use the
 * admin-enforced restrictions only (allowedTracks without the listener's own play-rules preset).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { GeneratedKind, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { config } from '../../config.js';
import { nowIso, parseJson, sortTitle } from '../../util/misc.js';
import { stableId } from '../../util/ids.js';
import { lowPriority } from '../../util/lowPriority.js';
import { logger } from '../../util/log.js';
import { getUser } from '../auth.js';
import { getBranding } from '../branding.js';
import { getKv, setKv } from '../settings.js';
import { registerImage, resolveImage } from '../images.js';
import { translator, userT } from '../translate.js';
import { allowedTracks } from './allowed.js';
import { getFeatureMap } from './featureMap.js';
import { listeningProfile, type ListeningProfile } from './profile.js';
import { dailyMixes, dayKey, christmasMix, discoverWeekly, newOnServer, onRepeat, playedTrackIds, type MadeForYouCtx } from './madeForYou.js';
import { rebuildLiked } from './liked.js';
import { refreshNewReleases } from './newReleases.js';

const log = logger('made-for-you');

const DAY = 86400000;
const MIX_COUNT = 4;
const OVERVIEW_ARTISTS = 3;
const COVER_SIZE = 300;
const MIX_COVER_DIR = () => path.join(config.imageCacheDir, 'mixes');

/* ------------------------------ publishing ------------------------------ */

/** The English title stored in `items.title` (clients show the translation key; see items.ts generatedTitle). */
function englishTitle(kind: GeneratedKind): string {
  const en = translator('en');
  const mix = /^daily-mix-(\d)$/.exec(kind);
  if (mix) return en('music.made.dailyMix', { n: mix[1] });
  if (kind === 'discover-weekly') return en('music.made.discoverWeekly');
  if (kind === 'on-repeat') return en('music.made.onRepeat');
  if (kind === 'christmas-mix') return en('music.made.christmasMix');
  return en('music.made.newOnServer', { server: getBranding().serverName });
}

/** "A, B, C and more" in the owner's language: the given artists, else the most frequent artists of the tracks. */
function overviewFor(userId: string, trackIds: string[], artistIds: string[] | undefined): string | null {
  let ids = artistIds?.filter(Boolean) ?? [];
  if (!ids.length) {
    const counts = new Map<string, number>();
    for (const r of db.iterate<{ a: string | null }>('SELECT i.grandparent_id a FROM json_each(?) j JOIN items i ON i.id = j.value ORDER BY j.key', JSON.stringify(trackIds))) {
      if (r.a) counts.set(r.a, (counts.get(r.a) ?? 0) + 1);
    }
    ids = [...counts].sort((x, y) => y[1] - x[1]).map(([a]) => a); // stable: ties keep first-appearance order
  }
  const names: string[] = [];
  for (const id of ids) {
    if (names.length >= OVERVIEW_ARTISTS) break;
    const name = db.get<{ title: string }>("SELECT title FROM items WHERE id = ? AND type = 'artist'", id)?.title;
    if (name && !names.includes(name)) names.push(name);
  }
  if (!names.length) return null;
  const prefs = parseJson<User['preferences'] | null>(db.get<{ preferences: string | null }>('SELECT preferences FROM users WHERE id = ?', userId)?.preferences, null);
  return userT(prefs ? { preferences: prefs } : null)('music.made.artists', { artists: names.join(', ') });
}

/** Daily Mix without a collage: the first of its artists with a picture; anything else: the first track's art. */
function fallbackPoster(kind: GeneratedKind, trackIds: string[], artistIds: string[] | undefined): string | null {
  if (kind.startsWith('daily-mix-')) {
    for (const a of artistIds ?? []) {
      const p = db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', a)?.poster;
      if (p) return p;
    }
  }
  return db.get<{ poster: string | null }>(
    `SELECT COALESCE(i.poster, al.poster, ar.poster) poster FROM json_each(?) j JOIN items i ON i.id = j.value
     LEFT JOIN items al ON al.id = i.parent_id LEFT JOIN items ar ON ar.id = i.grandparent_id
     WHERE COALESCE(i.poster, al.poster, ar.poster) IS NOT NULL ORDER BY j.key LIMIT 1`, JSON.stringify(trackIds.slice(0, 50)))?.poster ?? null;
}

/**
 * Store `trackIds` (in order) as the person's `kind` playlist: found by (owner, kind) or created, members replaced in
 * one transaction (a reader sees the old list or the new one, never an empty one), `generated_at`, title, overview
 * and poster refreshed. Tracks deleted since they were picked are skipped. An empty list (or one with nothing left)
 * removes the playlist. Returns the playlist id, or '' when there is none. `meta.cover`: a ready Daily Mix collage
 * (mixCover); without it the first artist's or track's art is used.
 */
export function publishGenerated(userId: string, kind: GeneratedKind, trackIds: string[], meta: { artistIds?: string[]; cover?: string | null } = {}): string {
  if (kind === 'liked') throw new Error('Liked Songs is kept by liked.ts, not published here');
  const old = db.get<{ id: string; poster: string | null }>("SELECT id, poster FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = ?", userId, kind);
  const ids = [...new Set(trackIds)];
  const title = englishTitle(kind);
  const overview = ids.length ? overviewFor(userId, ids, meta.artistIds) : null;
  const poster = ids.length ? meta.cover || fallbackPoster(kind, ids, meta.artistIds) : null;
  const now = nowIso();
  let kept = '';
  db.tx(() => {
    if (!ids.length) {
      if (old) db.run('DELETE FROM items WHERE id = ?', old.id);
      return;
    }
    const id = old?.id ?? `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!old) db.insert('items', { id, library_id: null, type: 'playlist', title, sort_title: sortTitle(title), added_at: now, updated_at: now, owner_id: userId, generated: kind, generated_at: now });
    db.run('DELETE FROM collection_items WHERE collection_id = ?', id);
    let sort = 0;
    for (const t of ids) {
      if (db.run('INSERT INTO collection_items (collection_id, item_id, sort) SELECT ?, id, ? FROM items WHERE id = ?', id, sort + 1, t).changes) sort++;
    }
    if (!sort) {
      db.run('DELETE FROM items WHERE id = ?', id);
      return;
    }
    // shared = 0: a generated playlist is never shared, whatever an old row says.
    db.run('UPDATE items SET title = ?, sort_title = ?, overview = ?, poster = ?, shared = 0, generated_at = ?, updated_at = ? WHERE id = ?',
      title, sortTitle(title), overview, poster, now, now, id);
    kept = id;
  });
  if (old?.poster && old.poster !== (kept ? poster : null)) dropUnusedCover(old.poster);
  return kept;
}

/* ------------------------------ Daily Mix cover ------------------------------ */

/**
 * A 2×2 collage of the first four of `artistIds` with a picture (registered as an image; made once per set of
 * pictures and reused), or null when fewer than four have one or ffmpeg fails.
 */
export async function mixCover(artistIds: string[]): Promise<string | null> {
  const posters: string[] = [];
  for (const a of artistIds) {
    const p = db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', a)?.poster;
    if (p && !posters.includes(p)) posters.push(p);
    if (posters.length === 4) break;
  }
  if (posters.length < 4) return null;
  const dest = path.join(MIX_COVER_DIR(), `${stableId('mix-cover', ...posters)}.jpg`);
  if (!fs.existsSync(dest)) {
    try {
      const files: string[] = [];
      for (const p of posters) files.push((await resolveImage(p)).path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const part = dest.replace(/\.jpg$/, '.part.jpg');
      await collage(files, part);
      fs.renameSync(part, dest);
    } catch (e) {
      log.debug('Daily Mix cover failed', e);
      return null;
    }
  }
  return registerImage(dest);
}

function collage(files: string[], dest: string): Promise<void> {
  const s = COVER_SIZE;
  const scaled = files.map((_, i) => `[${i}:v]scale=${s}:${s}:force_original_aspect_ratio=increase,crop=${s}:${s},setsar=1,format=yuvj420p[v${i}]`);
  const filter = `${scaled.join(';')};[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]`;
  const args = ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-q:v', '3', dest];
  return new Promise((resolve, reject) => {
    const p = lowPriority(spawn(config.ffmpeg, args));
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 && fs.existsSync(dest) ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

/** A replaced collage nothing shows any more (a copy of the playlist may still use it) is deleted with its image row. */
function dropUnusedCover(imageId: string): void {
  const src = db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', imageId)?.source;
  if (!src || !src.startsWith(MIX_COVER_DIR() + path.sep)) return;
  if (db.get("SELECT 1 FROM items WHERE type = 'playlist' AND poster = ? LIMIT 1", imageId)) return;
  fs.rmSync(src, { force: true });
  db.run('DELETE FROM images WHERE id = ?', imageId);
}

/* ------------------------------ schedule ------------------------------ */

export type MadeForYouStep = 'daily-mix' | 'on-repeat' | 'liked' | 'discover-weekly' | 'new-on-server' | 'new-releases' | 'christmas-mix';

/** weekday: null = every day, else 0 (Sunday) … 6; a missed day is caught up at the next run. */
const STEPS: { step: MadeForYouStep; weekday: number | null }[] = [
  { step: 'liked', weekday: null },
  { step: 'on-repeat', weekday: null },
  { step: 'daily-mix', weekday: null },
  { step: 'christmas-mix', weekday: null }, // published in season only; out of season the empty list removes it
  { step: 'discover-weekly', weekday: 1 },
  { step: 'new-on-server', weekday: 5 },
  { step: 'new-releases', weekday: 5 }, // run for everyone at once after the pass (onFriday), marked done per person
];
const DAY_STARTS_AT_HOUR = 4;
const ACTIVE_DAYS = 60;

const kvKey = (userId: string, step: MadeForYouStep) => `mfy:${userId}:${step}`;

/** The schedule day (server local time): a day starts at 04:00, so 02:00 on Friday still counts as Thursday. */
function scheduleDay(now: number): Date {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getHours() < DAY_STARTS_AT_HOUR ? 1 : 0), 12);
}

/** Steps due for this person: never done, or not done since the latest scheduled day (today, last Monday/Friday). */
export function dueSteps(userId: string, now: number = Date.now()): MadeForYouStep[] {
  const today = scheduleDay(now);
  return STEPS.filter(({ step, weekday }) => {
    const since = weekday === null ? today : new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() - weekday + 7) % 7), 12);
    const last = getKv<string | null>(kvKey(userId, step), null);
    return !last || last < dayKey(since.getTime());
  }).map((s) => s.step);
}

/** Enabled people with a music play in the last 60 days. */
export function activeUserIds(now: number = Date.now()): string[] {
  return db.all<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.disabled = 0 AND EXISTS (SELECT 1 FROM play_history p JOIN items i ON i.id = p.item_id
       WHERE p.user_id = u.id AND i.type = 'track' AND p.started_at >= ?) ORDER BY u.id`, new Date(now - ACTIVE_DAYS * DAY).toISOString()).map((r) => r.id);
}

/**
 * The New releases step, for everyone it is due for in this pass (MusicBrainz; never throws — a failure keeps the
 * previous lists). Returns the people whose list was written.
 */
export async function onFriday(userIds: string[], progress: (p: number) => void = () => {}): Promise<string[]> {
  return refreshNewReleases(userIds, progress);
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

/** Refresh whatever is due for one person. Returns whether their New releases step is due (run by the caller). */
async function refreshUser(userId: string, now: number): Promise<boolean> {
  const steps = dueSteps(userId, now);
  if (!steps.length) return false;
  const exists = () => !!db.get('SELECT 1 FROM users WHERE id = ?', userId);
  if (!exists()) return false; // deleted since the pass started: nothing to do, and not a failure
  const user = getUser(userId);
  const day = dayKey(scheduleDay(now).getTime());
  let profile: ListeningProfile | null = null;
  let played: Set<string> | null = null;
  // Fresh per step (the steps yield in between and the map may change); the allowed set is cached, the profile and
  // the played set are computed once.
  const gen = (): { p: ListeningProfile; ctx: MadeForYouCtx } => {
    const allowed = allowedTracks(user); // enforced rules only — never the listener's own preset
    played ??= playedTrackIds(userId);
    profile ??= listeningProfile(userId, now);
    return { p: profile, ctx: { user, allowed, map: getFeatureMap(), now, played } };
  };
  let friday = false;
  for (const step of steps) {
    if (!exists()) return false; // deleted while we yielded: write nothing more for them
    if (step === 'new-releases') {
      friday = true; // marked done by refreshMadeForYou once the list is written
      continue;
    }
    if (step === 'liked') rebuildLiked(userId);
    else if (step === 'on-repeat') {
      const { p, ctx } = gen();
      publishGenerated(userId, 'on-repeat', onRepeat(p, ctx), {});
    } else if (step === 'daily-mix') {
      const { p, ctx } = gen();
      const mixes = dailyMixes(p, ctx);
      for (let n = 1; n <= MIX_COUNT; n++) {
        const m = mixes[n - 1];
        const cover = m ? await mixCover(m.artistIds) : null;
        publishGenerated(userId, `daily-mix-${n}` as GeneratedKind, m?.trackIds ?? [], { artistIds: m?.artistIds, cover });
      }
    } else if (step === 'christmas-mix') {
      const { p, ctx } = gen();
      publishGenerated(userId, 'christmas-mix', christmasMix(p, ctx), {});
    } else if (step === 'discover-weekly') {
      const { p, ctx } = gen();
      const current = db.get<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = 'discover-weekly'", userId)?.id;
      const lastWeek = current ? db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ?', current).map((r) => r.item_id) : [];
      publishGenerated(userId, 'discover-weekly', discoverWeekly(p, ctx, lastWeek), {});
    } else {
      const { p, ctx } = gen();
      publishGenerated(userId, 'new-on-server', newOnServer(p, ctx), {});
    }
    if (!exists()) return false; // deleted during the step: leave no schedule key behind
    setKv(kvKey(userId, step), day);
    await yieldNow();
  }
  return friday;
}

/**
 * The `made-for-you` task: every active person, one at a time, yielding between steps. One person's failure is
 * logged and the others still run; the task then reports the failure.
 */
export async function refreshMadeForYou(progress: (p: number) => void = () => {}, now: number = Date.now()): Promise<void> {
  const users = activeUserIds(now);
  const friday: string[] = [];
  let failed = 0;
  for (let i = 0; i < users.length; i++) {
    try {
      if (await refreshUser(users[i], now)) friday.push(users[i]);
    } catch (e) {
      failed++;
      log.error(`Made for you failed for user ${users[i]}`, e);
    }
    progress(Math.round(((i + 1) / users.length) * 90));
    await yieldNow();
  }
  if (friday.length) {
    try {
      const day = dayKey(scheduleDay(now).getTime());
      for (const u of await onFriday(friday, (p) => progress(90 + Math.round(Math.min(100, Math.max(0, p)) / 10)))) setKv(kvKey(u, 'new-releases'), day);
    } catch (e) {
      failed++;
      log.error('Made for you: the Friday step failed', e);
    }
  }
  progress(100);
  if (failed) throw new Error(`Made for you failed for ${failed} step(s); see the server log`);
}
