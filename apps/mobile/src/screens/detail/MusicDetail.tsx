import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Item, UserItemData } from '@/api/types';
import { invalidate, useQuery } from '@/api/useQuery';
import { AddToPlaylistSheet } from '@/components/AddToPlaylistSheet';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { LikeButton } from '@/components/LikeButton';
import { MediaCard } from '@/components/MediaCard';
import { OptionSheet } from '@/components/OptionSheet';
import { PlayOnSheet } from '@/components/PlayOnSheet';
import { ItemRow } from '@/components/Row';
import { BackButton } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { SmartBadge } from '@/components/SmartBadge';
import { SmartPlaylistSheet } from '@/components/SmartPlaylistSheet';
import { SongMenu, SongMenuButton } from '@/components/SongMenu';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useDownloads } from '@/state/downloads';
import { useMusic } from '@/state/music';
import { useRemote } from '@/state/remote';
import { useApi, useCapabilities, useSession } from '@/state/session';
import { allTracks } from '@/utils/savedLists';
import { rememberList } from '@/state/downloadedLists';
import { ownerOf } from '@/state/downloadScope';
import { useTheme } from '@/theme';
import { formatClock, formatDuration, itemTypeLabel, progressFraction } from '@/utils/format';
import { isAudioItem, isSpokenAudio } from '@/utils/library';
import { openDj, openItem, openRadio, playItem } from '@/utils/nav';
import { ArtistDiscography, RelatedArtists } from './ArtistMusic';
import { createReorderGuard, playlistPerms, reorderGuarded } from '@/utils/playlist';
import { useAdvancedDj } from '@/state/dj';
import { RatingStars, useUserDataActions } from './common';
import { t as tx, itemTitle } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';
import { ExplicitBadge } from '@/components/ExplicitBadge';

/**
 * Whether the header lays the art beside the title and buttons: on TV, and on short windows (a phone or the iPhone
 * Duo's outer display in landscape) or expanded ones, where 260 pt of art above them would push the list below the
 * fold. Phones in portrait stack them. The header's children align with it.
 */
export function useHeaderRow(): boolean {
  const t = useTheme();
  return t.isTV || t.compactHeight || t.expanded;
}

export function Header({ item, subtitle, children }: { item: Item; subtitle: string; children?: React.ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const row = useHeaderRow();
  const art = t.isTV ? t.s(260) : row ? Math.round(Math.min(t.compactHeight ? 140 : 220, t.width * 0.3)) : Math.min(t.width * 0.6, 260);
  const round = item.type === 'artist';
  return (
    <View style={{ paddingTop: t.isTV ? t.space.xl : insets.top + 8, paddingHorizontal: t.space.gutter, paddingBottom: t.space.lg, alignItems: row ? 'flex-start' : 'center', flexDirection: row ? 'row' : 'column', gap: t.space.xl }}>
      <Img path={item.posterUrl ?? item.thumbUrl} width={t.width} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.35 }} blurRadius={40} />
      <LinearGradient colors={['transparent', t.colors.background]} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      {!t.isTV ? (
        <View style={{ position: 'absolute', top: insets.top + 6, left: 8 }}>
          <BackButton />
        </View>
      ) : null}
      <View style={{ width: art, height: art, borderRadius: round ? art / 2 : t.shapeRadius(art, art), overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, elevation: 12, marginTop: t.isTV ? 0 : 40, alignItems: 'center', justifyContent: 'center' }}>
        {item.posterUrl || item.thumbUrl ? <Img path={item.posterUrl ?? item.thumbUrl} width={art} style={{ width: '100%', height: '100%' }} /> : <Icon name="musical-notes" size={art / 3} color={t.colors.textMuted} />}
      </View>
      <View style={{ gap: t.space.sm, alignItems: row ? 'flex-start' : 'center', flex: row ? 1 : undefined, justifyContent: 'flex-end', alignSelf: row ? 'stretch' : undefined }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <T variant="caption" tone="primary" style={{ textTransform: 'uppercase' }}>
            {itemTypeLabel(item.type)}
          </T>
          {item.smart ? <SmartBadge /> : null}
        </View>
        <T variant={t.isTV ? 'hero' : 'title'} center={!row}>
          {itemTitle(item)}
        </T>
        <T tone="muted" center={!row}>
          {subtitle}
        </T>
        {children}
      </View>
    </View>
  );
}

