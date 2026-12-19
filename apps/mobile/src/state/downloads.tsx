/**
 * Offline downloads (phones only, when the server enables downloads and the
 * user has `allowDownloads`). Files come from GET /stream/download/:itemId and
 * are stored under Documents/downloads/<serverId>/<userId>/.
 *
 * Downloads belong to the user or profile who made them (downloadScope.ts): another profile on the same device does
 * not see, play, plan or delete them, and offline progress is only sent with its owner's token.
 *
 * Quality: `original` is the untouched file; 1080p/720p/480p are converted by
 * the server on the fly (fragmented H.264/AAC MP4, or .m4a for audio) and have
 * no Content-Length, so their progress is shown as bytes downloaded only. On
 * iOS, originals in containers AVPlayer can't open (MKV, AVI, TS…) are fetched
 * as 1080p automatically so they play offline.
 *
 * Smart downloads (decisions in smartDownloads.ts): per-show rules stored on the
 * server ("keep the next N unwatched episodes", "delete watched after 24 h"),
 * Wi-Fi only / charging conditions, a storage limit with oldest-watched-first
 * eviction, pause / resume all, and offline progress + watched sync both ways.
 *
 * When it runs: while the app is open — on sign-in, when the app comes to the
 * foreground, when the network or charging state changes, and every 15 minutes.
 * There is no background task: iOS only grants background fetch opportunistically
 * (minutes to hours apart, never guaranteed), so a rule's new episodes arrive the
 * next time the app is opened on Wi-Fi. A transfer that has started keeps going
 * on iOS while the app is suspended (background URL session), but its completion
 * is only recorded when the app runs again.
 */
import { reportProblem } from '@/utils/problemReports';
import { Directory, File, Paths, type DownloadTask } from 'expo-file-system';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { getJSON, setJSON } from '@/api/storage';
import type { DownloadQuality, DownloadRule, Item, OfflineSyncEntry, TrickplayInfo } from '@/api/types';
import { isAudioItem } from '@/utils/library';
import type { MediaMaxClient } from '@/api/client';
import { localArtwork, rebaseDownloadRecord, resolveDownloadUri, saveCover, validAudioFile } from './localAudio';
import { getConditions, onConditionsChange } from '@/utils/connectivity';
import { useSession } from './session';
import { on } from '@/utils/events';
import { afterSync, belongsTo, claimerFor, claimUnowned, claimUnownedSync, legacyGone, ownedBy, ownerOf, queueSync, recordKey, sameOwner, serverUsage, syncBatch, toWire, type Owner, type QueuedSync } from './downloadScope';
import {
  DEFAULT_SMART_SETTINGS,
  canTransfer,
  localCleanup,
  mergeServerState,
  smartActions,
  type Conditions,
  type SmartSettings,
  type WaitingFor,
} from './smartDownloads';
import { t as tr } from '@/i18n';

export type DownloadState = 'queued' | 'downloading' | 'done' | 'error';

export const DOWNLOAD_QUALITIES: { key: DownloadQuality; label: string; description: string }[] = [
  { key: 'original', get label() { return tr('web.abr.original'); }, get description() { return tr('app.downloads.theUntouchedFileBest'); } },
  { key: '1080p', label: '1080p', get description() { return tr('app.downloads.convertedToH264'); } },
  { key: '720p', label: '720p', get description() { return tr('app.downloads.convertedToH2642'); } },
  { key: '480p', label: '480p', get description() { return tr('app.downloads.convertedToH2643'); } },
];

export const qualityLabel = (q: DownloadQuality | undefined) => DOWNLOAD_QUALITIES.find((x) => x.key === (q ?? 'original'))?.label ?? tr('web.abr.original');

export interface DownloadRecord {
  id: string;
  serverId: string;
  /** The user (or profile) who downloaded it: only they see, play and delete it. Missing on records from before
   *  downloads were per user until the first user signed in on that server claims them (downloadScope.ts). */
  userId?: string | null;
  /** Claimed by the upgrade migration (made before downloads were per user): never deleted as "gone", only hidden. */
  legacy?: boolean;
  /** Hidden: a legacy download the server says its owner can no longer see (kept on disk; shown again if it comes back). */
  hidden?: boolean;
  item: Item;
  state: DownloadState;
  progress: number;
  bytes: number;
  /** 0 when unknown (converted downloads have no Content-Length). */
  total: number;
  /** Quality requested from the server; missing on records made before quality existed. */
  quality?: DownloadQuality;
  fileUri: string | null;
  posterUri: string | null;
  backdropUri: string | null;
  error?: string;
  createdAt: string;
  /** Offline resume position; synced to the server when back online. */
  positionMs: number;
  pendingSync?: boolean;
  /** Scrub-preview sprite sheets saved with the video (sheets are local file URIs). */
  trickplay?: TrickplayInfo | null;
  /** Watched (here or on another device, per the server) and when: drives auto-delete and storage eviction. */
  watched?: boolean;
  watchedAt?: string | null;
  /** Smart-download rule that fetched it. */
  ruleId?: string | null;
}

