/** A person from Discover (web pages/DiscoverPerson.tsx): photo, facts, biography and their films / shows to request. */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { DiscoverPerson, DiscoverResult, MediaRequest } from '@/api/types';
import { seerr } from '@/api/seerr';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { DiscoverCard, RequestSheet } from '@/components/Requests';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { canManageRequests } from '@/utils/requests';
import { t as tr } from '@/i18n';

const keyOf = (r: DiscoverResult) => `${r.mediaType}:${r.tmdbId}`;

export default function PersonScreen() {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const [person, setPerson] = useState<DiscoverPerson | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [selected, setSelected] = useState<DiscoverResult | null>(null);
  const [bioOpen, setBioOpen] = useState(false);
  const load = useCallback(() => {
    setError(null);
    seerr(api)
      .person(id)
      .then(setPerson)
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [api, id]);
  useEffect(load, [load]);

  const update = useCallback((r: DiscoverResult, patch: Partial<DiscoverResult>) => {
    const apply = <X extends DiscoverResult>(x: X): X => (keyOf(x) === keyOf(r) ? { ...x, ...patch } : x);
    setPerson((p) => (p ? { ...p, cast: p.cast.map(apply), crew: p.crew.map(apply) } : p));
    setSelected((s) => (s && keyOf(s) === keyOf(r) ? { ...s, ...patch } : s));
  }, []);
  const onPress = (r: DiscoverResult) => (r.availableItemId && !r.partiallyAvailable ? router.push(`/item/${r.availableItemId}` as never) : setSelected(r));

  const cols = t.isTV ? 7 : t.wide ? 5 : 3;
  const gap = t.card.gap;
  const cardW = Math.floor((t.width - t.space.gutter * 2 - gap * (cols - 1)) / cols);
  const grid = (list: (DiscoverResult & { character?: string | null; job?: string | null })[]) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: t.space.lg, paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
      {list.map((r, i) => (
        <View key={`${keyOf(r)}:${i}`} style={{ width: cardW }}>
          <DiscoverCard result={r} width={cardW} onPress={onPress} />
          {r.character || r.job ? (
            <T variant="caption" tone="muted" numberOfLines={1} style={{ paddingHorizontal: 2 }}>
              {r.character ? tr('web.discoverPerson.as', { character: r.character }) : r.job}
            </T>
          ) : null}
        </View>
      ))}
    </View>
  );

  const p = person;
  const photo = t.isTV ? t.s(160) : 110;
  return (
    <Screen>
      <ScreenHeader title={p?.name ?? tr('nav.discover')} />
      {error && !p ? (
        <ErrorState error={error} onRetry={load} />
      ) : !p ? (
        <Loading />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: bottom }}>
          <View style={{ flexDirection: 'row', gap: t.space.md, paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
            <View style={{ width: photo, height: photo * 1.5, borderRadius: t.radius, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
              {p.profileUrl ? <Img path={p.profileUrl} width={photo * 2} style={{ width: '100%', height: '100%' }} /> : <Icon name="person-outline" size={36} color={t.colors.textMuted} />}
            </View>
            <View style={{ flex: 1, gap: t.space.xs }}>
              <T variant="title">{p.name}</T>
              {[p.knownFor, p.birthday ? [p.birthday, p.placeOfBirth].filter(Boolean).join(', ') : null, p.deathday ? `† ${p.deathday}` : null].filter(Boolean).map((line) => (
                <T key={line!} variant="small" tone="muted">
                  {line}
                </T>
              ))}
            </View>
          </View>
          {p.biography ? (
            <T tone="muted" numberOfLines={bioOpen ? undefined : 5} onPress={() => setBioOpen((v) => !v)} style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
              {p.biography}
            </T>
          ) : null}
          {!p.cast.length && !p.crew.length ? <EmptyState icon="film-outline" title={tr('web.discoverPerson.noTitlesFound')} /> : null}
          {p.cast.length ? (
            <>
              <T variant="heading" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
                {tr('web.discoverPerson.appearances')}
              </T>
              {grid(p.cast)}
            </>
          ) : null}
          {p.crew.length ? (
            <>
              <T variant="heading" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
                {tr('web.discoverPerson.crew')}
              </T>
              {grid(p.crew)}
            </>
          ) : null}
        </ScrollView>
      )}
      <RequestSheet
        result={selected}
        onClose={() => setSelected(null)}
        onRequested={(r: DiscoverResult, req: MediaRequest) => update(r, { requestId: req.id, requestStatus: req.status })}
        onOpenRequests={() => {
          setSelected(null);
          router.push('/requests' as never);
        }}
        onChange={update}
        manager={canManageRequests(user)}
      />
    </Screen>
  );
}
