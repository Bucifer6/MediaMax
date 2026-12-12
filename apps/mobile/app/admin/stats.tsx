import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { ServerStats } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon, type IconName } from '@/components/Icon';
import { Img } from '@/components/Img';
import { ProgressBar } from '@/components/ProgressBar';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { platformLabel } from '@/admin/format';
import { axisEvery, barFractions, dayDate, formatMinutes, percentOf } from '@/admin/insights';
import { AdminPage, Body, Card, Heading } from '@/admin/ui';
import { useTheme } from '@/theme';
import { getLocale, t as tr } from '@/i18n';

const RANGES = [7, 30, 90, 365] as const;
type Range = (typeof RANGES)[number];

const METHOD_LABEL: Record<string, () => string> = {
  direct: () => tr('player.method.direct'),
  remux: () => tr('admin.stats.directStreamRemux'),
  transcode: () => tr('admin.stats.transcode'),
  live: () => tr('nav.liveTv'),
  file: () => tr('admin.stats.fromAFile'),
  subsonic: () => 'Subsonic',
};
const EXTRA_PLATFORMS: Record<string, () => string> = {
  tizen: () => tr('admin.stats.samsungTv'),
  webos: () => tr('admin.stats.lgTv'),
  dlna: () => 'DLNA',
  subsonic: () => 'Subsonic',
  desktop: () => tr('admin.stats.desktop'),
};
const platformName = (p: string) => EXTRA_PLATFORMS[p]?.() ?? platformLabel(p);

