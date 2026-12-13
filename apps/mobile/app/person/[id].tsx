/** A person from Discover (web pages/DiscoverPerson.tsx): photo, facts, biography and their films / shows to request. */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import type { DiscoverPerson, DiscoverResult, MediaRequest } from '@/api/types';
import { seerr } from '@/api/seerr';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { DiscoverCard, RequestSheet } from '@/components/Requests';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { creditRows, personFacts, type CreditRow } from '@/utils/person';
import { canManageRequests } from '@/utils/requests';
import { t as tr } from '@/i18n';

const keyOf = (r: DiscoverResult) => `${r.mediaType}:${r.tmdbId}`;
type Credit = DiscoverResult & { character?: string | null; job?: string | null };
/** The biography is clipped to this many lines until opened. */
const BIO_LINES = 5;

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
  const [bioClipped, setBioClipped] = useState(false);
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
  const p = person;
  const rows = useMemo(
    () =>
      p
        ? creditRows<Credit>(
            [
              { key: 'cast', title: tr('web.discoverPerson.appearances'), credits: p.cast },
              { key: 'crew', title: tr('web.discoverPerson.crew'), credits: p.crew },
            ],
            cols,
          )
        : [],
    [p, cols],
  );
  const renderRow = ({ item }: { item: CreditRow<Credit> }) =>
    item.kind === 'heading' ? (
      <T variant="heading" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
        {item.title}
      </T>
    ) : (
      <View style={{ flexDirection: 'row', gap, paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
        {item.cards.map((r, i) => (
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

  const photo = t.isTV ? t.s(160) : 110;
  return (
    <Screen>
      <ScreenHeader title={p?.name ?? tr('nav.discover')} />
      {error && !p ? (
        <ErrorState error={error} onRetry={load} />
      ) : !p ? (
        <Loading />
      ) : (
        // A list, not a ScrollView: well-known actors have up to 140 credits, each with a poster.
        <FlatList
          data={rows}
          keyExtractor={(row) => row.key}
          renderItem={renderRow}
          initialNumToRender={6}
          contentContainerStyle={{ paddingBottom: bottom }}
          ListEmptyComponent={<EmptyState icon="film-outline" title={tr('web.discoverPerson.noTitlesFound')} />}
          ListHeaderComponent={
            <>
              <View style={{ flexDirection: 'row', gap: t.space.md, paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
                <View style={{ width: photo, height: photo * 1.5, borderRadius: t.radius, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                  {p.profileUrl ? <Img path={p.profileUrl} width={photo * 2} style={{ width: '100%', height: '100%' }} /> : <Icon name="person-outline" size={36} color={t.colors.textMuted} />}
                </View>
                <View style={{ flex: 1, gap: t.space.xs }}>
                  <T variant="title">{p.name}</T>
                  {personFacts(p).map((line) => (
                    <T key={line} variant="small" tone="muted">
                      {line}
                    </T>
                  ))}
                </View>
              </View>
              {p.biography ? (
                <View style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg, gap: t.space.xs }}>
                  <T
                    tone="muted"
                    numberOfLines={bioOpen ? undefined : BIO_LINES}
                    // Clipped (or exactly filling the lines): offer "Read more". Platforms differ in whether the lines
                    // past the clip are reported, so reaching the limit counts.
                    onTextLayout={bioOpen ? undefined : (e) => setBioClipped(e.nativeEvent.lines.length >= BIO_LINES)}
                    onPress={() => setBioOpen((v) => !v)}
                  >
                    {p.biography}
                  </T>
                  {/* TV keeps the clipped biography without an extra focus stop. */}
                  {bioClipped && !t.isTV ? (
                    <Focusable onPress={() => setBioOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: bioOpen }} containerStyle={{ alignSelf: 'flex-start' }} style={{ paddingVertical: t.space.xs }}>
                      <T variant="small" tone="primary" weight="700">
                        {bioOpen ? tr('app.person.bioLess') : tr('app.person.bioMore')}
                      </T>
                    </Focusable>
                  ) : null}
                </View>
              ) : null}
            </>
          }
        />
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