function TrackRow({ track, index, onPress, showArt, playingId }: { track: Item; index: number; onPress: () => void; showArt?: boolean; playingId?: string }) {
  const t = useTheme();
  const downloads = useDownloads();
  const active = playingId === track.id;
  const isVideo = !isAudioItem(track.type);
  return (
    <Focusable onPress={onPress} focusScale={t.isTV ? 1.02 : 1} containerStyle={{ flex: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, paddingHorizontal: t.space.sm, borderRadius: t.radius, backgroundColor: active ? t.alpha(t.colors.primary, 0.12) : 'transparent' }}>
      {showArt ? (
        <Img path={downloads.artwork(track)} width={44} style={{ width: t.s(44), height: t.s(44), borderRadius: 6 }} />
      ) : (
        <View style={{ width: t.s(28), alignItems: 'center' }}>{active ? <Icon name="volume-high" size={t.isTV ? t.s(18) : 16} color={t.colors.primary} /> : <T tone="muted" variant="small">{track.index ?? index + 1}</T>}</View>
      )}
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T weight={active ? '800' : '600'} tone={active ? 'primary' : 'default'} numberOfLines={1} style={{ flexShrink: 1 }}>
            {track.title}
          </T>
          <ExplicitBadge item={track} />
        </View>
        <T variant="caption" tone="muted" weight="500" numberOfLines={1} style={{ letterSpacing: 0 }}>
          {track.type === 'bookpart' ? (track.index != null ? tx('app.musicDetail.part', { index: track.index }) : tx('app.musicDetail.part2')) : track.type === 'podcastepisode' ? track.parentTitle ?? tx('web.smartListModal.episode') : isVideo ? itemTypeLabel(track.type) : track.grandparentTitle ?? track.parentTitle ?? ''}
        </T>
      </View>
      {isSpokenAudio(track.type) && track.userData.played ? <Icon name="checkmark-circle" size={16} color={t.colors.primary} /> : null}
      {isSpokenAudio(track.type) && !track.userData.played && progressFraction(track) > 0.01 ? (
        <View style={{ width: t.s(36), height: 3, borderRadius: 2, backgroundColor: t.alpha(t.colors.text, 0.2), overflow: 'hidden' }}>
          <View style={{ width: `${progressFraction(track) * 100}%`, height: '100%', backgroundColor: t.colors.primary }} />
        </View>
      ) : null}
      {downloads.get(track.id)?.state === 'done' ? <Icon name="arrow-down-circle" size={16} color={t.colors.success} /> : null}
      <T variant="small" tone="muted">
        {track.durationMs ? formatClock(track.durationMs) : ''}
      </T>
    </Focusable>
  );
}

