import { useDownloads } from '@/state/downloads';
import { openNowPlaying } from '@/utils/nav';
import { View } from 'react-native';
import { useMusic } from '@/state/music';
import { HostCaption } from '@/player/YourDjPanel';
import { useTheme } from '@/theme';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { Img } from './Img';
import { LikeButton } from './LikeButton';
import { ProgressBar } from './ProgressBar';
import { T } from './Text';
import { t as tr } from '@/i18n';
import { ExplicitBadge } from './ExplicitBadge';

/**
 * Persistent now-playing bar: above the tab bar on phones; on TV a compact pill in the top bar (`top`), since a
 * floating bar in the corner covered the end of rows, settings switches and episodes.
 */
export function MiniPlayer({ top = false }: { top?: boolean }) {
  const t = useTheme();
  const m = useMusic();
  const art = useDownloads().artwork(m.current);
  if (!m.current) return null;
  const size = top ? t.s(36) : t.isTV ? t.s(56) : 44;
  return (
    <View style={barStyle(t, top, t.colors.border)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: top ? t.s(4) : t.space.sm }}>
        <Focusable
          containerStyle={{ flex: 1 }}
          onPress={() => openNowPlaying()}
          focusScale={1.03}
          // One summary for screen readers instead of art + two text lines.
          accessibilityLabel={tr('a11y.nowPlaying', { title: [m.current.title, m.current.grandparentTitle ?? m.current.parentTitle].filter(Boolean).join(', ') })}
          accessibilityHint={tr('a11y.opensPlayer')}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}
        >
          <View style={{ width: size, height: size, borderRadius: t.radius / 2, overflow: 'hidden', backgroundColor: t.colors.surface }}>
            {art ? <Img path={art} width={size} style={{ width: '100%', height: '100%' }} /> : <Icon name="musical-notes" />}
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <T variant="small" weight="700" numberOfLines={1} style={{ flexShrink: 1 }}>
                {m.current.title}
              </T>
              <ExplicitBadge item={m.current} />
            </View>
            {top ? null : m.host.caption ? (
              <HostCaption variant="mini" />
            ) : m.blend ? (
              <T variant="caption" tone="primary" numberOfLines={1}>
                {tr('app.music.mixingIntoTitle', { title: m.blend.into.title })}
              </T>
            ) : (
              <T variant="caption" tone="muted" numberOfLines={1}>
                {m.current.grandparentTitle ?? m.current.parentTitle ?? ''}
              </T>
            )}
          </View>
        </Focusable>
        {m.current.type === 'track' && !top ? <LikeButton item={m.current} /> : null}
        {m.host.speaking ? (
          <Focusable onPress={m.host.skip} accessibilityLabel={tr('web.yourDjPanel.skipTalk')} ringRadius={999} style={{ padding: t.isTV ? t.space.xs : t.space.sm, borderRadius: 999 }}>
            <Icon name="mic-off-outline" size={t.isTV ? t.s(24) : 20} color={t.ink.primary} />
          </Focusable>
        ) : null}
        <Focusable onPress={m.toggle} accessibilityLabel={m.playing ? tr('player.pause') : tr('common.play')} ringRadius={999} style={{ padding: t.isTV ? t.space.xs : t.space.sm, borderRadius: 999 }}>
          <Icon name={m.playing ? 'pause' : 'play'} size={t.isTV ? t.s(28) : 26} />
        </Focusable>
        <Focusable onPress={m.next} accessibilityLabel={tr('player.next')} ringRadius={999} style={{ padding: t.isTV ? t.space.xs : t.space.sm, borderRadius: 999 }}>
          <Icon name="play-forward" size={t.isTV ? t.s(26) : 22} />
        </Focusable>
      </View>
      <ProgressBar value={m.durationMs ? m.positionMs / m.durationMs : 0} height={2} style={{ borderRadius: 0 }} track="transparent" />
    </View>
  );
}

/** The bar's frame: phones above the tab bar, the TV top-bar pill (`top`), or the TV corner bar. */
function barStyle(t: ReturnType<typeof useTheme>, top: boolean, border: string) {
  return {
    marginHorizontal: t.isTV ? 0 : t.space.sm,
    marginBottom: t.isTV ? 0 : t.space.xs,
    borderRadius: top ? 999 : t.radius,
    backgroundColor: t.colors.surfaceAlt,
    overflow: 'hidden' as const,
    borderWidth: 1,
    borderColor: border,
    width: top ? t.s(320) : t.isTV ? t.s(420) : undefined,
    shadowColor: '#000',
    shadowOpacity: top ? 0 : 0.35,
    shadowRadius: 16,
    elevation: top ? 0 : 10,
  };
}
