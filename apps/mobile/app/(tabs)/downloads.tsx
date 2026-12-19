import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, FlatList, ScrollView, View } from 'react-native';
import type { MediaMaxClient } from '@/api/client';
import { getJSON, setJSON } from '@/api/storage';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { ProgressBar } from '@/components/ProgressBar';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { useTabBarSpace, useVisibleTabs } from '@/components/TabBar';
import { T } from '@/components/Text';
import { qualityLabel, useDownloads, type DownloadRecord } from '@/state/downloads';
import { rememberList, useDownloadedLists } from '@/state/downloadedLists';
import {
  albumsToCheck,
  allTracks,
  downloadsView,
  groupDownloads,
  libraryGroups,
  libraryLookups,
  listsToRebuild,
  OTHER_LIBRARY,
  showsOf,
  type DownloadedList,
  type ListGroup,
} from '@/utils/savedLists';
import { localArtwork } from '@/state/localAudio';
import { ownerOf, sameOwner, type Owner } from '@/state/downloadScope';
import { storageLimitLabel, waitingLabel } from '@/state/smartDownloads';
import { useMusicRef } from '@/state/music';
import { useCapabilities, useSession } from '@/state/session';
import { backFromTab } from '@/state/tabsBridge';
import { useTheme } from '@/theme';
import { tabHref } from '@/utils/chrome';
import { formatBytes, itemSubtitle } from '@/utils/format';
import { isAudioItem } from '@/utils/library';
import { playItem } from '@/utils/nav';
import { t as tr } from '@/i18n';
import { useTabScrollRef } from '@/components/useTabScrollRef';

type Show = { showId: string; title: string; episodes: DownloadRecord[] };

/** One row of the Downloads list: a section heading, a saved album or playlist, a show's episodes, or one download. */
type Row =
  | { key: string; kind: 'section'; title: string }
  | { key: string; kind: 'list'; g: ListGroup<DownloadRecord> }
  | { key: string; kind: 'show'; show: Show }
  | { key: string; kind: 'record'; r: DownloadRecord };

/** A library as the chips need it, kept on the device so the chips also work offline. */
type LibraryInfo = { id: string; name: string; type: string };
const librariesKey = (o: Owner) => `vibe.downloads.libraries.${o.serverId}.${o.userId}`;

/** Run `fn` over `items`, a few at a time. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

type ListCandidate = { id: string; type: 'playlist' | 'album'; title: string; subtitle?: string | null; trackIds: string[] };

/**
 * Kept for the app session, per server + user (`server|user`), so a later visit does not ask again: the playlists'
 * track ids, the tracks of albums already fetched, and the downloads whose library lookup found nothing.
 */
type SessionLookups = { playlists?: ListCandidate[]; albums: Map<string, ListCandidate>; noLibrary: Set<string> };
const sessionLookups = new Map<string, SessionLookups>();

/**
 * Once per visit while online, best-effort (a failed call leaves the screen as it is): the library names for the chips,
 * the library of older downloads that recorded none, and playlists and albums saved before lists were remembered
 * (all their songs downloaded) remembered as lists again. `records` are the signed-in user's on this server only, the
 * same id space as the server's track ids. Stops as soon as `alive()` turns false (screen left, user switched).
 */
