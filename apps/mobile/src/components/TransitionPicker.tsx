import { View } from 'react-native';
import type { DjTransitionPreference } from '@/api/types';
import { t as tx } from '@/i18n';
import { useTheme } from '@/theme';
import { Chip } from './Chip';
import { T } from './Text';

const TRANSITIONS: { key: DjTransitionPreference; label: string; hint: string }[] = [
  { key: 'auto', get label() { return tx('player.auto'); }, get hint() { return tx('web.dj.picksPerPairOf'); } },
  { key: 'smooth', get label() { return tx('settings.smooth'); }, get hint() { return tx('app.playback.longGentleBlends'); } },
  { key: 'energetic', get label() { return tx('settings.energetic'); }, get hint() { return tx('app.playback.shortBlendsAndQuick'); } },
  { key: 'minimal', get label() { return tx('settings.minimal'); }, get hint() { return tx('web.dj.shortPlainCrossfades'); } },
];

export function transitionLabel(style?: DjTransitionPreference) {
  return TRANSITIONS.find((x) => x.key === style)?.label;
}

export function TransitionPicker({ value, onChange, onDark }: { onDark?: boolean; value: DjTransitionPreference; onChange: (v: DjTransitionPreference) => void }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.sm }}>
      <T variant="caption" tone="muted" color={onDark ? 'rgba(255,255,255,0.75)' : undefined} style={{ textTransform: 'uppercase' }}>{tx('web.dj.transitions')}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {TRANSITIONS.map((x) => (
          <Chip key={x.key} label={x.label} selected={value === x.key} onPress={() => onChange(x.key)} />
        ))}
      </View>
      <T variant="small" tone="muted" color={onDark ? 'rgba(255,255,255,0.75)' : undefined}>{TRANSITIONS.find((x) => x.key === value)?.hint}</T>
    </View>
  );
}