function shortDate(iso: string, withYear = false): string {
  try {
    return dayDate(iso).toLocaleDateString(getLocale(), withYear ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

function Tile({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  const t = useTheme();
  return (
    <Card accessibilityLabel={`${label}, ${value}`} style={{ flexBasis: '47%', flexGrow: 1, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name={icon} size={16} color={t.colors.textMuted} />
        <T variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </T>
      </View>
      <T variant="heading" numberOfLines={1}>
        {value}
      </T>
    </Card>
  );
}

/** Plays per day as plain vertical bars; scrolls sideways when the range has more days than fit. */
function DayChart({ days }: { days: ServerStats['playsByDay'] }) {
  const t = useTheme();
  const fr = barFractions(days.map((d) => d.plays));
  const every = axisEvery(days.length);
  const barW = days.length <= 31 ? 10 : days.length <= 90 ? 5 : 3;
  const gap = days.length <= 31 ? 4 : 1;
  const H = 140;
  const max = Math.max(0, ...days.map((d) => d.plays));
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {max ? tr('web.cards.playsCount', { count: max }) : ''}
        </T>
        {days.length ? (
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {shortDate(days[0].date, true)} – {shortDate(days[days.length - 1].date, true)}
          </T>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flexGrow: 1 }}>
          <View style={{ height: H, flexDirection: 'row', alignItems: 'flex-end', gap, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
            {days.map((d, i) => (
              <View
                key={d.date}
                accessible
                accessibilityLabel={`${shortDate(d.date, true)}: ${tr('web.cards.playsCount', { count: d.plays })}, ${formatMinutes(d.minutes)}`}
                style={{ width: barW, flexGrow: days.length <= 31 ? 1 : 0, height: Math.max(d.plays ? 3 : 1, fr[i] * H), backgroundColor: d.plays ? t.colors.primary : t.colors.border, borderTopLeftRadius: 2, borderTopRightRadius: 2 }}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap }}>
            {days.map((d, i) => (
              <View key={d.date} style={{ width: barW, flexGrow: days.length <= 31 ? 1 : 0, overflow: 'visible' }}>
                {i % every === 0 ? (
                  <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400', width: 48, fontSize: 10 }}>
                    {shortDate(d.date)}
                  </T>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function HBar({ label, value, fraction, detail, color }: { label: string; value: string; fraction: number; detail?: string; color?: string }) {
  return (
    <View style={{ gap: 4 }} accessible accessibilityLabel={`${label}: ${value}${detail ? `, ${detail}` : ''}`}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <T weight="600" numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </T>
        <T variant="small" tone="muted">
          {value}
        </T>
      </View>
      <ProgressBar value={fraction} height={6} color={color} />
      {detail ? (
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {detail}
        </T>
      ) : null}
    </View>
  );
}

function StatsBody({ s }: { s: ServerStats }) {
  const t = useTheme();
  const totalMethod = s.byMethod.reduce((a, m) => a + m.plays, 0);
  const totalUserMinutes = s.byUser.reduce((a, u) => a + u.minutes, 0);
  const methodColor: Record<string, string> = { direct: t.colors.success, remux: t.colors.accent, transcode: t.colors.warning, live: t.colors.danger };
  const platforms = [...s.byPlatform].sort((a, b) => b.plays - a.plays);
  const maxPlatform = Math.max(1, ...platforms.map((p) => p.plays));
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        <Tile icon="play" label={tr('admin.stats.plays')} value={s.totalPlays.toLocaleString()} />
        <Tile icon="time-outline" label={tr('admin.stats.timePlayed')} value={formatMinutes(s.totalMinutes)} />
        <Tile icon="people-outline" label={tr('admin.stats.activeUsers')} value={s.byUser.filter((u) => u.plays > 0).length.toLocaleString()} />
        <Tile icon="pulse-outline" label={tr('admin.stats.playsPerDay')} value={(s.totalPlays / Math.max(1, s.days)).toFixed(1)} />
      </View>
      {s.totalPlays === 0 ? (
        <EmptyState icon="pulse-outline" title={tr('admin.stats.noPlaysInThis')} message={tr('admin.stats.statisticsAppearHereAs')} />
      ) : (
        <>
          <Heading>{tr('admin.stats.playsPerDay')}</Heading>
          <Card>
            <DayChart days={s.playsByDay} />
          </Card>

          <Heading>{tr('admin.stats.byUser')}</Heading>
          <Card style={{ gap: t.space.md }}>
            {s.byUser.length === 0 ? (
              <T tone="muted">{tr('admin.stats.noUsersPlayedAnything')}</T>
            ) : (
              s.byUser.map((u) => {
                const share = percentOf(u.minutes, totalUserMinutes);
                return (
                  <HBar
                    key={u.userId}
                    label={u.userName}
                    value={`${Math.round(share)}%`}
                    fraction={share / 100}
                    detail={`${tr('web.cards.playsCount', { count: u.plays })} · ${formatMinutes(u.minutes)}`}
                  />
                );
              })
            )}
          </Card>

          <Heading>{tr('player.method')}</Heading>
          <Card style={{ gap: t.space.sm }}>
            {totalMethod === 0 ? (
              <T tone="muted">{tr('admin.stats.noData')}</T>
            ) : (
              <>
                <View
                  accessible
                  accessibilityLabel={s.byMethod.map((m) => `${METHOD_LABEL[m.method]?.() ?? m.method}: ${m.plays}`).join(', ')}
                  style={{ flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', backgroundColor: t.colors.border }}
                >
                  {s.byMethod
                    .filter((m) => m.plays > 0)
                    .map((m) => (
                      <View key={m.method} style={{ flexGrow: m.plays, backgroundColor: methodColor[m.method] ?? t.colors.textMuted }} />
                    ))}
                </View>
                {s.byMethod.map((m) => (
                  <View key={m.method} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: methodColor[m.method] ?? t.colors.textMuted }} />
                    <T style={{ flex: 1 }}>{METHOD_LABEL[m.method]?.() ?? m.method}</T>
                    <T weight="700">{Math.round(percentOf(m.plays, totalMethod))}%</T>
                  </View>
                ))}
              </>
            )}
          </Card>

          <Heading>{tr('admin.stats.platforms')}</Heading>
          <Card style={{ gap: t.space.md }}>
            {platforms.length === 0 ? (
              <T tone="muted">{tr('admin.stats.noData')}</T>
            ) : (
              platforms.map((p) => <HBar key={p.platform} label={platformName(p.platform)} value={tr('web.cards.playsCount', { count: p.plays })} fraction={p.plays / maxPlatform} color={t.colors.accent} />)
            )}
          </Card>

          {s.topItems.length > 0 ? (
            <>
              <Heading>{tr('admin.stats.mostPlayed')}</Heading>
              <Card style={{ gap: t.space.sm }}>
                {s.topItems.map((e, i) => (
                  <Focusable
                    key={`${e.itemId ?? e.title}-${i}`}
                    onPress={e.itemId ? () => router.push(`/item/${e.itemId}` as never) : undefined}
                    accessibilityRole={e.itemId ? 'button' : undefined}
                    accessibilityLabel={`${i + 1}. ${e.title}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}
                  >
                    <T weight="700" tone="muted" style={{ width: 22, textAlign: 'right' }}>
                      {i + 1}
                    </T>
                    <View style={{ width: 36, height: 54, borderRadius: 4, overflow: 'hidden', backgroundColor: t.colors.surface, alignItems: 'center', justifyContent: 'center' }}>
                      {e.posterUrl ? <Img path={e.posterUrl} width={36} style={{ width: '100%', height: '100%' }} /> : <Icon name="film-outline" size={16} color={t.colors.textMuted} />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <T weight="600" numberOfLines={1}>
                        {e.title}
                      </T>
                      <T variant="caption" tone="muted" numberOfLines={2} style={{ fontWeight: '400' }}>
                        {e.subtitle ? `${e.subtitle} · ` : ''}
                        {tr('admin.stats.playsN', { count: e.plays, value: e.plays.toLocaleString() })} · {formatMinutes(e.minutes)}
                      </T>
                    </View>
                  </Focusable>
                ))}
              </Card>
            </>
          ) : null}
        </>
      )}
    </>
  );
}

/** Server statistics: plays, time, users, methods, platforms and the most played titles for a chosen period. */
export default function AdminStats() {
  const t = useTheme();
  const admin = useAdminApi();
  const [days, setDays] = useState<Range>(30);
  const q = useQuery(`admin:stats:${days}`, () => admin.serverStats(days), { staleMs: 60_000 });
  return (
    <AdminPage
      title={tr('admin.stats.statistics')}
      subtitle={tr('admin.stats.whatYourHouseholdHas')}
      right={<Button icon="sparkles-outline" size="sm" variant="ghost" accessibilityLabel={tr('settings.yourYear')} onPress={() => router.push('/settings/wrapped' as never)} />}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel={tr('admin.stats.timeRange')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {RANGES.map((r) => (
          <Chip key={r} label={r === 365 ? tr('admin.stats.1Year') : tr('admin.serverImport.valueDays', { value: r })} selected={days === r} onPress={() => setDays(r)} />
        ))}
      </View>
      <Body q={q}>{(s) => <View style={{ gap: t.space.sm, opacity: q.loading ? 0.6 : 1 }}><StatsBody s={s} /></View>}</Body>
    </AdminPage>
  );
}