async function refreshDownloads(
  api: MediaMaxClient,
  owner: Owner,
  records: () => DownloadRecord[],
  lists: () => DownloadedList[],
  alive: () => boolean,
  on: { libraries: (libs: LibraryInfo[]) => void; libraryIds: (found: Record<string, string>) => void },
) {
  const cacheKey = `${owner.serverId}|${owner.userId}`;
  const cache: SessionLookups = sessionLookups.get(cacheKey) ?? { albums: new Map(), noLibrary: new Set() };
  sessionLookups.set(cacheKey, cache);
  try {
    const libs = await api.libraries();
    if (!alive()) return;
    on.libraries([...libs].sort((a, b) => a.sortOrder - b.sortOrder).map(({ id, name, type }) => ({ id, name, type })));
  } catch {
    /* keep the stored names */
  }
  const found: Record<string, string> = {};
  await eachLimited(libraryLookups(records()).filter((l) => !cache.noLibrary.has(l.fetchId)), 4, async ({ fetchId, ids }) => {
    if (!alive()) return;
    try {
      const item = await api.item(fetchId);
      if (item.libraryId) for (const id of ids) found[id] = item.libraryId;
      else cache.noLibrary.add(fetchId);
    } catch {
      cache.noLibrary.add(fetchId); // stays under Other; not asked again this session
    }
  });
  if (!alive()) return;
  if (Object.keys(found).length) on.libraryIds(found);

  const candidates: ListCandidate[] = [];
  try {
    candidates.push(...(cache.playlists ??= await api.playlistTrackIds()));
  } catch {
    /* no playlists rebuilt this visit */
  }
  await eachLimited(albumsToCheck(records(), lists()), 4, async (album) => {
    const known = cache.albums.get(album.id);
    if (known) return void candidates.push(known);
    if (!alive()) return;
    try {
      const page = (offset: number) => api.children(album.id, { sort: 'index', order: 'asc', limit: 1000, offset });
      const tracks = await allTracks(await page(0), page);
      const c: ListCandidate = { ...album, type: 'album', trackIds: tracks.filter((x) => isAudioItem(x.type)).map((x) => x.id) };
      cache.albums.set(album.id, c);
      candidates.push(c);
    } catch {
      /* this album stays as songs; asked again next visit */
    }
  });
  for (const c of listsToRebuild(records(), candidates, lists())) {
    if (!alive()) return;
    try {
      await rememberList(owner, { id: c.id, type: c.type, title: c.title, parentTitle: c.subtitle ?? null }, c.trackIds.map((id) => ({ id })));
    } catch {
      /* storage full: stays as songs */
    }
  }
}

