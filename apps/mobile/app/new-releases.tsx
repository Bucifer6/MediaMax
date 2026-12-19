/**
 * New releases (from the Made for you card): this week's albums, EPs and singles by the artists the listener plays
 * that the server doesn't have (GET /music/new-releases, refreshed on Fridays). Each has Request (an album request by
 * release-group MBID, as on the web discography page) or its request's status; no Request when the listener can't
 * request music. The cover opens the artist's page.
 */
import { useRef, useState } from 'react';
import { Alert, FlatList, View } from 'react-native';
import type { NewReleasesResponse, RequestStatus } from '@/api/types';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { describeRequestError, StatusPill } from '@/components/Requests';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { cardGrid } from '@/theme/grid';
import { useGridAnchor } from '@/components/useGridAnchor';
import { openItem } from '@/utils/nav';
import { releaseAction, releaseDay, updatedWhen } from '@/utils/madeForYou';
import { getLocale, t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

type Release = NewReleasesResponse['releases'][number];

const TYPE_LABEL = { album: () => tr('web.smartListModal.album'), ep: () => 'EP', single: () => tr('web.musicBits.single') };

export default function NewReleasesScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const api = useApi();
  const { user, features } = useSession();
  const q = useQuery(features.music ? 'music:new-releases' : null, (a) => a.newReleases());
  const [status, setStatus] = useState<Record<string, RequestStatus | 'busy'>>({});
  const d = q.data;
  const isAdmin = !!user?.isAdmin;
  const when = updatedWhen(d?.updatedAt, new Date(), getLocale());

  const request = async (r: Release) => {
    setStatus((s) => ({ ...s, [r.mbid]: 'busy' }));
    try {
      const req = await api.createMediaRequest({ mediaType: 'album', externalId: r.mbid, title: r.title });
      setStatus((s) => ({ ...s, [r.mbid]: req.status }));
      invalidate('requests:');
      invalidate('music:new-releases');
    } catch (e) {
      setStatus((s) => {
        const next = { ...s };
        delete next[r.mbid];
        return next;
      });
      // An alert, not a banner at the top of the list: the card pressed may be far down (or focused on a TV).
      const info = describeRequestError(e);
      Alert.alert(info.title, info.message);
    }
  };

  // Each cover has a Request button under it: never much narrower than a cover's usual size.
  const { cols, cardWidth: cardW } = cardGrid(t.width - t.space.gutter * 2, t.card.squareSize, t.card.gap, { tv: t.isTV, minCard: Math.round(t.card.squareSize * 0.9) });
  const listRef = useRef<FlatList<Release>>(null);
  const anchor = useGridAnchor(listRef, cols, d?.releases.length ?? 0);

  return (
    <Screen>
      <ScreenHeader title={tr('music.made.newReleasesToRequest')} subtitle={when ? tr('music.newReleases.updated', { when }) : tr('music.newReleases.subtitle')} />
      {!features.music ? (
        <EmptyState icon="musical-notes-outline" title={tr('music.made.newReleasesToRequest')} message={tr('music.newReleases.musicOff')} />
      ) : q.loading && !d ? (
        <Loading />
      ) : !d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refresh()} /> : null
      ) : !d.releases.length ? (
        <EmptyState icon="sparkles-outline" title={tr('music.newReleases.emptyTitle')} message={tr('music.newReleases.emptyMessage')} />
      ) : (
        <FlatList
          ref={listRef}
          key={cols}
          data={d.releases}
          numColumns={cols}
          keyExtractor={(r) => r.mbid}
          columnWrapperStyle={{ gap: t.card.gap }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.isTV ? t.space.lg : t.space.md, paddingTop: t.space.sm }}
          ListHeaderComponent={when ? <T variant="small" tone="muted" style={{ marginBottom: t.space.sm }}>{tr('music.newReleases.subtitle')}</T> : undefined}
          renderItem={({ item, index }) => (
            <ReleaseCard
              r={item}
              width={cardW}
              status={status[item.mbid] ?? item.request?.status ?? null}
              canRequest={d.canRequest}
              isAdmin={isAdmin}
              onRequest={() => void request(item)}
              hasTVPreferredFocus={index === 0}
            />
          )}
          {...anchor}
        />
      )}
    </Screen>
  );
}

function ReleaseCard({ r, width, status, canRequest, isAdmin, onRequest, hasTVPreferredFocus }: {
  r: Release;
  width: number;
  status: RequestStatus | 'busy' | null;
  canRequest: boolean;
  isAdmin: boolean;
  onRequest: () => void;
  hasTVPreferredFocus?: boolean;
}) {
  const t = useTheme();
  const busy = status === 'busy';
  const action = busy ? 'request' : releaseAction(status);
  const type = TYPE_LABEL[r.type]?.() ?? r.type;
  return (
    <View style={{ width, gap: 6 }}>
      <Focusable
        onPress={() => openItem({ id: r.artistId, type: 'artist' })}
        accessibilityRole="button"
        accessibilityLabel={`${r.title}, ${r.artist}`}
        ringRadius={t.radius}
        hasTVPreferredFocus={hasTVPreferredFocus}
        style={{ gap: 6 }}
      >
        <View style={{ width, height: width, borderRadius: t.radius, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceAlt }}>
          <Icon name="musical-notes" size={t.isTV ? t.s(30) : 26} color={t.colors.textMuted} />
          <Img path={r.coverUrl} style={{ position: 'absolute', top: 0, left: 0, width, height: width }} />
        </View>
        <T variant="small" weight="700" numberOfLines={1}>{r.title}</T>
        <T variant="caption" numberOfLines={1}>{r.artist}</T>
        <T variant="caption" tone="muted" numberOfLines={1}>{`${type} · ${releaseDay(r.date, new Date(), getLocale())}`}</T>
      </Focusable>
      {!canRequest ? null : action === 'request' ? (
        <Button
          label={isAdmin ? tr('web.artistMusic.monitorInLidarr') : tr('web.yourDjPanel.request')}
          icon={isAdmin ? 'download-outline' : 'add-circle-outline'}
          size="sm"
          onPress={onRequest}
          loading={busy}
          accessibilityLabel={`${isAdmin ? tr('web.artistMusic.monitorInLidarr') : tr('web.yourDjPanel.request')}: ${r.title}`}
        />
      ) : action === 'available' ? (
        <StatusPill label={tr('web.discoverCards.available')} tone="success" icon="checkmark-done-circle-outline" />
      ) : action === 'requested' ? (
        <StatusPill label={tr('settings.listenbrainz.requested')} tone="warning" icon="time-outline" />
      ) : (
        <StatusPill label={tr('web.artistMusic.inLidarr')} tone="primary" icon="cloud-download-outline" />
      )}
    </View>
  );
}
