import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { Alert, BackHandler, FlatList, View } from 'react-native';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { ProgressBar } from '@/components/ProgressBar';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { useTabBarSpace, useVisibleTabs } from '@/components/TabBar';
import { T } from '@/components/Text';
import { qualityLabel, useDownloads, type DownloadRecord } from '@/state/downloads';
import { useDownloadedLists } from '@/state/downloadedLists';
import { playableLists } from '@/utils/savedLists';
import { ownerOf } from '@/state/downloadScope';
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

export default function DownloadsScreen() {
  const scrollRef = useTabScrollRef<FlatList<(typeof list)[number]>>();
  const t = useTheme();
  const caps = useCapabilities();
  const { retry: reconnect, server, user } = useSession();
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
  const goBack = useCallback(() => router.navigate(tabHref(backFromTab('downloads') ?? (hasMore ? 'more' : 'settings')) as never), [hasMore]);
  useFocusEffect(
    useCallback(() => {
      if (isTab || t.isTV) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => sub.remove();
    }, [isTab, t.isTV, goBack]),
  );
  const list = [...downloads.records].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Albums and playlists saved with Download all: played whole, in their order, from the phone.
  const owner = useMemo(() => ownerOf(server?.id, user?.id), [server?.id, user?.id]);
  const saved = useDownloadedLists(owner);
  const done = useMemo(() => new Map(downloads.records.filter((r) => r.state === 'done' && r.fileUri).map((r) => [r.id, r] as const)), [downloads.records]);
  const lists = useMemo(() => playableLists(saved.lists, new Map([...done].map(([id, r]) => [id, r.item]))), [saved.lists, done]);
  const removeList = (id: string, title: string, trackIds: string[]) =>
    Alert.alert(tr('app.downloads.removeDownload'), title, [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('item.remove'),
        style: 'destructive',
        onPress: () => {
          for (const tid of trackIds) if (downloads.get(tid)) downloads.remove(tid);
          saved.forget(id);
        },
      },
    ]);
  const listsHeader = lists.length ? (
    <View style={{ gap: t.space.sm, marginBottom: t.space.md }}>
      <T variant="small" weight="700" tone="muted">
        {tr('app.downloads.albumsAndPlaylists')}
      </T>
      {lists.map(({ list: l, tracks }) => {
        const art = done.get(tracks[0].id)?.posterUri;
        return (
          <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <Focusable onPress={() => musicRef.current.playQueue(tracks, 0)} containerStyle={{ flex: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
              <View style={{ width: 64, height: 64, borderRadius: t.radius / 2, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                {art ? <Img path={art} style={{ width: '100%', height: '100%' }} /> : <Icon name={l.type === 'album' ? 'disc-outline' : 'list-outline'} color={t.colors.textMuted} />}
                <View style={{ position: 'absolute', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, padding: 6 }}>
                  <Icon name="play" size={16} color="#fff" />
                </View>
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <T weight="700" numberOfLines={1}>
                  {l.title}
                </T>
                <T variant="small" tone="muted" numberOfLines={1}>
                  {[l.subtitle, tr('app.musicDetail.songs', { count: tracks.length })].filter(Boolean).join(' · ')}
                </T>
              </View>
            </Focusable>
            <Button icon="trash-outline" variant="secondary" onPress={() => removeList(l.id, l.title, l.trackIds)} accessibilityLabel={tr('item.remove')} />
          </View>
        );
      })}
    </View>
  ) : null;

  const open = (r: DownloadRecord) => {
    if (r.state !== 'done') return;
    if (isAudioItem(r.item.type)) {
      // Music plays as a queue of downloaded songs; spoken audio plays on its own (and resumes).
      const tracks = r.item.type === 'track' ? list.filter((x) => x.state === 'done' && x.item.type === 'track').map((x) => x.item) : [r.item];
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
        <FlatList
          ref={scrollRef}
          data={list}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={listsHeader ?? undefined}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.sm }}
          renderItem={({ item: r }) => {
            const square = isAudioItem(r.item.type) || r.item.type === 'album';
            const w = square ? 64 : 112;
            const h = square ? 64 : 63;
            return (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <Focusable onPress={() => open(r)} onLongPress={() => r.state === 'done' && router.push(`/item/${r.id}` as never)} containerStyle={{ flex: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
                  <View style={{ width: w, height: h, borderRadius: t.radius / 2, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                    {r.posterUri || r.backdropUri ? <Img path={(square ? r.posterUri : r.backdropUri ?? r.posterUri)!} style={{ width: '100%', height: '100%' }} /> : <Icon name="film-outline" color={t.colors.textMuted} />}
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
                            ? tr('app.downloads.waiting', { value: r.quality && r.quality !== 'original' ? ` · ${qualityLabel(r.quality)}` : '' })
                            : r.total
                              ? tr('web.dj.of', { value: formatBytes(r.bytes), value2: formatBytes(r.total) })
                              : tr('app.downloads.bytesDownloaded', { size: formatBytes(r.bytes) || '0 B' }) + (r.quality && r.quality !== 'original' ? ` ${tr('app.downloads.convertingTo', { value: qualityLabel(r.quality) })}` : '')}
                        </T>
                      </>
                    ) : r.state === 'error' ? (
                      <T variant="caption" tone="danger">
                        {r.error ?? tr('admin.serverImport.failed')}
                      </T>
                    ) : (
                      <T variant="caption" tone="muted">
                        {formatBytes(r.bytes)}
                        {r.quality && r.quality !== 'original' ? ` · ${qualityLabel(r.quality)}` : ''}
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
          }}
        />
      )}
    </Screen>
  );
}