export default function DownloadsScreen() {
  const scrollRef = useTabScrollRef<FlatList<Row>>();
  const t = useTheme();
  const caps = useCapabilities();
  const { api, retry: reconnect, server, status, user } = useSession();
  const downloads = useDownloads();
  // Actions only: the ref doesn't re-render this tab 4×/s while music plays.
  const musicRef = useMusicRef();
  const bottom = useTabBarSpace();
  // While online, Downloads is not a tab: it is opened from More or Settings → Downloads, so it needs a way back
  // (iOS had none, and Android Back went to Home). Phones go back to where it was opened from, else to More; TVs (no
  // More tab) to Settings.
  const visibleTabs = useVisibleTabs();
  const isTab = visibleTabs('downloads');
  const hasMore = visibleTabs('more');
  const owner = useMemo(() => ownerOf(server?.id, user?.id), [server?.id, user?.id]);
  const [opened, setOpened] = useState<{ owner: Owner; kind: 'list' | 'show'; id: string } | null>(null);
  const goBack = useCallback(() => router.navigate(tabHref(backFromTab('downloads') ?? (hasMore ? 'more' : 'settings')) as never), [hasMore]);
  useFocusEffect(
    useCallback(() => {
      if (!opened && (isTab || t.isTV)) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (opened) setOpened(null);
        else goBack();
        return true;
      });
      return () => sub.remove();
    }, [opened, isTab, t.isTV, goBack]),
  );
  const list = useMemo(() => [...downloads.records].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [downloads.records]);
  const saved = useDownloadedLists(owner);
  const done = useMemo(() => new Map(downloads.records.filter((r) => r.state === 'done' && r.fileUri).map((r) => [r.id, r] as const)), [downloads.records]);
  // Music apart from films and episodes; an album or playlist saved with Download all is one row (its songs are not
  // listed again), removed in one go.
  const groups = useMemo(() => groupDownloads(list, saved.lists, (type) => isAudioItem(type as DownloadRecord['item']['type'])), [list, saved.lists]);

  // Library chips (All, Music, Movies, Series …, Other), named and ordered as on the Library tab; the names are kept on
  // the device so offline downloads still sort by library. No chip row with downloads from one library only.
  const libsKey = owner ? librariesKey(owner) : null;
  const [libs, setLibs] = useState<{ key: string; list: LibraryInfo[] } | null>(null);
  useEffect(() => {
    if (!libsKey) return;
    let live = true;
    void getJSON<LibraryInfo[]>(libsKey, []).then((v) => {
      if (live) setLibs((prev) => (prev?.key === libsKey ? prev : { key: libsKey, list: Array.isArray(v) ? v : [] }));
    });
    return () => {
      live = false;
    };
  }, [libsKey]);
  const libraries = useMemo(() => (libs?.key === libsKey ? libs.list : []), [libs, libsKey]);
  const chips = useMemo(() => libraryGroups(list, libraries), [list, libraries]);
  const [chipId, setChipId] = useState<string | null>(null);
  const chip = chips.length > 1 ? chips.find((c) => c.id === chipId) ?? null : null;
  const view = useMemo(() => downloadsView(groups, chip), [groups, chip]);

  // Once per visit while online: library names, the library of older downloads, old playlists and albums rebuilt.
  const [visit, setVisit] = useState(0);
  useFocusEffect(useCallback(() => setVisit((v) => v + 1), []));
  const lastRun = useRef(0);
  const recordsRef = useRef(downloads.records);
  recordsRef.current = downloads.records;
  const listsRef = useRef(saved.lists);
  listsRef.current = saved.lists;
  const online = status === 'signed-in' && !caps.offline;
  const loaded = downloads.ready && saved.ready;
  const { setLibraryIds } = downloads;
  useEffect(() => {
    if (!visit || lastRun.current === visit || !online || !api || !owner || !loaded) return;
    lastRun.current = visit;
    let live = true;
    const key = librariesKey(owner);
    void refreshDownloads(api, owner, () => recordsRef.current, () => listsRef.current, () => live, {
      libraries: (names) => {
        setLibs({ key, list: names });
        void setJSON(key, names);
      },
      libraryIds: setLibraryIds,
    });
    return () => {
      live = false;
    };
  }, [visit, online, api, owner, loaded, setLibraryIds]);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    if (view.playlists.length) {
      out.push({ key: 's:playlists', kind: 'section', title: tr('nav.playlists') });
      view.playlists.forEach((g) => out.push({ key: `l:${g.list.id}`, kind: 'list', g }));
    }
    if (view.albums.length || view.songs.length) {
      out.push({ key: 's:music', kind: 'section', title: tr('app.downloads.music') });
      view.albums.forEach((g) => out.push({ key: `l:${g.list.id}`, kind: 'list', g }));
      view.songs.forEach((r) => out.push({ key: r.id, kind: 'record', r }));
    }
    if (view.videos.length) {
      out.push({ key: 's:video', kind: 'section', title: tr('app.downloads.moviesAndTv') });
      view.videos.forEach((v) => out.push(v.kind === 'show' ? { key: `show:${v.show.showId}`, kind: 'show', show: v.show } : { key: v.r.id, kind: 'record', r: v.r }));
    }
    return out;
  }, [view]);
  const removeList = (l: DownloadedList) =>
    Alert.alert(tr('app.downloads.removeDownload'), `${l.title}\n${tr('app.downloads.removeListSongs')}`, [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('item.remove'),
        style: 'destructive',
        onPress: () => {
          void saved.forget(l.id, downloads.removeItems).then(
            () => setOpened(null),
            (e) => Alert.alert(tr('app.downloads.removeDownload'), String(e)),
          );
        },
      },
    ]);
  const ordered = (l: DownloadedList) => l.trackIds.flatMap((id) => {
    const record = done.get(id);
    return record ? [record.item] : [];
  });
  const listRow = (g: ListGroup<DownloadRecord>) => {
    const l = g.list;
    const tracks = ordered(l);
    const art = g.records.map(localArtwork).find(Boolean);
    const status = [
      l.subtitle,
      g.done === g.records.length ? tr('app.musicDetail.songs', { count: g.done }) : tr('app.downloads.songsProgress', { done: g.done, total: g.records.length }),
      g.failed ? tr('app.downloads.songsFailed', { count: g.failed }) : null,
      g.bytes ? formatBytes(g.bytes) : null,
    ].filter(Boolean).join(' · ');
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Focusable onPress={() => owner && setOpened({ owner, kind: 'list', id: l.id })} containerStyle={{ flex: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
          <View style={{ width: 64, height: 64, borderRadius: t.radius / 2, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
            {art ? <Img path={art} style={{ width: '100%', height: '100%' }} /> : <Icon name={l.type === 'album' ? 'disc-outline' : 'list-outline'} color={t.colors.textMuted} />}
            {art ? <View style={{ position: 'absolute', bottom: 2, right: 2, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, padding: 4 }}>
              <Icon name={l.type === 'album' ? 'disc-outline' : 'list-outline'} size={16} color="#fff" />
            </View> : null}
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <T weight="700" numberOfLines={1}>
              {l.title}
            </T>
            <T variant="small" tone={g.failed ? 'danger' : 'muted'} numberOfLines={1}>
              {status}
            </T>
            {g.pending ? <ProgressBar value={g.done / g.records.length} track={t.alpha(t.colors.text, 0.12)} /> : null}
          </View>
        </Focusable>
        {tracks.length ? <Button icon="play" variant="secondary" onPress={() => musicRef.current.playQueue(tracks, 0)} accessibilityLabel={tr('common.play')} /> : null}
        {g.failed ? <Button icon="refresh" variant="secondary" onPress={() => g.records.filter((r) => r.state === 'error').forEach((r) => downloads.retry(r.id))} accessibilityLabel={tr('settings.retry')} /> : null}
        <Button icon="trash-outline" variant="secondary" onPress={() => removeList(l)} accessibilityLabel={tr('item.remove')} />
      </View>
    );
  };

  const removeShow = (show: Show) =>
    Alert.alert(tr('app.downloads.removeDownload'), `${show.title}\n${tr('common.episodes', { count: show.episodes.length })}`, [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('item.remove'),
        style: 'destructive',
        onPress: () => {
          downloads.removeItems(show.episodes.map((r) => r.id));
          setOpened(null);
        },
      },
    ]);
  /** A show with downloaded episodes: one row, opening its episodes. */
  const showRow = (show: Show) => {
    const art = show.episodes.map((r) => r.backdropUri ?? r.posterUri).find(Boolean);
    const done = show.episodes.filter((r) => r.state === 'done');
    const failed = show.episodes.filter((r) => r.state === 'error').length;
    const bytes = show.episodes.reduce((n, r) => n + (r.bytes || 0), 0);
    const status = [
      tr('common.episodes', { count: show.episodes.length }),
      failed ? tr('app.downloads.songsFailed', { count: failed }) : null,
      bytes ? formatBytes(bytes) : null,
    ].filter(Boolean).join(' · ');
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Focusable onPress={() => owner && setOpened({ owner, kind: 'show', id: show.showId })} containerStyle={{ flex: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
          <View style={{ width: 112, height: 63, borderRadius: t.radius / 2, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
            {art ? <Img path={art} style={{ width: '100%', height: '100%' }} /> : <Icon name="tv-outline" color={t.colors.textMuted} />}
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <T weight="700" numberOfLines={1}>
              {show.title || show.episodes[0]?.item.title}
            </T>
            <T variant="small" tone={failed ? 'danger' : 'muted'} numberOfLines={1}>
              {status}
            </T>
            {done.length < show.episodes.length && !failed ? <ProgressBar value={done.length / show.episodes.length} track={t.alpha(t.colors.text, 0.12)} /> : null}
          </View>
        </Focusable>
        <Button icon="trash-outline" variant="secondary" onPress={() => removeShow(show)} accessibilityLabel={tr('item.remove')} />
      </View>
    );
  };

  const open = (r: DownloadRecord) => {
    if (r.state !== 'done') return;
    if (isAudioItem(r.item.type)) {
      // Music plays as a queue of downloaded songs; spoken audio plays on its own (and resumes).
      const tracks = r.item.type === 'track' ? view.songs.filter((x) => x.state === 'done' && x.item.type === 'track').map((x) => x.item) : [r.item];
      musicRef.current.playQueue(tracks, tracks.findIndex((x) => x.id === r.id));
      return;
    }
    playItem(r.id, { startMs: r.positionMs > 0 && r.item.durationMs && r.positionMs < r.item.durationMs * 0.95 ? r.positionMs : undefined });
  };

  const remove = (r: DownloadRecord) =>
    Alert.alert(tr('app.downloads.removeDownload'), r.item.title, [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: tr('item.remove'), style: 'destructive', onPress: () => downloads.remove(r.id) },
    ]);

  /** The X beside Retry and Pause: once part of the file is down, it asks first (a mis-tap lost a half-downloaded film). */
  const cancel = (r: DownloadRecord) => {
    if (!(r.bytes > 0 || r.progress > 0)) return downloads.cancel(r.id);
    Alert.alert(tr('app.downloads.cancelTitle'), [r.item.title, r.bytes > 0 ? tr('app.downloads.bytesDownloaded', { size: formatBytes(r.bytes) }) : null].filter(Boolean).join('\n'), [
      { text: tr('app.downloads.keepDownloading'), style: 'cancel' },
      { text: tr('a11y.cancelDownload'), style: 'destructive', onPress: () => downloads.cancel(r.id) },
    ]);
  };

  /** One download: a song, film or episode. */
  const recordRow = (r: DownloadRecord) => {
    // A song's conversion is to AAC whatever quality was asked: no "1080p" beside music.
    const showQ = !isAudioItem(r.item.type) && !!r.quality && r.quality !== 'original';
    const square = isAudioItem(r.item.type) || r.item.type === 'album';
    const w = square ? 64 : 112;
    const h = square ? 64 : 63;
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Focusable onPress={() => open(r)} onLongPress={() => r.state === 'done' && router.push(`/item/${r.id}` as never)} containerStyle={{ flex: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
          <View style={{ width: w, height: h, borderRadius: t.radius / 2, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
            {r.posterUri || r.backdropUri ? <Img path={(square ? localArtwork(r) : r.backdropUri ?? r.posterUri)!} style={{ width: '100%', height: '100%' }} /> : <Icon name={isAudioItem(r.item.type) ? 'musical-notes-outline' : 'film-outline'} color={t.colors.textMuted} />}
            {r.state === 'done' ? (
              <View style={{ position: 'absolute', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, padding: 6 }}>
                <Icon name="play" size={16} color="#fff" />
              </View>
            ) : null}
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <T weight="700" numberOfLines={1}>
              {r.item.type === 'episode' ? r.item.grandparentTitle ?? r.item.title : r.item.title}
            </T>
            <T variant="small" tone="muted" numberOfLines={1}>
              {r.item.type === 'episode' ? `${itemSubtitle(r.item).split(' · ').slice(1).join(' · ')} · ${r.item.title}` : itemSubtitle(r.item)}
            </T>
            {r.ruleId || r.watched ? (
              <T variant="caption" tone="muted" numberOfLines={1}>
                {[r.ruleId ? tr('app.smartDownloadButton.smartDownload') : null, r.watched ? tr('item.watched') : null].filter(Boolean).join(' · ')}
              </T>
            ) : null}
            {r.state === 'downloading' || r.state === 'queued' ? (
              <>
                <ProgressBar value={r.progress} indeterminate={r.state === 'downloading' && !r.total} track={t.alpha(t.colors.text, 0.12)} />
                <T variant="caption" tone="muted">
                  {r.state === 'queued'
                    ? tr('app.downloads.waiting', { value: showQ ? ` · ${qualityLabel(r.quality)}` : '' })
                    : r.total
                      ? tr('web.dj.of', { value: formatBytes(r.bytes), value2: formatBytes(r.total) })
                      : tr('app.downloads.bytesDownloaded', { size: formatBytes(r.bytes) || '0 B' }) + (showQ ? ` ${tr('app.downloads.convertingTo', { value: qualityLabel(r.quality) })}` : '')}
                </T>
              </>
            ) : r.state === 'error' ? (
              <T variant="caption" tone="danger">
                {r.error ?? tr('admin.serverImport.failed')}
              </T>
            ) : (
              <T variant="caption" tone="muted">
                {formatBytes(r.bytes)}
                {showQ ? ` · ${qualityLabel(r.quality)}` : ''}
                {r.pendingSync ? ` ${tr('app.downloads.progressWillSync')}` : ''}
              </T>
            )}
          </View>
        </Focusable>
        {r.state === 'error' ? <Button icon="refresh" variant="secondary" onPress={() => downloads.retry(r.id)} accessibilityLabel={tr('settings.retry')} /> : null}
        {r.state === 'downloading' || r.state === 'queued' ? (
          <Button icon="close" variant="secondary" onPress={() => cancel(r)} accessibilityLabel={tr('a11y.cancelDownload')} />
        ) : (
          <Button icon="trash-outline" variant="secondary" onPress={() => remove(r)} accessibilityLabel={tr('item.remove')} />
        )}
      </View>
    );
  };

  const mine = opened && sameOwner(opened.owner, owner) ? opened : null;
  const selected = mine?.kind === 'list' ? groups.lists.find((g) => g.list.id === mine.id) : undefined;
  const selectedShow = mine?.kind === 'show' ? showsOf(groups.videos).find((s) => s.showId === mine.id) : undefined;
  // The open show or list is gone (its last download deleted, another user signed in): back to the list, so Back and
  // a later download of it do not reopen a stale view.
  useEffect(() => {
    if (opened && !selected && !selectedShow) setOpened(null);
  }, [opened, selected, selectedShow]);
  if (selected) {
    const tracks = ordered(selected.list);
    return (
      <Screen>
        <ScreenHeader title={selected.list.title} back onBack={() => setOpened(null)}
          subtitle={tr('app.musicDetail.songs', { count: tracks.length })}
          right={<Button icon="trash-outline" variant="secondary" onPress={() => removeList(selected.list)} accessibilityLabel={tr('a11y.removeDownload')} />} />
        <FlatList
          data={tracks}
          keyExtractor={(item, index) => `${index}:${item.id}`}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.sm }}
          ListHeaderComponent={<View style={{ gap: t.space.sm }}>
            <View style={{ flexDirection: 'row', gap: t.space.sm }}>
              <Button icon="play" label={tr('common.play')} disabled={!tracks.length} onPress={() => musicRef.current.playQueue(tracks, 0)} />
              <Button icon="shuffle" variant="secondary" label={tr('item.shuffle')} disabled={tracks.length < 2} onPress={() => musicRef.current.playQueue(tracks, Math.floor(Math.random() * tracks.length), { shuffle: true })} />
            </View>
            {selected.pending ? <T tone="muted">{tr('app.downloads.songsProgress', { done: selected.done, total: selected.records.length })}</T> : null}
            {selected.failed ? <Button icon="refresh" variant="secondary" label={tr('app.downloads.songsFailed', { count: selected.failed })} onPress={() => selected.records.filter((r) => r.state === 'error').forEach((r) => downloads.retry(r.id))} /> : null}
          </View>}
          renderItem={({ item, index }) => (
            <Focusable onPress={() => musicRef.current.playQueue(tracks, index)} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
              <Img path={localArtwork(done.get(item.id))} style={{ width: 48, height: 48, borderRadius: 6 }} />
              <View style={{ flex: 1 }}>
                <T weight="700" numberOfLines={1}>{item.title}</T>
                <T tone="muted" variant="small" numberOfLines={1}>{item.grandparentTitle ?? item.parentTitle}</T>
              </View>
              <Icon name="play" size={18} />
            </Focusable>
          )}
        />
      </Screen>
    );
  }

  if (selectedShow) {
    const episodes = [...selectedShow.episodes].sort((a, b) => (a.item.parentIndex ?? 0) - (b.item.parentIndex ?? 0) || (a.item.index ?? 0) - (b.item.index ?? 0));
    return (
      <Screen>
        <ScreenHeader title={selectedShow.title || tr('item.episodes')} back onBack={() => setOpened(null)}
          subtitle={tr('common.episodes', { count: episodes.length })}
          right={<Button icon="trash-outline" variant="secondary" onPress={() => removeShow(selectedShow)} accessibilityLabel={tr('a11y.removeDownload')} />} />
        <FlatList
          data={episodes}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.sm }}
          renderItem={({ item }) => recordRow(item)}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScreenHeader
        title={tr('settings.downloads')}
        back={!isTab}
        onBack={goBack}
        subtitle={downloads.totalBytes ? tr('app.downloads.onThisDevice', { value: formatBytes(downloads.totalBytes), value2: downloads.smart.storageLimitGb ? ` ${tr('common.ofTotal', { total: storageLimitLabel(downloads.smart.storageLimitGb) })}` : '' }) : undefined}
        right={
          downloads.supported ? (
            <View style={{ flexDirection: 'row', gap: t.space.xs }}>
              {list.some((r) => r.state === 'queued' || r.state === 'downloading') || downloads.smart.paused ? (
                <Button icon={downloads.smart.paused ? 'play' : 'pause'} variant="secondary" size="sm" onPress={downloads.smart.paused ? downloads.resumeAll : downloads.pauseAll} accessibilityLabel={downloads.smart.paused ? tr('app.downloads.resumeAll') : tr('app.downloads.pauseAll')} />
              ) : null}
              <Button icon="settings-outline" variant="secondary" size="sm" onPress={() => router.push('/settings/downloads' as never)} accessibilityLabel={tr('app.downloads.downloadSettings')} />
            </View>
          ) : undefined
        }
      />
      {downloads.waitingFor && list.some((r) => r.state === 'queued') ? (
        <View style={{ marginHorizontal: t.space.gutter, marginBottom: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface, flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <Icon name={downloads.waitingFor === 'wifi' ? 'wifi-outline' : downloads.waitingFor === 'paused' ? 'pause-circle-outline' : downloads.waitingFor === 'charging' ? 'battery-charging-outline' : 'time-outline'} color={t.colors.textMuted} />
          <T variant="small" tone="muted" style={{ flex: 1 }}>
            {waitingLabel[downloads.waitingFor]}
          </T>
        </View>
      ) : null}
      {caps.offline ? (
        <View style={{ marginHorizontal: t.space.gutter, marginBottom: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.warning, 0.15), flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <Icon name="cloud-offline-outline" color={t.colors.warning} />
          <T variant="small" style={{ flex: 1 }}>
            {tr('app.downloads.serverUnreachable', { name: server?.name ?? tr('app.downloads.yourServer') })}
          </T>
          <Button label={tr('settings.retry')} size="sm" variant="secondary" onPress={reconnect} />
        </View>
      ) : null}
      {!list.length ? (
        <EmptyState icon="download-outline" title={tr('admin.invites.noDownloads')} message={caps.downloads ? tr('app.downloads.tapTheDownloadButton') : tr('app.downloads.downloadsAreNotEnabled')} />
      ) : (
        <>
          {chips.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: t.space.md, gap: t.space.xs }}>
              <Chip label={tr('app.downloads.all')} selected={!chip} onPress={() => setChipId(null)} />
              {chips.map((c) => (
                <Chip key={c.id} label={c.id === OTHER_LIBRARY ? tr('app.downloads.other') : c.name} selected={chip?.id === c.id} onPress={() => setChipId(c.id)} />
              ))}
            </ScrollView>
          ) : null}
          <FlatList
            ref={scrollRef}
            data={rows}
            keyExtractor={(row) => row.key}
            contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.sm }}
            renderItem={({ item: row }) => {
              if (row.kind === 'section')
                return (
                  <T variant="small" weight="700" tone="muted" style={{ marginTop: row.key === rows[0]?.key ? 0 : t.space.md }}>
                    {row.title}
                  </T>
                );
              if (row.kind === 'list') return listRow(row.g);
              if (row.kind === 'show') return showRow(row.show);
              return recordRow(row.r);
            }}
          />
        </>
      )}
    </Screen>
  );
}
