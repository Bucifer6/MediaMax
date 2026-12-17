import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import type { Item, UserItemData } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Screen } from '@/components/Screen';
import { ErrorState, Loading } from '@/components/States';
import { CollectionDetail } from '@/screens/detail/CollectionDetail';
import { ArtistDetail, TrackListDetail } from '@/screens/detail/MusicDetail';
import { PodcastDetail } from '@/screens/detail/PodcastDetail';
import { ShowDetail } from '@/screens/detail/ShowDetail';
import { VideoDetail } from '@/screens/detail/VideoDetail';
import { useDownloads } from '@/state/downloads';
import { useCapabilities } from '@/state/session';
import { on } from '@/utils/events';
import { t as tr } from '@/i18n';

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const caps = useCapabilities();
  const downloadedItem = useDownloads().get(id)?.item ?? null;
  const q = useQuery(caps.offline && downloadedItem ? null : `item:${id}`, (api) => api.item(id), { staleMs: 10000 });
  const item = q.data ?? downloadedItem;
  // Seasons render inside their show with that season selected.
  const parentShow = useQuery(item?.type === 'season' && item.parentId ? `item:${item.parentId}` : null, (api) => api.item(item!.parentId!));

  const { setData, refresh } = q;
  const setUserData = useCallback((ud: UserItemData) => setData((prev) => (prev ? { ...prev, userData: ud } : prev)), [setData]);
  useEffect(() => on('userdata', (e) => e.itemId === id && setUserData(e.userData)), [id, setUserData]);
  // Refresh resume position / progress when returning from the player (skip the initial mount fetch).
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current && !caps.offline) void refresh();
      focusedOnce.current = true;
    }, [refresh, caps.offline]),
  );

  // A track / audiobook part / podcast episode opens its album, book or show.
  useEffect(() => {
    if ((item?.type === 'track' || item?.type === 'bookpart' || item?.type === 'podcastepisode') && item.parentId) router.replace(`/item/${item.parentId}` as never);
  }, [item]);

  return <Screen padTop={false}>{render()}</Screen>;

  function render() {
    if (q.loading && !item) return <Loading />;
    if (q.error && !item) return <ErrorState error={q.error} onRetry={q.refresh} />;
    if (!item) return null;
    switch (item.type) {
      case 'show':
        return <ShowDetail show={item} onUserData={setUserData} />;
      case 'season':
        // Without a show (or when it fails to load) say so, instead of spinning forever.
        if (!item.parentId) return <ErrorState error={tr('item.notFound')} />;
        if (parentShow.error && !parentShow.data) return <ErrorState error={parentShow.error} onRetry={parentShow.refresh} />;
        return parentShow.data ? <ShowDetail show={parentShow.data as Item} initialSeasonId={item.id} onUserData={(ud) => parentShow.setData((prev) => (prev ? { ...prev, userData: ud } : prev))} /> : <Loading />;
      case 'album':
      case 'audiobook':
      case 'playlist':
        return <TrackListDetail item={item} onUserData={setUserData} onItem={(it) => setData((prev) => (prev ? { ...prev, ...it, userData: it.userData ?? prev.userData } : it))} />;
      case 'artist':
        return <ArtistDetail item={item} onUserData={setUserData} />;
      case 'collection':
        return <CollectionDetail item={item} onUserData={setUserData} />;
      case 'podcast':
        return <PodcastDetail item={item} onUserData={setUserData} />;
      case 'track':
      case 'bookpart':
      case 'podcastepisode':
        // The effect above replaces this screen with the parent; one without a parent has nowhere to go.
        return item.parentId ? <Loading /> : <ErrorState error={tr('item.notFound')} />;
      default:
        return <VideoDetail item={item} onUserData={setUserData} />;
    }
  }
}
