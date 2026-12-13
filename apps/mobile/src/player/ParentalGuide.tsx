/**
 * The content rating and parental guide severities for a few seconds once a title starts playing
 * (Settings → Playback → "Parental guide when a title starts"). Same rules as the web player's card.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ParentalGuide, ParentalSeverity } from '@/api/types';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const LABEL: Record<ParentalGuide['categories'][number]['category'], string> = {
  get violence() { return tr('web.segmentTools.violence'); }, get nudity() { return tr('web.segmentTools.sexNudity'); }, get profanity() { return tr('app.parentalGuide.profanity'); }, get alcohol() { return tr('web.segmentTools.alcoholDrugs'); }, get frightening() { return tr('web.segmentTools.frighteningScenes'); },
};
const COLOR = { none: '#ffffff', mild: '#b9e6a1', moderate: '#ffd479', severe: '#ff8f8f' } as const;
const SEVERITY: Record<ParentalSeverity, string | null> = {
  none: null, get mild() { return tr('app.parentalGuide.mild'); }, get moderate() { return tr('app.parentalGuide.moderate'); }, get severe() { return tr('app.parentalGuide.severe'); },
};
const SHOW_MS = 8000;

export function ParentalGuideCard({ itemId, positionMs }: { itemId: string; positionMs: number }) {
  const t = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const [guide, setGuide] = useState<ParentalGuide | null>(null);
  const [shownAt, setShownAt] = useState<number | null>(null);
  useEffect(() => {
    setGuide(null);
    setShownAt(null);
    const ctrl = new AbortController();
    api.parentalGuide(itemId, ctrl.signal).then(setGuide).catch(() => undefined);
    return () => ctrl.abort();
  }, [api, itemId]);
  // Counts from the first frame, so a slow start doesn't use up the card's time.
  useEffect(() => {
    if (guide && shownAt == null && positionMs > 0) setShownAt(positionMs);
  }, [guide, positionMs, shownAt]);
  if (!guide || shownAt == null || positionMs < shownAt || positionMs - shownAt > SHOW_MS) return null;
  const notable = guide.categories.filter((c) => c.severity !== 'none');
  if (!guide.contentRating && !notable.length) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: t.isTV ? t.s(120) : Math.max(insets.top, 16) + 74, left: t.isTV ? t.space.gutter : Math.max(insets.left, 16), maxWidth: t.isTV ? t.s(460) : 280, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 12, padding: 12, gap: 6 }}>
      {guide.contentRating ? (
        <View style={{ alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 }}>
          <T weight="800" color="#fff">{guide.contentRating}</T>
        </View>
      ) : null}
      {notable.map((c) => (
        <View key={c.category} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
          <T variant="small" color="#fff">{LABEL[c.category]}</T>
          <T variant="small" weight="700" color={COLOR[c.severity]}>{SEVERITY[c.severity] ?? c.severity}</T>
        </View>
      ))}
    </View>
  );
}