/** Album and playlist: header + track list. */
export function TrackListDetail({ item, onUserData, onItem }: { item: Item; onUserData: (ud: UserItemData) => void; /** Replace the item (e.g. after editing a smart playlist). */ onItem?: (item: Item) => void }) {
  const t = useTheme();
  const headerRow = useHeaderRow();
  const bottomSpace = useStackBottomSpace(t.space.xxl * 3);
  const music = useMusic();
  const caps = useCapabilities();
  const downloads = useDownloads();
  const api = useApi();
  const isPlaylist = item.type === 'playlist';
  /** Smart playlists fill themselves from their rules: no manual add/remove. */
  const isSmart = !!item.smart;
  /** Server-made playlists (Liked Songs, daily mixes) are read-only: no remove, delete or add. */
  const isGenerated = !!item.generated;
  const isLiked = item.generated === 'liked';
  /** Owner / generated / smart rules (the server-computed `mine`, never a name comparison). */
  const perms = playlistPerms(item);
  const [editRules, setEditRules] = useState(false);
  const [actionsSheet, setActionsSheet] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const reorderGuard = React.useRef(createReorderGuard());
  const [rowMenu, setRowMenu] = useState<Item | null>(null);
  const isBook = item.type === 'audiobook';
  const children = useQuery(`children:${item.id}`, (a) => a.children(item.id, { sort: item.type === 'album' || isBook ? 'index' : undefined, order: 'asc', limit: 1000 }));
  const [playlistSheet, setPlaylistSheet] = useState(false);
  const [playOnSheet, setPlayOnSheet] = useState(false);
  const remote = useRemote();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const similar = useQuery(item.type === 'album' ? `similar:${item.id}` : null, (api) => api.similar(item.id, 12), { staleMs: 300000 });
  const { toggleFavorite, setRating } = useUserDataActions(item, onUserData);
  const advancedDj = useAdvancedDj();
  const tracks = children.data?.items ?? [];
  const audio = tracks.filter((x) => isAudioItem(x.type));
  const { server, user } = useSession();
  /** Download all: the songs, and (album or playlist) the list itself, so Downloads can play it whole offline. */
  const [saving, setSaving] = useState(false);
  const downloadAll = async () => {
    const owner = ownerOf(server?.id, user?.id);
    if (!owner || saving || !children.data) return;
    setSaving(true);
    setEditError(null);
    try {
      const tracks = await allTracks(children.data, (offset) =>
        api.children(item.id, { sort: item.type === 'album' || isBook ? 'index' : undefined, order: 'asc', limit: 1000, offset }));
      const audio = tracks.filter((x) => isAudioItem(x.type));
      await rememberList(owner, item, audio);
      await downloads.download(audio, 'original');
    } catch (e) {
      setEditError(e instanceof Error ? e.message : tx('app.downloads.downloadFailed'));
    } finally {
      setSaving(false);
    }
  };
  const total = tracks.reduce((n, x) => n + (x.durationMs ?? 0), 0);
  const narrators = isBook ? (item.people ?? []).filter((p) => p.role?.toLowerCase() === 'narrator').map((p) => p.name) : [];
  const author = isBook ? item.parentTitle ?? item.people?.find((p) => p.role?.toLowerCase() === 'author')?.name ?? null : null;
  const countLabel = isBook ? tx('app.musicDetail.parts', { count: tracks.length }) : (audio.length === tracks.length ? tx('app.musicDetail.songs', { count: tracks.length }) : tx('app.addToPlaylistSheet.items', { count: tracks.length }));
  const subtitle = [item.type === 'album' ? item.parentTitle : author, narrators.length ? tx('app.musicDetail.narratedByNames', { names: narrators.join(', ') }) : null, item.year, countLabel, formatDuration(total)].filter(Boolean).join(' · ');
  const started = isBook && tracks.some((x) => x.userData.positionMs > 0 || x.userData.played);
  const [resuming, setResuming] = useState(false);
  /** Audiobooks: GET /items/:id/next picks the part to resume (music state resumes the position). */
  const playBook = async () => {
    if (caps.offline) {
      const idx = audio.findIndex((x) => !x.userData.played && progressFraction(x) > 0.01);
      const nextIdx = idx >= 0 ? idx : Math.max(0, audio.findIndex((x) => !x.userData.played));
      if (audio.length) music.playQueue(audio, nextIdx);
      return;
    }
    setResuming(true);
    try {
      const next = await api.next(item.id).catch(() => null);
      const i = next ? tracks.findIndex((x) => x.id === next.id) : -1;
      if (i >= 0) music.playQueue(audio, audio.indexOf(tracks[i]));
      else if (next) music.playQueue([next], 0);
      else music.playQueue(audio, 0);
    } finally {
      setResuming(false);
    }
  };

  const removeTrack = async (tr: Item) => {
    setEditError(null);
    const before = children.data;
    children.setData((prev) => (prev ? { ...prev, items: prev.items.filter((x) => x.id !== tr.id), total: Math.max(0, prev.total - 1) } : prev));
    try {
      await api.removeFromPlaylist(item.id, tr.id);
      invalidate('playlists');
    } catch (e) {
      children.setData(() => before);
      setEditError(e instanceof Error ? e.message : tx('app.musicDetail.couldNotRemove'));
    }
  };

  /** Move a row up/down: optimistic, and reloaded from the server if the save fails. */
  const moveTrack = async (tr: Item, delta: -1 | 1) => {
    setEditError(null);
    await reorderGuarded(
      reorderGuard.current,
      {
        get: () => children.data?.items ?? [],
        set: (items) => children.setData((prev) => (prev ? { ...prev, items } : prev)),
        save: (ids) => api.reorderPlaylist(item.id, ids),
        onError: (e) => setEditError(e.message),
      },
      (children.data?.items ?? []).findIndex((x) => x.id === tr.id),
      delta,
    );
  };

  const toggleShared = async () => {
    setEditError(null);
    try {
      const u = await api.updatePlaylist(item.id, { shared: !item.shared });
      onItem?.(u);
      invalidate('playlists');
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
    }
  };

  const saveCopy = async () => {
    setEditError(null);
    try {
      const c = await api.copyPlaylist(item.id);
      invalidate('playlists');
      openItem(c);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
    }
  };

  const deletePlaylist = async () => {
    setConfirmDelete(false);
    setEditError(null);
    try {
      await api.deletePlaylist(item.id);
      invalidate('playlists');
      invalidate(`item:${item.id}`);
      if (router.canGoBack()) router.back();
      else router.dismissTo('/(tabs)/libraries');
    } catch (e) {
      setEditError(e instanceof Error ? e.message : tx('app.musicDetail.couldNotDeletePlaylist'));
    }
  };

  /** Mix: the album / playlist in its own order as one continuous Automix mix, Endless after the last track. */
  const [mixing, setMixing] = useState(false);
  const mixAll = async () => {
    setMixing(true);
    try {
      await music.playAsMix({ label: itemTitle(item), items: audio.filter((x) => x.type === 'track') });
    } finally {
      setMixing(false);
    }
  };

  const canMove = perms.canReorder && tracks.length > 1;
  const rowIndex = rowMenu ? tracks.findIndex((x) => x.id === rowMenu.id) : -1;
  const moveOptions = canMove
    ? [
        { key: 'up', label: tx('web.playlist.moveUp'), icon: 'arrow-up' as const, disabled: rowIndex <= 0 },
        { key: 'down', label: tx('web.playlist.moveDown'), icon: 'arrow-down' as const, disabled: rowIndex < 0 || rowIndex >= tracks.length - 1 },
      ]
    : [];

  const playAt = (i: number, shuffle = false) => {
    const tr = tracks[i];
    if (!tr) return;
    if (isAudioItem(tr.type)) music.playQueue(audio, Math.max(0, audio.indexOf(tr)), { shuffle });
    else playItem(tr.id);
  };

  return (
    <FlatList
      data={tracks}
      keyExtractor={(x) => x.id}
      contentContainerStyle={{ paddingBottom: bottomSpace }}
      ListHeaderComponent={
        <Header item={item} subtitle={subtitle}>
          <View style={{ flexDirection: 'row', gap: t.space.sm, marginTop: t.space.sm, flexWrap: 'wrap', justifyContent: headerRow ? 'flex-start' : 'center' }}>
            {isBook ? (
              <Button label={started ? tx('common.resume') : tx('common.play')} icon="play" onPress={() => void playBook()} loading={resuming} disabled={!tracks.length} hasTVPreferredFocus />
            ) : (
              <Button label={tx('common.play')} icon="play" onPress={() => playAt(0)} disabled={!tracks.length} hasTVPreferredFocus />
            )}
            {audio.length > 1 && !isBook ? <Button label={tx('item.shuffle')} icon="shuffle" variant="secondary" onPress={() => playAt(tracks.indexOf(audio[Math.floor(Math.random() * audio.length)]), true)} /> : null}
            {caps.music && (item.type === 'album' || isPlaylist) && audio.some((x) => x.type === 'track') ? <Button label={tx('item.mix')} icon="infinite-outline" variant="secondary" loading={mixing} onPress={() => void mixAll()} accessibilityLabel={tx('app.musicDetail.playAsAContinuous')} /> : null}
            {caps.music && item.type === 'album' && audio.some((x) => x.type === 'track') ? <Button label={tx('app.radio.title')} icon="radio-outline" variant="secondary" onPress={() => openRadio(item)} accessibilityLabel={tx('web.miniPlayer.albumRadio')} /> : null}
            {caps.music && advancedDj && (item.type === 'album' || isPlaylist) && audio.some((x) => x.type === 'track') ? <Button label={tx('app.dj.startDjMix')} icon="disc-outline" variant="secondary" onPress={() => openDj(item)} /> : null}
            {isGenerated ? null : <Button icon={item.userData.favorite ? 'heart' : 'heart-outline'} variant="secondary" onPress={toggleFavorite} accessibilityLabel={tx('item.favourite')} />}
            {caps.downloads && downloads.supported && audio.length ? <Button icon="arrow-down-circle-outline" variant="secondary" onPress={downloadAll} loading={saving} accessibilityLabel={tx('app.musicDetail.downloadAll')} /> : null}
            {remote.enabled && audio.length ? <Button icon="phone-portrait-outline" label={t.isTV ? tx('app.music.playOn') : undefined} variant="secondary" onPress={() => setPlayOnSheet(true)} accessibilityLabel={tx('app.music.playOnAnotherDevice')} /> : null}
            {!isPlaylist && tracks.length ? <Button icon="list-outline" label={t.isTV ? tx('admin.branding.playlist') : undefined} variant="secondary" onPress={() => setPlaylistSheet(true)} accessibilityLabel={tx('item.addToPlaylist')} /> : null}
            {isPlaylist && isSmart && !isGenerated ? <Button icon="options-outline" label={t.isTV ? tx('item.editRules') : undefined} variant="secondary" onPress={() => setEditRules(true)} accessibilityLabel={tx('app.musicDetail.editSmartPlaylistRules')} /> : null}
            {isPlaylist && (perms.canShare || perms.canRename || perms.canCopy || perms.canDelete) ? <Button icon="ellipsis-horizontal" label={t.isTV ? tx('app.musicDetail.playlistActions') : undefined} variant="secondary" onPress={() => setActionsSheet(true)} accessibilityLabel={tx('app.musicDetail.playlistActions')} /> : null}
          </View>
          {isPlaylist && !perms.owner && !isGenerated && item.ownerName ? <T tone="muted" center={!headerRow}>{tx('web.playlist.byOwner', { name: item.ownerName })}</T> : null}
          {!isPlaylist ? <RatingStars rating={item.userData.rating} onRate={setRating} /> : null}
          {editError ? (
            <T tone="danger" weight="600" center={!headerRow}>
              {editError}
            </T>
          ) : null}
          {isSmart && isPlaylist ? (
            <SmartPlaylistSheet
              visible={editRules}
              existing={item}
              onClose={() => setEditRules(false)}
              onSaved={(updated) => {
                onItem?.(updated);
                void children.refresh();
              }}
            />
          ) : null}
          {remote.enabled ? <PlayOnSheet visible={playOnSheet} what={{ itemId: item.id, title: item.title }} onClose={() => setPlayOnSheet(false)} /> : null}
          <AddToPlaylistSheet visible={playlistSheet} title={itemTitle(item)} getItemIds={() => tracks.map((x) => x.id)} kind="music" onClose={() => setPlaylistSheet(false)} />
          <OptionSheet
            visible={actionsSheet}
            title={itemTitle(item)}
            options={[
              ...(perms.canShare ? [{ key: 'share', label: tx('web.playlist.share'), description: item.shared ? tx('web.playlist.sharedNote') : undefined, icon: (item.shared ? 'people' : 'people-outline') as 'people', selected: !!item.shared }] : []),
              ...(perms.canRename ? [{ key: 'rename', label: tx('web.playlist.rename'), icon: 'create-outline' as const }] : []),
              ...(perms.canCopy ? [{ key: 'copy', label: tx('web.playlist.saveCopy'), icon: 'copy-outline' as const }] : []),
              ...(perms.canDelete ? [{ key: 'delete', label: tx('app.musicDetail.deletePlaylist'), icon: 'trash-outline' as const, destructive: true }] : []),
            ]}
            onSelect={(k) => {
              setActionsSheet(false);
              if (k === 'share') void toggleShared();
              else if (k === 'rename') setRenameOpen(true);
              else if (k === 'copy') void saveCopy();
              else if (k === 'delete') setConfirmDelete(true);
            }}
            onClose={() => setActionsSheet(false)}
          />
          {perms.canRename ? <RenamePlaylistSheet visible={renameOpen} item={item} onClose={() => setRenameOpen(false)} onSaved={(u) => { onItem?.(u); invalidate('playlists'); }} /> : null}
          {/* Songs get the song menu (with Move up / down on a playlist you can reorder); other rows only the moves. */}
          <SongMenu
            song={rowMenu?.type === 'track' ? rowMenu : null}
            hereId={item.id}
            extra={moveOptions}
            onExtra={(k, row) => void moveTrack(row, k === 'up' ? -1 : 1)}
            onClose={() => setRowMenu(null)}
          />
          <OptionSheet
            visible={!!rowMenu && rowMenu.type !== 'track'}
            title={rowMenu?.title}
            options={moveOptions}
            onSelect={(k) => {
              const row = rowMenu;
              setRowMenu(null);
              if (row) void moveTrack(row, k === 'up' ? -1 : 1);
            }}
            onClose={() => setRowMenu(null)}
          />
          <OptionSheet
            visible={confirmDelete}
            title={tx('app.musicDetail.delete', { title: itemTitle(item) })}
            options={[
              { key: 'delete', label: tx('app.musicDetail.deletePlaylist'), description: tx('app.musicDetail.theMediaItselfIs'), icon: 'trash-outline', destructive: true },
              { key: 'cancel', label: tx('player.cancel'), icon: 'close' },
            ]}
            onSelect={(k) => (k === 'delete' ? void deletePlaylist() : setConfirmDelete(false))}
            onClose={() => setConfirmDelete(false)}
          />
        </Header>
      }
      ListEmptyComponent={
        children.loading ? (
          <ActivityIndicator color={t.colors.primary} />
        ) : children.error && !children.data ? (
          <ErrorState error={children.error} onRetry={children.refresh} />
        ) : (
          <T tone="muted" style={{ textAlign: 'center', padding: t.space.lg }}>
            {tx('app.musicDetail.nothingHereYet')}
          </T>
        )
      }
      renderItem={({ item: tr, index }) => (
        <View style={{ paddingHorizontal: t.space.gutter - t.space.sm, flexDirection: 'row', alignItems: 'center', gap: t.space.xs }}>
          <TrackRow track={tr} index={index} onPress={() => playAt(index)} showArt={isPlaylist} playingId={music.current?.id} />
          {tr.type === 'track' ? (
            <LikeButton
              item={tr}
              // Liked Songs lists what is liked: un-hearting takes the row away at once; if the server refuses it comes back.
              onChange={isLiked ? (fav) => (fav ? void children.refresh() : children.setData((d) => (d ? { ...d, items: d.items.filter((x) => x.id !== tr.id), total: Math.max(0, d.total - 1) } : d))) : undefined}
            />
          ) : null}
          {tr.type === 'track' || canMove ? <SongMenuButton onPress={() => setRowMenu(tr)} label={tr.type === 'track' ? undefined : tx('web.playlist.dragReorder')} /> : null}
          {perms.owner && isPlaylist && !isSmart && !isGenerated ? (
            <Focusable onPress={() => void removeTrack(tr)} ringRadius={999} accessibilityLabel={tx('app.musicDetail.removeFromPlaylist', { title: tr.title })} style={{ padding: t.isTV ? t.s(10) : 8, borderRadius: 999 }}>
              {({ focused }) => <Icon name="remove-circle-outline" size={t.isTV ? t.s(24) : 22} color={focused ? t.colors.danger : t.colors.textMuted} />}
            </Focusable>
          ) : null}
        </View>
      )}
      ListFooterComponent={similar.data?.length ? <View style={{ marginTop: t.space.xl }}><ItemRow title={tx('app.musicDetail.similarAlbums')} items={similar.data} variant="square" /></View> : undefined}
    />
  );
}

