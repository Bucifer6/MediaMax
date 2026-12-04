/**
 * Issues (web pages/Issues.tsx): problems reported with titles. Request managers see everyone's; others their own.
 * Filter by open / resolved / all and by kind; a row opens the issue's conversation.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, ScrollView, View } from 'react-native';
import type { Issue, IssueStatus } from '@/api/types';
import { seerr } from '@/api/seerr';
import { useQuery } from '@/api/useQuery';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Badge } from '@/components/Panel';
import { ISSUE_KINDS, issueKind, issueWhereLabel } from '@/components/ReportIssueSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { ISSUE_STATUS_TONE, canManageRequests } from '@/utils/requests';
import { t as tr } from '@/i18n';

function IssueRow({ issue: i, manager }: { issue: Issue; manager: boolean }) {
  const t = useTheme();
  const k = issueKind(i.kind);
  const where = issueWhereLabel(i);
  return (
    <Focusable
      onPress={() => router.push(`/issues/${i.id}` as never)}
      accessibilityLabel={`${i.title}${where ? ` ${where}` : ''}, ${k.label()}, ${tr(`status.issue.${i.status}`)}`}
      style={{ flexDirection: 'row', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, alignItems: 'flex-start' }}
    >
      <View style={{ width: 54, height: 81, borderRadius: 6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        {i.posterUrl ? <Img path={i.posterUrl} width={110} style={{ width: '100%', height: '100%' }} /> : <Icon name="film-outline" color={t.colors.textMuted} />}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <T weight="700" numberOfLines={2}>
          {i.title}
          {where ? <T tone="muted"> {where}</T> : null}
        </T>
        <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
          <Badge label={tr(`status.issue.${i.status}`)} tone={ISSUE_STATUS_TONE[i.status]} />
          <Badge label={k.label()} />
        </View>
        <T tone="muted" numberOfLines={2}>
          {i.message}
        </T>
        <T variant="small" tone="muted" numberOfLines={1}>
          {manager ? `${i.createdBy?.displayName ?? tr('web.issues.someone')} · ` : ''}
          {formatDate(i.createdAt)}
          {i.commentCount ? ` ${tr('web.issues.comments', { count: i.commentCount })}` : ''}
        </T>
      </View>
    </Focusable>
  );
}

export default function IssuesScreen() {
  const t = useTheme();
  const { user } = useSession();
  const manager = canManageRequests(user);
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const [status, setStatus] = useState<IssueStatus | ''>('open');
  const [kind, setKind] = useState('');
  const list = useQuery(`issues:${status}:${kind}`, (api) => seerr(api).issues({ status: status || undefined, kind: kind || undefined }), { staleMs: 10000 });
  return (
    <Screen>
      <ScreenHeader title={manager ? tr('web.requests.issues') : tr('web.issues.myIssues')} subtitle={manager ? tr('web.issues.problemsPeopleReportedWith') : tr('web.issues.problemsYouReportedAnd')} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingBottom: t.space.sm }}>
        {(['open', 'resolved', ''] as const).map((s) => (
          <Chip key={s || 'all'} label={s ? tr(`status.issue.${s}`) : tr('web.requests.all')} selected={status === s} onPress={() => setStatus(s)} />
        ))}
        <View style={{ width: 1, backgroundColor: t.colors.border, marginHorizontal: 4 }} />
        <Chip label={tr('web.issues.allProblems')} selected={!kind} onPress={() => setKind('')} />
        {ISSUE_KINDS.map((k) => (
          <Chip key={k.value} label={k.label()} icon={k.icon} selected={kind === k.value} onPress={() => setKind(k.value)} />
        ))}
      </ScrollView>
      {list.loading && !list.data ? (
        <Loading />
      ) : list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.refresh} />
      ) : !list.data?.length ? (
        <EmptyState icon="flag-outline" title={status === 'open' ? tr('web.issues.noOpenIssues') : tr('web.issues.noIssues')} message={tr('web.issues.useReportIssueOn')} />
      ) : (
        <FlatList
          data={list.data}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.sm }}
          refreshControl={t.isTV ? undefined : <RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={t.colors.primary} />}
          renderItem={({ item }) => <IssueRow issue={item} manager={manager} />}
        />
      )}
    </Screen>
  );
}
