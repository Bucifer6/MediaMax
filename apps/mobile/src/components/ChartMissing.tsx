/**
 * "Missing from this chart", under a weekly chart playlist's songs (GET /music/charts/:id/missing): the chart's songs
 * the listener can't play, in chart order (rank, cover, title, artist), each with Request for its album (release group,
 * as on New releases) or the album request's status; Request all asks for every requestable album once, one after
 * another, with the row buttons disabled meanwhile. An album someone already requested (or the library already has)
 * shows as Requested (or Available), not as an error. Best effort: nothing shows while it loads, when nothing is
 * missing, or when the server refuses (404 on someone else's playlist, older servers) or fails.
 */
import { useState } from 'react';
import { Alert, View } from 'react-native';
import type { RequestStatus } from '@/api/types';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from './Button';
import { Icon } from './Icon';
import { Img } from './Img';
import { AlbumRequestAction, describeRequestError } from './Requests';
import { T } from './Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { chartRequests, chartRowStatus, requestEach, type ChartLocalStatus, type ChartRequest } from '@/utils/madeForYou';
import { t as tr } from '@/i18n';

export function ChartMissing({ playlistId }: { playlistId: string }) {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  // Fetched afresh each time the playlist opens (requests made elsewhere since show up).
  const q = useQuery(`music:chart-missing:${playlistId}`, (a) => a.chartMissing(playlistId), { staleMs: 0 });
  // Requests made here, by release group: rows follow them at once without reloading the list.
  const [local, setLocal] = useState<ChartLocalStatus>({});
  const [requestingAll, setRequestingAll] = useState(false);
  const entries = q.data?.entries ?? [];
  if (!entries.length) return null;
  const isAdmin = !!user?.isAdmin;
  const setStatus = (releaseGroup: string, status: RequestStatus | 'busy' | null) => setLocal((m) => ({ ...m, [releaseGroup]: status }));
  const send = async (r: ChartRequest) => (await api.createMediaRequest({ mediaType: 'album', externalId: r.releaseGroup, title: r.title })).status;
  // An alert, not a banner: the row pressed may be far down the list (or focused on a TV).
  const alertError = (e: unknown) => {
    const info = describeRequestError(e);
    Alert.alert(info.title, info.message);
  };

  const requestOne = async (r: ChartRequest) => {
    let failure: unknown = null;
    await requestEach([r], send, setStatus, (e) => { failure = e; });
    invalidate('requests:');
    if (failure) alertError(failure);
  };
  const toRequest = chartRequests(entries, local);
  const requestAll = async () => {
    setRequestingAll(true);
    const failures: unknown[] = [];
    try {
      await requestEach(toRequest, send, setStatus, (e) => failures.push(e));
    } finally {
      setRequestingAll(false);
    }
    invalidate('requests:');
    // One alert for the run (the first failure), not one per album.
    if (failures.length) alertError(failures[0]);
  };

  const art = t.s(44);
  return (
    <View style={{ marginTop: t.space.xl, paddingHorizontal: t.space.gutter, gap: t.space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm, flexWrap: 'wrap' }}>
        <T variant="heading" accessibilityRole="header" style={{ flexShrink: 1 }}>{tr('music.made.chartMissing')}</T>
        {toRequest.length || requestingAll ? (
          <Button label={tr('music.made.requestAll')} icon={isAdmin ? 'download-outline' : 'add-circle-outline'} size="sm" variant="secondary" onPress={() => void requestAll()} loading={requestingAll} />
        ) : null}
      </View>
      {entries.map((e) => {
        const status = chartRowStatus(e, local);
        const rg = e.releaseGroup;
        const title = e.album || e.title;
        return (
          <View key={e.rank} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.xs }}>
            <T tone="muted" variant="small" style={{ width: t.s(28), textAlign: 'center' }}>{e.rank}</T>
            <View style={{ width: art, height: art, borderRadius: 6, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceAlt }}>
              <Icon name="musical-notes" size={t.isTV ? t.s(18) : 16} color={t.colors.textMuted} />
              {e.coverUrl ? <Img path={e.coverUrl} width={44} style={{ position: 'absolute', top: 0, left: 0, width: art, height: art }} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <T weight="600" numberOfLines={1}>{e.title}</T>
              <T variant="caption" tone="muted" weight="500" numberOfLines={1} style={{ letterSpacing: 0 }}>{e.album ? `${e.artist} · ${e.album}` : e.artist}</T>
            </View>
            {rg && (status || e.request.canRequest) ? (
              <AlbumRequestAction status={status} isAdmin={isAdmin} title={title} onRequest={() => void requestOne({ releaseGroup: rg, title })} disabled={requestingAll} />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