interface DownloadsValue {
  supported: boolean;
  /** True once persisted download records have hydrated from storage. */
  ready: boolean;
  records: DownloadRecord[];
  get: (itemId: string) => DownloadRecord | undefined;
  /** Verify just before use, not on every progress tick or for the entire library at launch. */
  getAudio: (itemId: string) => DownloadRecord | undefined;
  /** Verify a downloaded video exists on disk (rebasing its Documents URI on demand if iOS moved containers). */
  getVideo: (itemId: string) => DownloadRecord | undefined;
  /** Queue downloads. `quality` defaults to the user's default download quality. */
  download: (item: Item | Item[], quality?: DownloadQuality, ruleId?: string | null) => Promise<void>;
  /** Every episode of a show (all seasons). */
  downloadShow: (showId: string, quality?: DownloadQuality) => Promise<void>;
  cancel: (itemId: string) => void;
  remove: (itemId: string) => void;
  removeItems: (itemIds: string[]) => void;
  /** Store looked-up libraries (item id → library id) on the active user's downloads that had none (older downloads). */
  setLibraryIds: (found: Record<string, string>) => void;
  artwork: (item?: Item | null) => string | null;
  retry: (itemId: string) => void;
  updateLocalPosition: (itemId: string, positionMs: number) => void;
  /** Mark a download watched / unwatched (works offline; synced later). */
  setWatched: (itemId: string, watched: boolean) => void;
  totalBytes: number;
  /** What removing a saved server would delete here (every user's downloads for it, unsent offline changes). */
  serverUsage: (serverId: string) => { count: number; bytes: number; unsent: boolean };
  defaultQuality: DownloadQuality;
  setDefaultQuality: (q: DownloadQuality) => void;
  /* smart downloads */
  smart: SmartSettings;
  /** Change settings; Wi-Fi / charging / delete-after changes also apply to this device's show rules. */
  setSmart: (patch: Partial<SmartSettings>) => void;
  pauseAll: () => void;
  resumeAll: () => void;
  /** This device's show rules (cached for offline use). */
  rules: DownloadRule[];
  ruleFor: (showId: string) => DownloadRule | undefined;
  /** Keep the next `keepCount` unwatched episodes of a show; null removes the rule. */
  setRule: (show: Pick<Item, 'id'>, keepCount: number | null) => Promise<void>;
  /** Re-evaluate rules now (fetch plan, sync offline changes). */
  refreshSmart: () => Promise<void>;
  /** Why queued downloads are not moving, if they aren't. */
  waitingFor: WaitingFor | null;
  conditions: Conditions;
}

const KEY = 'mediamax.downloads';
const QUALITY_KEY = 'mediamax.downloads.quality';
const SMART_KEY = 'mediamax.downloads.smart';
/** Offline changes waiting to be sent, of every user (entries carry their server + user; see downloadScope.ts). */
const SYNC_KEY = 'mediamax.downloads.sync';
/** Cached show rules of one user on one server (for offline cleanup). */
const RULES_KEY = (serverId: string, userId: string) => `mediamax.downloads.rules.${serverId}.${userId}`;
const SMART_INTERVAL_MS = 15 * 60 * 1000;

/** Containers AVPlayer can play from a local file (FLAC, WAV, AIFF and CAF too: lossless songs were converted needlessly). */
const IOS_PLAYABLE = new Set(['mp4', 'm4v', 'mov', 'm4a', 'mp3', 'aac', 'flac', 'wav', 'aif', 'aiff', 'caf']);

function containersOf(item: Item): string[] {
  return (item.media?.[0]?.container ?? '')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);
}

/** The quality actually requested for `item` on this platform. */
export function effectiveQuality(item: Item, requested: DownloadQuality): DownloadQuality {
  if (requested !== 'original' || Platform.OS !== 'ios') return requested;
  const cs = containersOf(item);
  if (!cs.length) return requested;
  return cs.some((c) => IOS_PLAYABLE.has(c)) ? requested : '1080p';
}

const isConverted = (r: Pick<DownloadRecord, 'quality'>) => !!r.quality && r.quality !== 'original';
const Ctx = createContext<DownloadsValue | null>(null);

function extFor(item: Item, quality: DownloadQuality = 'original'): string {
  if (quality !== 'original') return isAudioItem(item.type) ? 'm4a' : 'mp4';
  const c = containersOf(item)[0];
  if (c && /^[a-z0-9]{2,5}$/.test(c)) return c === 'matroska' ? 'mkv' : c;
  if (isAudioItem(item.type)) return 'mp3';
  return 'mp4';
}

/** A path segment (server/user/item id) safe for filesystem paths. */
const safeSegment = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_') || '_';

/** Downloads/<serverId>/<userId>/ (records made before downloads were per user live directly in the server folder). */
function dirFor(serverId: string, userId?: string | null): Directory {
  const safeSrv = safeSegment(serverId);
  const dir = userId ? new Directory(Paths.document, 'downloads', safeSrv, safeSegment(userId)) : new Directory(Paths.document, 'downloads', safeSrv);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** Where a record's media is written while it transfers (fileUri is only set once it completes). */
const transferFile = (r: Pick<DownloadRecord, 'id' | 'serverId' | 'userId' | 'item' | 'quality'>) => new File(dirFor(r.serverId, r.userId), `${safeSegment(r.id)}.${extFor(r.item, r.quality ?? 'original')}`);

const deleteQuietly = (f: File) => {
  try {
    if (f.exists) f.delete();
  } catch {
    /* ignore */
  }
};

const deleteFiles = (r: DownloadRecord) => {
  // A cancelled or failed transfer leaves a partial file at its destination.
  if (!r.fileUri) deleteQuietly(transferFile(r));
  for (const uri of [r.fileUri, r.posterUri, r.backdropUri, ...(r.trickplay?.sheets ?? [])]) {
    if (!uri) continue;
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      /* ignore */
    }
  }
};

async function saveArtwork(api: MediaMaxClient, dir: Directory, name: string, path: string | null) {
  const url = api.image(path, 600);
  if (!url) return null;
  const file = new File(dir, name);
  try {
    if (file.exists) file.delete();
    const out = await File.downloadFileAsync(url, file, { headers: { ...api.headersFor(url), Accept: 'image/*' } });
    if (out.size > 0) return out.uri;
  } catch {
    // Artwork is optional. A partial image must not mask the next candidate.
  }
  deleteQuietly(file);
  return null;
}

