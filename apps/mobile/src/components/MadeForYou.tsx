import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import type { Item, MadeForYouLock, NewReleaseSummary } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { lockedLines, madeForYouVisible, NEW_RELEASES_ROUTE } from '@/utils/madeForYou';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { Img } from './Img';
import { MediaCard } from './MediaCard';
import { RowHeader } from './Row';
import { T } from './Text';
import { t as tr } from '@/i18n';

/**
 * New releases: how many new albums / singles by the listener's artists; opens the list (with Request). Focusing it
 * reports `null` (no item) so a TV spotlight stops showing the previously focused playlist.
 */
function NewReleasesCard({ summary, onFocusItem }: { summary: NewReleaseSummary; onFocusItem?: (i: Item | null) => void }) {
  const t = useTheme();
  const size = t.card.squareSize;
  const label = tr('music.made.newReleasesCount', { count: summary.count });
  return (
    <Focusable
      onPress={() => router.push(NEW_RELEASES_ROUTE as never)}
      onFocus={() => onFocusItem?.(null)}
      accessibilityRole="button"
      accessibilityLabel={`${tr('music.made.newReleasesToRequest')}: ${label}`}
      ringRadius={t.radius}
      style={{ width: size, gap: 6 }}
    >
      {summary.artUrl ? (
        <View style={{ width: size, height: size, borderRadius: t.radius, overflow: 'hidden' }}>
          <Img path={summary.artUrl} width={size} style={{ width: '100%', height: '100%' }} />
          <View style={{ position: 'absolute', top: 6, right: 6, minWidth: 26, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 13, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.62)' }}>
            <T variant="small" weight="800" color="#fff">{summary.count}</T>
          </View>
        </View>
      ) : (
        <View style={{ width: size, height: size, borderRadius: t.radius, alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: t.alpha(t.colors.primary, t.dark ? 0.22 : 0.14) }}>
          <Icon name="sparkles" size={t.isTV ? t.s(30) : 26} color={t.colors.primary} />
          <T variant="title">{summary.count}</T>
        </View>
      )}
      <T variant="small" weight="700" numberOfLines={1}>{tr('music.made.newReleasesToRequest')}</T>
      <T variant="caption" tone="muted" numberOfLines={2}>{label}</T>
    </Focusable>
  );
}

/** What unlocks the mixes a listener can't have yet ("Play more music to get Daily Mixes"). */
function Explainer({ locked }: { locked?: readonly MadeForYouLock[] }) {
  const t = useTheme();
  const lines = lockedLines(locked);
  if (!lines.length) return null;
  const h = t.card.squareSize;
  const label = [tr('music.made.unlockTitle'), ...lines.map((k) => tr(k))].join('. ');
  const style = { width: Math.round(h * 1.7), minHeight: h, padding: t.space.md, gap: t.space.xs, borderRadius: t.radius, justifyContent: 'center' as const, backgroundColor: t.colors.surfaceAlt, borderWidth: 1, borderColor: t.alpha(t.colors.primary, 0.3) };
  const body = (
    <>
      <Icon name="musical-notes" size={t.isTV ? t.s(24) : 20} color={t.colors.primary} />
      <T variant="small" weight="700">{tr('music.made.unlockTitle')}</T>
      {lines.map((k) => (
        <T key={k} variant="caption" tone="muted">{`• ${tr(k)}`}</T>
      ))}
    </>
  );
  // TV scrolls a row by following focus: a card that can't take focus could never be brought fully on screen.
  if (t.isTV) {
    return (
      <Focusable focusScale={1.03} ringRadius={t.radius} accessibilityLabel={label} style={style}>
        {body}
      </Focusable>
    );
  }
  return (
    <View accessible accessibilityLabel={label} style={style}>
      {body}
    </View>
  );
}

/** Liked Songs and the listener's mixes, then the New releases card and the explainer (Home, music library, Library tab). */
export function MadeForYouRow({ title, items, newReleases, locked, onFocusItem, inset = true }: {
  title: string;
  items: Item[];
  newReleases?: NewReleaseSummary | null;
  locked?: readonly MadeForYouLock[];
  /** A card got focus (TV): its item, or null for the New releases card. */
  onFocusItem?: (i: Item | null) => void;
  /** false inside a list that already pads the sides. */
  inset?: boolean;
}) {
  const t = useTheme();
  if (!madeForYouVisible({ items, newReleases, locked })) return null;
  return (
    <View style={{ marginBottom: t.space.lg, marginHorizontal: inset ? 0 : -t.space.gutter }}>
      <RowHeader title={title} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.card.gap, paddingVertical: t.isTV ? t.s(14) : 0, alignItems: 'flex-start' }}>
        {items.map((it) => <MediaCard key={it.id} item={it} variant="square" onFocusItem={onFocusItem} />)}
        {newReleases ? <NewReleasesCard summary={newReleases} onFocusItem={onFocusItem} /> : null}
        <Explainer locked={locked} />
      </ScrollView>
    </View>
  );
}

/** The music library's Made for you row, fetched on its own. */
export function MadeForYouSection({ inset }: { inset?: boolean }) {
  const { features } = useSession();
  const q = useQuery(features.music ? 'music:made-for-you' : null, (api) => api.madeForYou());
  const d = q.data;
  if (!d) return null;
  return <MadeForYouRow title={tr('home.row.madeForYou')} items={d.playlists} newReleases={d.newReleases} locked={d.locked} inset={inset} />;
}