/** Rename + description dialog for an owned plain playlist (PATCH /playlists/:id). */
function RenamePlaylistSheet({ visible, item, onClose, onSaved }: { visible: boolean; item: Item; onClose: () => void; onSaved: (u: Item) => void }) {
  const api = useApi();
  const [title, setTitle] = useState(item.title);
  const [overview, setOverview] = useState(item.overview ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  React.useEffect(() => {
    if (visible) {
      setTitle(item.title);
      setOverview(item.overview ?? '');
      setErr(null);
    }
  }, [visible, item.title, item.overview]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      onSaved(await api.updatePlaylist(item.id, { title: title.trim(), overview: overview.trim() || null }));
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} title={tx('web.playlist.renameTitle')} onClose={onClose}>
      <Input label={tx('admin.branding.title')} value={title} onChangeText={setTitle} autoFocus returnKeyType="done" />
      <Input label={tx('web.playlist.description')} value={overview} onChangeText={setOverview} multiline />
      {err ? <T tone="danger" weight="600">{err}</T> : null}
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
        <Button label={tx('player.cancel')} variant="secondary" onPress={onClose} />
        <Button label={tx('settings.audio.save')} onPress={() => void save()} loading={busy} disabled={!title.trim()} />
      </View>
    </Sheet>
  );
}