export function DownloadsProvider({ children }: { children: React.ReactNode }) {
  const { api, server, status, user } = useSession();
  const supported = !Platform.isTV && Platform.OS !== 'web';
  /** Downloads are per user / profile on a server: only the owner's are shown, played, planned, synced and deleted. */
  const owner = useMemo(() => ownerOf(server?.id, user?.id), [server?.id, user?.id]);
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const [records, setRecords] = useState<DownloadRecord[]>([]);
  const [defaultQuality, setDefaultQualityState] = useState<DownloadQuality>('original');
  const [smart, setSmartState] = useState<SmartSettings>(DEFAULT_SMART_SETTINGS);
  const [rules, setRules] = useState<DownloadRule[]>([]);
  const [conditions, setConditions] = useState<Conditions>({ online: true, wifi: false, charging: false });
  const [smartWaiting, setSmartWaiting] = useState<WaitingFor | null>(null);
  const recordsRef = useRef<DownloadRecord[]>([]);
  recordsRef.current = records;
  const smartRef = useRef(smart);
  smartRef.current = smart;
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  /** The rules in memory came from a server plan for the current owner (newer than the cached copy). */
  const rulesFresh = useRef(false);
  const condRef = useRef(conditions);
  condRef.current = conditions;
  const syncQueue = useRef<QueuedSync[]>([]);
  /** Transfers by record key (recordKey: server + user + item). */
  const tasks = useRef(new Map<string, DownloadTask>());
  /** Transfers paused mid-way (pause all, Wi-Fi lost): resumed where they stopped. */
  const pausedTasks = useRef(new Map<string, DownloadTask>());
  /** Transfers cancelled because the token changed (profile switch, sign-in again): back to the queue, not an error. */
  const requeue = useRef(new Set<string>());
  const running = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [syncLoaded, setSyncLoaded] = useState(false);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const smartBusy = useRef(false);

  useEffect(() => {
    if (!supported) return;
    getJSON<DownloadRecord[]>(KEY, []).then((list) => {
      // Anything mid-flight when the app died goes back to the queue. Rebase every done record (video + audio)
      // because iOS moves the app's Documents container UUID across updates.
      let changed = false;
      const hydrated = list.map((r) => {
        if (r.state === 'downloading') {
          changed = true;
          return { ...r, state: 'queued' as const };
        }
        const rebased = rebaseDownloadRecord(r, Paths.document.uri);
        if (rebased !== r) changed = true;
        return rebased;
      });
      setRecords(hydrated);
      if (changed) void setJSON(KEY, hydrated);
      setReady(true);
    });
    getJSON<DownloadQuality>(QUALITY_KEY, 'original').then((q) => setDefaultQualityState(DOWNLOAD_QUALITIES.some((x) => x.key === q) ? q : 'original'));
    getJSON<Partial<SmartSettings>>(SMART_KEY, {}).then((s) => setSmartState({ ...DEFAULT_SMART_SETTINGS, ...s }));
    getJSON<QueuedSync[]>(SYNC_KEY, []).then((q) => {
      syncQueue.current = [...q, ...syncQueue.current];
      setSyncLoaded(true);
    });
    void getConditions().then(setConditions);
    return onConditionsChange(() => void getConditions().then(setConditions));
  }, [supported]);

  const persist = useCallback((list: DownloadRecord[], flush = false) => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (flush) void setJSON(KEY, list);
    else saveTimer.current = setTimeout(() => void setJSON(KEY, list), 400);
  }, []);

  // First run after downloads became per user: that server's old downloads and queued offline changes go to the account
  // owner — claimed only while an unrestricted user or profile of the account is signed in, never by a Kids or
  // rating-limited profile (it would see the parent's downloads, and its plan would delete them as "gone").
  const claimer = useMemo(() => claimerFor(user, server?.id), [user, server?.id]);
  const claimerKey = claimer ? `${claimer.serverId}|${claimer.userId}` : null;
  useEffect(() => {
    if (!supported || !ready || !claimer) return;
    setRecords((prev) => {
      const next = claimUnowned(prev, claimer);
      if (!next) return prev;
      const rebased = next.map((r) => rebaseDownloadRecord(r, Paths.document.uri));
      persist(rebased, true);
      return rebased;
    });
  }, [supported, ready, claimerKey, persist]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!supported || !ready || !syncLoaded || !claimer) return;
    const next = claimUnownedSync(syncQueue.current, recordsRef.current, claimer);
    if (next) {
      syncQueue.current = next;
      void setJSON(SYNC_KEY, next);
    }
  }, [supported, ready, syncLoaded, claimerKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show rules of the active user (cached for offline use); another user or server starts from their own cache.
  useEffect(() => {
    rulesFresh.current = false;
    setRules([]);
    if (!supported || !owner) return;
    let alive = true;
    void getJSON<DownloadRule[]>(RULES_KEY(owner.serverId, owner.userId), []).then((r) => {
      if (alive && !rulesFresh.current) setRules(r);
    });
    return () => {
      alive = false;
    };
  }, [supported, owner]);

  // The token changed (profile switch, signed out, signed in again): transfers set up with the old token would fail
  // with 401 — paused ones start again from scratch, a running one goes back to the queue.
  const token = api?.token ?? null;
  /** The token of the current render (read by pump, which may run from a timer set before a switch). */
  const liveToken = useRef(token);
  liveToken.current = token;
  const pumpRef = useRef<() => Promise<void>>(async () => undefined);
  const tokenSeen = useRef<string | null>(token);
  useEffect(() => {
    if (tokenSeen.current === token) return;
    tokenSeen.current = token;
    for (const t of pausedTasks.current.values()) {
      try {
        t.cancel();
      } catch {
        /* ignore */
      }
    }
    pausedTasks.current.clear();
    const key = running.current;
    if (key) {
      requeue.current.add(key);
      try {
        tasks.current.get(key)?.cancel();
      } catch {
        /* ignore */
      }
    }
  }, [token]);

  const setDefaultQuality = useCallback((q: DownloadQuality) => {
    setDefaultQualityState(q);
    void setJSON(QUALITY_KEY, q);
  }, []);

  const setSmart = useCallback((patch: Partial<SmartSettings>) => {
    setSmartState((prev) => {
      const next = { ...prev, ...patch };
      void setJSON(SMART_KEY, next);
      return next;
    });
    // Rule conditions follow the device settings.
    if (api && (patch.wifiOnly !== undefined || patch.chargingOnly !== undefined || patch.deleteWatchedAfterHours !== undefined)) {
      const rulePatch = {
        ...(patch.wifiOnly !== undefined ? { wifiOnly: patch.wifiOnly } : {}),
        ...(patch.chargingOnly !== undefined ? { chargingOnly: patch.chargingOnly } : {}),
        ...(patch.deleteWatchedAfterHours !== undefined ? { deleteWatchedAfterHours: patch.deleteWatchedAfterHours } : {}),
      };
      void Promise.all(rulesRef.current.map((r) => api.putDownloadRule(r.showId, { keepCount: r.keepCount, deleteWatchedAfterHours: r.deleteWatchedAfterHours, wifiOnly: r.wifiOnly, chargingOnly: r.chargingOnly, quality: r.quality, ...rulePatch })))
        .then((updated) => setRules((prev) => prev.map((r) => updated.find((u) => u.id === r.id) ?? r)))
        .catch(() => undefined);
    }
  }, [api]);

  /** Patch one record (by recordKey). */
  const update = useCallback(
    (key: string, patch: Partial<DownloadRecord> | ((r: DownloadRecord) => Partial<DownloadRecord>)) => {
      const flush = typeof patch !== 'function' && (patch.state === 'done' || patch.state === 'error' || patch.fileUri !== undefined);
      setRecords((prev) => {
        const next = prev.map((r) => (recordKey(r) === key ? { ...r, ...(typeof patch === 'function' ? patch(r) : patch) } : r));
        persist(next, flush);
        return next;
      });
    },
    [persist],
  );

  const setLibraryIds = useCallback(
    (found: Record<string, string>) => {
      const own = ownerRef.current;
      if (!own) return;
      setRecords((prev) => {
        let changed = false;
        const next = prev.map((r) => {
          const libraryId = found[r.id];
          if (!libraryId || r.item.libraryId || !belongsTo(r, own)) return r;
          changed = true;
          return { ...r, item: { ...r.item, libraryId } };
        });
        if (!changed) return prev;
        persist(next);
        return next;
      });
    },
    [persist],
  );

  /** The active user's record for an item. */
  const mineOf = useCallback((itemId: string) => recordsRef.current.find((r) => r.id === itemId && belongsTo(r, ownerRef.current)), []);

  const pushSync = useCallback((e: OfflineSyncEntry, own: Owner) => {
    syncQueue.current = queueSync(syncQueue.current, { ...e, serverId: own.serverId, userId: own.userId });
    void setJSON(SYNC_KEY, syncQueue.current);
  }, []);

  const ruleOf = (r: Pick<DownloadRecord, 'ruleId'>) => (r.ruleId ? rulesRef.current.find((x) => x.id === r.ruleId) : undefined);

  // Check existing covers in small batches, outside render and playback. Repair missing
  // images without touching the audio file or bypassing download preferences.
  useEffect(() => {
    if (!ready || !owner || status !== 'signed-in' || !api?.token || !canTransfer(smart, conditions, undefined).ok) return;
    let stopped = false;
    const repair = async () => {
      let checked = 0;
      const exists = (uri: string | null) => {
        try { return !!uri && validAudioFile(new File(uri), 0); } catch { return false; }
      };
      for (const r of ownedBy(recordsRef.current, owner)) {
        if (r.hidden || r.state !== 'done' || r.item.type !== 'track') continue;
        if (++checked % 15 === 0) await new Promise((resolve) => setTimeout(resolve, 16));
        if (stopped || !sameOwner(ownerRef.current, owner) || liveToken.current !== api.token) return;
        if (exists(r.posterUri)) continue;
        const key = recordKey(r);
        if (exists(r.backdropUri)) {
          if (r.posterUri) update(key, { posterUri: null });
          continue;
        }
        if (mineOf(r.id) !== r || !canTransfer(smart, conditions, ruleOf(r)).ok) continue;
        const save = (path: string) => saveArtwork(api, dirFor(r.serverId, r.userId), `${safeSegment(r.id)}.poster.jpg`, path);
        let posterUri = await saveCover(r.item, save);
        if (!posterUri && !stopped && mineOf(r.id) === r && liveToken.current === api.token) {
          // A rescan can replace image IDs or supply a previously missing album cover.
          const fresh = await api.item(r.id).catch(() => null);
          if (fresh && !stopped && (fresh.posterUrl !== r.item.posterUrl || fresh.thumbUrl !== r.item.thumbUrl || fresh.backdropUrl !== r.item.backdropUrl)) {
            posterUri = await saveCover(fresh, save);
          }
        }
        if (!recordsRef.current.some((x) => recordKey(x) === key)) {
          if (posterUri) deleteQuietly(new File(posterUri));
        } else if (posterUri || localArtwork(r)) {
          update(key, { posterUri, backdropUri: null });
        }
      }
    };
    void repair().catch(() => undefined);
    return () => { stopped = true; };
  }, [ready, owner, status, api, smart, conditions, mineOf, update]);

  // Sequential worker: only the active user's downloads transfer (with their own token).
  const pump = useCallback(async () => {
    const own = ownerRef.current;
    // A stale pump (scheduled before a profile switch) must not start the new user's download with the old token.
    if (running.current || !api?.token || api.token !== liveToken.current || !server || !own) return;
    // First queued download allowed to transfer now (global Wi-Fi only / pause, its rule's own conditions).
    const queuedRecord = recordsRef.current.find((r) => r.state === 'queued' && !r.hidden && belongsTo(r, own) && canTransfer(smartRef.current, condRef.current, ruleOf(r)).ok);
    if (!queuedRecord) return;
    let nextRec = queuedRecord;
    const id = nextRec.id;
    const key = recordKey(nextRec);
    const current = () => recordsRef.current.find((r) => recordKey(r) === key);
    running.current = key;
    try {
      update(key, { state: 'downloading', error: undefined });
      // Queue the whole playlist at once. Resolve each song's container only as it
      // reaches the worker, so Downloads can show or remove it immediately.
      if (nextRec.item.type === 'track' && !nextRec.item.media && !pausedTasks.current.has(key)) {
        const item = await api.item(id).catch(() => nextRec.item);
        if (!current() || current()?.state === 'error') return;
        if (api.token !== liveToken.current || !sameOwner(ownerRef.current, own) || requeue.current.has(key)) {
          update(key, { state: 'queued' });
          return;
        }
        const quality = effectiveQuality(item, nextRec.quality ?? 'original');
        nextRec = { ...nextRec, item, quality };
        update(key, { item, quality });
      }
      const dir = dirFor(nextRec.serverId, nextRec.userId);
      const quality = nextRec.quality ?? 'original';
      const converted = isConverted(nextRec);
      const dest = transferFile(nextRec);
      let task = pausedTasks.current.get(key);
      pausedTasks.current.delete(key);
      if (!task) {
        if (dest.exists) dest.delete();
        // Artwork for offline browsing.
        const safeId = safeSegment(id);
        const poster = (path: string | null) => saveArtwork(api, dir, `${safeId}.poster.jpg`, path);
        const [posterUri, backdropUri] = isAudioItem(nextRec.item.type)
          ? [await saveCover(nextRec.item, poster), null]
          : await Promise.all([
              poster(nextRec.item.posterUrl ?? nextRec.item.thumbUrl),
              saveArtwork(api, dir, `${safeId}.backdrop.jpg`, nextRec.item.backdropUrl ?? nextRec.item.thumbUrl),
            ]);
        // Cancelled or removed while the artwork was fetched (seconds on a slow link): don't start the transfer.
        const now = current();
        // With no cover URL the await above can resolve before React publishes
        // the 'downloading' patch. The worker still owns this queued record.
        const blocked = !canTransfer(smartRef.current, condRef.current, ruleOf(nextRec)).ok;
        if (!now || now.state === 'error' || now.state === 'done' || requeue.current.has(key) || blocked) {
          if (!now) {
            for (const u of [posterUri, backdropUri]) if (u) deleteQuietly(new File(u));
          } else {
            // Keep the artwork with the record (deleted with it); a token change puts it back in the queue.
            update(key, now.state !== 'error' && (requeue.current.has(key) || blocked) ? { posterUri, backdropUri, state: 'queued' } : { posterUri, backdropUri });
          }
          return;
        }
        update(key, { posterUri, backdropUri });
        let lastTick = 0;
        task = File.createDownloadTask(api.downloadUrl(id, quality), dest, {
          headers: api.headers(false),
          onProgress: ({ bytesWritten, totalBytes }) => {
            const t = Date.now();
            if (t - lastTick < 500) return;
            lastTick = t;
            // Converted downloads are streamed without Content-Length: bytes only.
            const total = !converted && totalBytes > 0 ? totalBytes : 0;
            update(key, { bytes: bytesWritten, total, progress: total > 0 ? bytesWritten / total : 0 });
          },
        });
      }
      const resuming = task.state === 'paused';
      tasks.current.set(key, task);
      const file = resuming ? await task.resumeAsync() : await task.downloadAsync();
      tasks.current.delete(key);
      const after = current();
      if (!after) {
        // Removed while downloading.
        if (dest.exists) dest.delete();
      } else if (requeue.current.delete(key)) {
        deleteQuietly(dest);
        update(key, { state: 'queued', progress: 0, bytes: 0, total: converted ? 0 : after.total });
      } else if (after.state !== 'downloading') {
        // Cancelled while the transfer was finishing: keep the cancel.
        deleteQuietly(dest);
      } else if (file) {
        if (isAudioItem(nextRec.item.type) && !validAudioFile(file, 0)) throw new Error(tr('app.downloads.downloadFailed'));
        update(key, { state: 'done', progress: 1, fileUri: file.uri, bytes: file.size, total: file.size });
        // Trickplay sheets (a few MB) so seek previews work offline too. Optional: failures are ignored.
        if (nextRec.item.type === 'movie' || nextRec.item.type === 'episode' || nextRec.item.type === 'video') {
          try {
            const tp = await api.trickplay(id);
            if (tp?.sheets?.length && tp.count > 0) {
              const sheets: string[] = [];
              for (let i = 0; i < tp.sheets.length; i++) {
                const f = new File(dir, `${safeSegment(id)}.tp${i}.jpg`);
                if (f.exists) f.delete();
                sheets.push((await File.downloadFileAsync(api.absolute(tp.sheets[i]), f)).uri);
              }
              if (current()) update(key, { trickplay: { ...tp, sheets } });
              else for (const u of sheets) new File(u).delete();
            }
          } catch {
            /* no previews offline */
          }
        }
      } else if (task.state === 'paused') {
        // Paused (pause all / Wi-Fi lost): back in the queue, resumed from where it stopped. iOS can only resume a
        // response it can check again (length, ETag or Last-Modified): a converted download, or one paused before any
        // data came, has no resume data (resumeAsync would throw), so it starts again from the top.
        if (task.savable().resumeData) {
          pausedTasks.current.set(key, task);
          update(key, { state: 'queued' });
        } else {
          deleteQuietly(dest);
          update(key, { state: 'queued', progress: 0, bytes: 0, total: converted ? 0 : after.total });
        }
      } else {
        update(key, { state: 'error', error: tr('web.dvr.cancelled') });
      }
    } catch (e) {
      tasks.current.delete(key);
      // Cancelling makes the transfer reject; if the record was removed meanwhile, drop its partial file.
      const now = current();
      if (!now) deleteQuietly(transferFile(nextRec));
      else if (requeue.current.delete(key)) {
        deleteQuietly(transferFile(nextRec));
        update(key, { state: 'queued', progress: 0, bytes: 0, total: isConverted(now) ? 0 : now.total });
      } else if (now.state === 'downloading') {
        const message = e instanceof Error ? e.message : tr('app.downloads.downloadFailed');
        update(key, { state: 'error', error: message });
        reportProblem('download', `${now.item.type} "${now.item.title}" (${now.quality ?? 'original'}): ${message}`, now.item.id);
      }
    } finally {
      requeue.current.delete(key);
      running.current = null;
      setTimeout(() => void pumpRef.current(), 50);
    }
  }, [api, server, update]);

  pumpRef.current = pump;

  useEffect(() => {
    if (status === 'signed-in' && owner && records.some((r) => r.state === 'queued' && belongsTo(r, owner))) void pump();
  }, [records, status, owner, pump, smart, conditions]);

  // Pause the running transfer when the user pauses everything or its conditions stop holding (Wi-Fi lost …).
  useEffect(() => {
    const key = running.current;
    if (!key) return;
    const rec = recordsRef.current.find((r) => recordKey(r) === key);
    if (rec && !canTransfer(smart, conditions, ruleOf(rec)).ok) void tasks.current.get(key)?.pauseAsync().catch(() => undefined);
  }, [smart, conditions]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = useCallback(
    async (input: Item | Item[], requested?: DownloadQuality, ruleId: string | null = null) => {
      if (!api || !server || !owner || owner.serverId !== server.id) return;
      const list = Array.isArray(input) ? input : [input];
      const fresh: DownloadRecord[] = [];
      const seen = new Set(ownedBy(recordsRef.current, owner).filter((r) => r.state !== 'error').map((r) => r.id));
      for (const it of list) {
        if (seen.has(it.id)) continue;
        seen.add(it.id);
        let full = it;
        if (!it.media && it.type !== 'track') {
          try {
            full = await api.item(it.id);
          } catch {
            /* use what we have */
          }
        }
        const quality = effectiveQuality(full, requested ?? defaultQuality);
        fresh.push({
          id: it.id,
          serverId: server.id,
          userId: owner.userId,
          item: full,
          state: 'queued',
          quality,
          progress: 0,
          bytes: 0,
          total: quality === 'original' ? full.media?.[0]?.size ?? 0 : 0,
          fileUri: null,
          posterUri: null,
          backdropUri: null,
          createdAt: new Date().toISOString(),
          positionMs: full.userData?.positionMs ?? 0,
          watched: !!full.userData?.played,
          watchedAt: full.userData?.played ? full.userData.lastPlayedAt ?? null : null,
          ruleId,
        });
      }
      if (!fresh.length || !sameOwner(ownerRef.current, owner)) return;
      const freshKeys = new Set(fresh.map(recordKey));
      setRecords((prev) => {
        const next = [...prev.filter((r) => !freshKeys.has(recordKey(r))), ...fresh];
        persist(next);
        return next;
      });
    },
    [api, server, owner, persist, defaultQuality],
  );

  const downloadShow = useCallback(
    async (showId: string, quality?: DownloadQuality) => {
      if (!api) return;
      const eps = (await api.items({ ancestorId: showId, type: 'episode', limit: 2000 })).items;
      eps.sort((a, b) => (a.parentIndex ?? 0) - (b.parentIndex ?? 0) || (a.index ?? 0) - (b.index ?? 0));
      await download(eps, quality);
    },
    [api, download],
  );

  /** Delete records (by recordKey) and their files. */
  const removeMany = useCallback(
    (keys: string[]) => {
      if (!keys.length) return;
      const set = new Set(keys);
      for (const key of keys) {
        tasks.current.get(key)?.cancel();
        tasks.current.delete(key);
        pausedTasks.current.get(key)?.cancel();
        pausedTasks.current.delete(key);
      }
      setRecords((prev) => {
        for (const r of prev) if (set.has(recordKey(r))) deleteFiles(r);
        const next = prev.filter((x) => !set.has(recordKey(x)));
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const cancel = useCallback(
    (itemId: string) => {
      const rec = mineOf(itemId);
      // Finished meanwhile (a cancel confirmed after the download completed): keep the file.
      if (!rec || rec.state === 'done') return;
      const key = recordKey(rec);
      tasks.current.get(key)?.cancel();
      tasks.current.delete(key);
      pausedTasks.current.get(key)?.cancel();
      pausedTasks.current.delete(key);
      update(key, { state: 'error', error: tr('web.dvr.cancelled') });
    },
    [update, mineOf],
  );

  const remove = useCallback(
    (itemId: string) => {
      const rec = mineOf(itemId);
      if (rec) removeMany([recordKey(rec)]);
    },
    [removeMany, mineOf],
  );

  const retry = useCallback(
    (itemId: string) => {
      const rec = mineOf(itemId);
      if (rec) update(recordKey(rec), (r) => ({ state: 'queued', error: undefined, progress: 0, bytes: 0, total: isConverted(r) ? 0 : r.total }));
    },
    [update, mineOf],
  );

  // A server removed from the app: its downloads (every user's), files and queued changes go too, instead of staying
  // on disk, invisible but still counted in the storage total.
  useEffect(() => {
    if (!supported) return;
    return on('serverRemoved', ({ serverId }) => {
      removeMany(recordsRef.current.filter((r) => r.serverId === serverId).map(recordKey));
      syncQueue.current = syncQueue.current.filter((q) => q.serverId !== serverId);
      void setJSON(SYNC_KEY, syncQueue.current);
      try {
        const dir = new Directory(Paths.document, 'downloads', safeSegment(serverId));
        if (dir.exists) dir.delete();
      } catch {
        /* ignore */
      }
    });
  }, [supported, removeMany]);

  /* ----------------------------- sync & smart ----------------------------- */

  /**
   * Send the active user's queued offline changes with their own token; the server answers with its state for those
   * items (newest change wins). Other users' changes stay queued until they are active again.
   */
  const flushSync = useCallback(async () => {
    const own = owner;
    if (!api?.token || !own || server?.id !== own.serverId) return;
    // Records from before the sync queue existed.
    for (const r of ownedBy(recordsRef.current, own)) if (r.pendingSync && !syncBatch(syncQueue.current, own).some((q) => q.itemId === r.id)) pushSync({ itemId: r.id, positionMs: r.positionMs, durationMs: r.item.durationMs ?? undefined, at: new Date().toISOString() }, own);
    const batch = syncBatch(syncQueue.current, own);
    if (!batch.length) return;
    const res = await api.offlineSync(batch.map(toWire));
    syncQueue.current = afterSync(syncQueue.current, batch, res);
    void setJSON(SYNC_KEY, syncQueue.current);
    for (const s of res.state) {
      const rec = recordsRef.current.find((r) => r.id === s.itemId && belongsTo(r, own));
      if (rec) update(recordKey(rec), (r) => ({ pendingSync: false, ...(mergeServerState({ ...r, pendingSync: false }, s) ?? {}) }));
    }
  }, [api, server, owner, pushSync, update]);

  const refreshSmart = useCallback(async () => {
    const own = owner;
    if (!supported || !server || !own || own.serverId !== server.id || smartBusy.current) return;
    smartBusy.current = true;
    const keysOf = (ids: string[], list: DownloadRecord[]) => list.filter((r) => ids.includes(r.id)).map(recordKey);
    try {
      const mine = ownedBy(recordsRef.current, own);
      if (status !== 'signed-in' || !api?.token) {
        // Offline: apply the watched-cleanup rule locally with the cached rules.
        removeMany(keysOf(localCleanup(mine, rulesRef.current, Date.now()), mine));
        return;
      }
      await flushSync().catch(() => undefined);
      const plan = await api.downloadPlan(mine.map((r) => r.id));
      // Another user or profile became active meanwhile: this plan is not theirs.
      if (!sameOwner(ownerRef.current, own)) return;
      rulesFresh.current = true;
      setRules(plan.rules);
      void setJSON(RULES_KEY(own.serverId, own.userId), plan.rules);
      for (const s of plan.have) {
        const r = recordsRef.current.find((x) => x.id === s.itemId && belongsTo(x, own));
        if (!r) continue;
        const patch: Partial<DownloadRecord> = { ...(mergeServerState(r, s) ?? {}), ...(r.hidden && !s.gone ? { hidden: false } : {}) };
        if (Object.keys(patch).length) update(recordKey(r), patch);
      }
      const cond = await getConditions();
      setConditions(cond);
      if (!sameOwner(ownerRef.current, own)) return;
      const owned = ownedBy(recordsRef.current, own);
      // The storage limit is for the whole device: other users' downloads count, but only this user's are evicted.
      const ownedKeys = new Set(owned.map(recordKey));
      const otherBytes = recordsRef.current.reduce((n, r) => n + (r.state === 'done' && !ownedKeys.has(recordKey(r)) ? r.bytes : 0), 0);
      const actions = smartActions({ records: owned, plan, settings: smartRef.current, cond, otherBytes });
      // Only this user's records were planned, so nothing of another user's can be removed here. Migrated (legacy)
      // records the server calls "gone" are hidden, not deleted.
      const gone = legacyGone(owned, actions.remove);
      removeMany(keysOf(gone.remove, owned));
      for (const k of keysOf(gone.hide, owned)) update(k, { hidden: true });
      for (const q of actions.queue) await download(q.item, q.quality, q.ruleId);
      setSmartWaiting(actions.waitingFor);
    } catch {
      /* offline or server error: try again on the next trigger */
    } finally {
      smartBusy.current = false;
    }
  }, [supported, server, owner, status, api, flushSync, removeMany, update, download]);

  // Triggers: sign-in, network / charging changes, back to the foreground, every 15 minutes.
  useEffect(() => {
    if (!supported || !ready) return;
    void refreshSmart();
  }, [supported, ready, status, conditions.online, conditions.wifi, conditions.charging, refreshSmart]);
  useEffect(() => {
    if (!supported) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        void getConditions().then(setConditions);
        void refreshSmart();
      }
    });
    const t = setInterval(() => void refreshSmart(), SMART_INTERVAL_MS);
    return () => {
      sub.remove();
      clearInterval(t);
    };
  }, [supported, refreshSmart]);

  const updateLocalPosition = useCallback(
    (id: string, positionMs: number) => {
      const r = mineOf(id);
      const own = ownerRef.current;
      if (!r || !own) return;
      const dur = r.item.durationMs ?? 0;
      const finished = dur > 0 && positionMs / dur >= 0.9;
      const at = new Date().toISOString();
      update(recordKey(r), (prev) => ({ positionMs, pendingSync: true, ...(finished && !prev.watched ? { watched: true, watchedAt: at } : {}) }));
      pushSync({ itemId: id, positionMs, durationMs: dur || undefined, at }, own);
      // Online: send it soon (progress ticks are coalesced).
      if (status === 'signed-in' && !flushTimer.current) {
        flushTimer.current = setTimeout(() => {
          flushTimer.current = null;
          void flushSync().catch(() => undefined);
        }, finished ? 0 : 10000);
      }
    },
    [update, pushSync, flushSync, status, mineOf],
  );

  const setWatched = useCallback(
    (id: string, watched: boolean) => {
      const r = mineOf(id);
      const own = ownerRef.current;
      if (!r || !own) return;
      const at = new Date().toISOString();
      update(recordKey(r), { watched, watchedAt: watched ? at : null, pendingSync: true, ...(watched ? {} : { positionMs: 0 }) });
      pushSync({ itemId: id, played: watched, at }, own);
      if (status === 'signed-in') void flushSync().catch(() => undefined);
    },
    [update, pushSync, flushSync, status, mineOf],
  );

  const setRule = useCallback(
    async (show: Pick<Item, 'id'>, keepCount: number | null) => {
      if (!api) return;
      const existing = rulesRef.current.find((r) => r.showId === show.id);
      if (keepCount == null) {
        if (existing) await api.deleteDownloadRule(existing.id);
      } else {
        const s = smartRef.current;
        await api.putDownloadRule(show.id, { keepCount, deleteWatchedAfterHours: existing?.deleteWatchedAfterHours ?? s.deleteWatchedAfterHours, wifiOnly: s.wifiOnly, chargingOnly: s.chargingOnly, quality: defaultQuality });
      }
      await refreshSmart();
    },
    [api, defaultQuality, refreshSmart],
  );

  const pauseAll = useCallback(() => setSmart({ paused: true }), [setSmart]);
  const resumeAll = useCallback(() => setSmart({ paused: false }), [setSmart]);

  const value = useMemo<DownloadsValue>(() => {
    // Only the active user's downloads on the active server (none while signed out).
    const visible = ownedBy(records, owner).filter((r) => !r.hidden);
    const byId = new Map(visible.map((r) => [r.id, r]));
    const queued = visible.filter((r) => r.state === 'queued');
    const blocked = queued.length && !queued.some((r) => canTransfer(smart, conditions, rules.find((x) => x.id === r.ruleId)).ok);
    const reason = blocked ? (canTransfer(smart, conditions, rules.find((x) => x.id === queued[0].ruleId)) as { waitingFor?: WaitingFor }).waitingFor ?? null : null;
    const verifyFile = (id: string): DownloadRecord | undefined => {
      const r = byId.get(id);
      if (!r || r.state !== 'done' || !r.fileUri) return r;
      const uri = resolveDownloadUri(r, Paths.document.uri, (u) => new File(u));
      if (!uri) return { ...r, fileUri: null };
      return uri === r.fileUri ? r : { ...rebaseDownloadRecord(r, Paths.document.uri), fileUri: uri };
    };
    return {
      supported,
      ready,
      records: visible,
      get: (id) => byId.get(id),
      artwork: (item) => item ? localArtwork(byId.get(item.id)) ?? item.posterUrl ?? item.thumbUrl ?? item.backdropUrl ?? null : null,
      removeItems: (ids) => {
        if (!sameOwner(owner, ownerRef.current)) return;
        const selected = new Set(ids);
        removeMany(visible.filter((r) => selected.has(r.id)).map(recordKey));
      },
      setLibraryIds,
      getAudio: verifyFile,
      getVideo: verifyFile,
      download,
      downloadShow,
      cancel,
      remove,
      retry,
      updateLocalPosition,
      setWatched,
      // Space used on this device: every user's downloads.
      totalBytes: records.reduce((n, r) => n + (r.state === 'done' ? r.bytes : 0), 0),
      serverUsage: (serverId) => serverUsage(recordsRef.current, syncQueue.current, serverId),
      defaultQuality,
      setDefaultQuality,
      smart,
      setSmart,
      pauseAll,
      resumeAll,
      rules,
      ruleFor: (showId) => rules.find((r) => r.showId === showId),
      setRule,
      refreshSmart,
      waitingFor: reason ?? smartWaiting,
      conditions,
    };
  }, [supported, ready, records, owner, download, downloadShow, cancel, remove, removeMany, setLibraryIds, retry, updateLocalPosition, setWatched, defaultQuality, setDefaultQuality, smart, setSmart, pauseAll, resumeAll, rules, setRule, refreshSmart, smartWaiting, conditions]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDownloads(): DownloadsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useDownloads outside DownloadsProvider');
  return v;
}