export function ArtistDetail({ item, onUserData }: { item: Item; onUserData: (ud: UserItemData) => void }) {
  const t = useTheme();
  const headerRow = useHeaderRow();
  const bottomSpace = useStackBottomSpace(t.space.xxl * 3);
  const api = useApi();
  const caps = useCapabilities();
  const downloads = useDownloads();
  const music = useMusic();
  const albums = useQuery(`children:${item.id}`, (a) => a.children(item.id, { sort: 'year', order: 'desc', limit: 200 }));
  const similar = useQuery(`similar:${item.id}`, (a) => a.similar(item.id, 12), { staleMs: 300000 });
  const { toggleFavorite, setRating } = useUserDataActions(item, onUserData);
  const advancedDj = useAdvancedDj();
  const list = albums.data?.items ?? [];

  const playAll = async (shuffle: boolean) => {
    // Offline: play downloaded tracks by this artist without waiting on the server.
    const localTracks = () =>
      downloads.records
        .filter((r) => r.state === 'done' && r.item.type === 'track' && r.item.grandparentId === item.id)
        .map((r) => r.item);
    const tracks = caps.offline
      ? localTracks()
      : await api
          .items({ ancestorId: item.id, type: 'track', sort: 'index', order: 'asc', limit: 500 })
          .then((r) => r.items)
          .catch(() => localTracks());
    if (tracks.length) music.playQueue(tracks, shuffle ? Math.floor(Math.random() * tracks.length) : 0, { shuffle });
  };

  /** Mix: every track of the artist in the server's smart order (tempo, key, energy), paged in as it plays. */
  const [mixing, setMixing] = useState(false);
  const mixArtist = async () => {
    setMixing(true);
    try {
      await music.playAsMix({ label: item.title, source: { type: 'artist', id: item.id } });
    } finally {
      setMixing(false);
    }
  };

  const cols = t.isTV ? 6 : t.wide ? 4 : 2;
  const w = Math.floor((t.width - t.space.gutter * 2 - t.card.gap * (cols - 1)) / cols);
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: bottomSpace }}>
      <Header item={item} subtitle={tx('app.musicDetail.albums', { list: list.length })}>
        <View style={{ flexDirection: 'row', gap: t.space.sm, marginTop: t.space.sm, flexWrap: 'wrap', justifyContent: headerRow ? 'flex-start' : 'center' }}>
          <Button label={tx('common.play')} icon="play" onPress={() => playAll(false)} disabled={!list.length} hasTVPreferredFocus />
          <Button label={tx('item.shuffle')} icon="shuffle" variant="secondary" onPress={() => playAll(true)} disabled={!list.length} />
          <Button label={tx('item.mix')} icon="infinite-outline" variant="secondary" loading={mixing} onPress={() => void mixArtist()} disabled={!list.length} accessibilityLabel={tx('app.musicDetail.playAsAContinuous')} />
          <Button label={tx('app.radio.title')} icon="radio-outline" variant="secondary" onPress={() => openRadio(item)} disabled={!list.length} accessibilityLabel={tx('web.miniPlayer.artistRadio')} />
          {advancedDj ? <Button label={tx('app.dj.startDjMix')} icon="disc-outline" variant="secondary" onPress={() => openDj(item)} disabled={!list.length} /> : null}
          <Button icon={item.userData.favorite ? 'heart' : 'heart-outline'} variant="secondary" onPress={toggleFavorite} accessibilityLabel={tx('item.favourite')} />
        </View>
        <RatingStars rating={item.userData.rating} onRate={setRating} />
      </Header>
      {item.overview ? (
        <T tone="muted" numberOfLines={5} style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
          {item.overview}
        </T>
      ) : null}
      {/* Discography by release type, Appears on and Missing (web ArtistMusic); the plain album grid until it loads. */}
      <ArtistDiscography
        artist={item}
        fallback={
          <>
            {albums.loading && !albums.data ? <ActivityIndicator color={t.colors.primary} style={{ marginBottom: t.space.xl }} /> : null}
            {albums.error && !albums.data ? <ErrorState error={albums.error} onRetry={albums.refresh} /> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.card.gap, paddingHorizontal: t.space.gutter, marginBottom: t.space.xl, rowGap: t.space.lg }}>
              {list.map((al) => (
                <MediaCard key={al.id} item={al} variant="square" width={w} onPress={openItem} />
              ))}
            </View>
          </>
        }
      />
      <RelatedArtists artist={item} />
      {similar.data?.length ? <ItemRow title={tx('app.musicDetail.similarArtists')} items={similar.data} variant="square" /> : null}
    </ScrollView>
  );
}
