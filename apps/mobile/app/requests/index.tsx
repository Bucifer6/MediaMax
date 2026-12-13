/**
 * Requests (web pages/Requests.tsx): everyone sees their own requests and their remaining quota; request managers
 * (admins, or users with the "manage requests" permission) see everyone's, approve as requested or after reviewing
 * seasons / instance / quality, decline with a reason, delete (optionally from Radarr / Sonarr too) and keep the
 * blacklist. Filters: status, type, sort, and "only mine" for managers. Tapping a request opens its timeline.
 */
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, RefreshControl, ScrollView, View } from 'react-native';
import type { BlacklistEntry, MediaRequest, RequestMediaType, RequestStatus } from '@/api/types';
import { seerr } from '@/api/seerr';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { OptionSheet } from '@/components/OptionSheet';
import { Badge } from '@/components/Panel';
import { ProgressBar } from '@/components/ProgressBar';
import { ErrorBanner, QuotaPills, REQUEST_STATUS, describeRequestError } from '@/components/Requests';
import { ARR_FOR, REQUEST_TYPE_ICON, REQUEST_TYPE_LABEL, ReviewRequestSheet, requestSeasonText } from '@/components/RequestReview';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { REQUEST_STATUS_TONE, canManageRequests, canRemoveFromArr, canReportIssues, requestActions } from '@/utils/requests';
import { t as tr } from '@/i18n';

const STATUSES: RequestStatus[] = ['pending', 'approved', 'processing', 'available', 'declined', 'failed'];
type Sort = 'requested' | 'updated' | 'title' | 'status';
const SORTS: { key: Sort; label: () => string }[] = [
  { key: 'requested', label: () => tr('web.requests.newestRequests') },
  { key: 'updated', label: () => tr('web.requests.recentlyUpdated') },
  { key: 'title', label: () => tr('admin.branding.title') },
  { key: 'status', label: () => tr('admin.guideAdmin.status') },
];
const TYPES: { key: RequestMediaType; label: () => string }[] = [
  { key: 'movie', label: () => tr('admin.branding.movies') },
  { key: 'show', label: () => tr('web.requests.shows') },
  { key: 'artist', label: () => tr('settings.music') },
  { key: 'book', label: () => tr('admin.serverSettings.books') },
];

export default function RequestsScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const api = useApi();
  const caps = useCapabilities();
  const { user } = useSession();
  const focused = useIsFocused();
  const manager = canManageRequests(user);
  const canRequest = !!user && (user.isAdmin || !user.requestPermissions || (['movie', 'show', 'music', 'book'] as const).some((k) => user.requestPermissions![k] !== 'none'));
  const params = useLocalSearchParams<{ id?: string }>();

  // Notification links ("/requests?id=…") open the request's own page.
  useEffect(() => {
    if (params.id) router.push(`/requests/${encodeURIComponent(params.id)}` as never);
  }, [params.id]);

  const [view, setView] = useState<'requests' | 'blacklist'>('requests');
  const [status, setStatus] = useState<RequestStatus | null>(manager ? 'pending' : null);
  const [mediaType, setMediaType] = useState<RequestMediaType | null>(null);
  const [sort, setSort] = useState<Sort>('requested');
  const [sortOpen, setSortOpen] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const query = { status: status ?? undefined, mediaType: mediaType ?? undefined, sort, mine: manager && mineOnly ? true : undefined };
  const q = useQuery(caps.requests ? `requests:list:${manager}:${status ?? ''}:${mediaType ?? ''}:${sort}:${mineOnly}` : null, (a) => seerr(a).requests(query), { staleMs: 5000 });
  const quota = useQuery(caps.requests && !manager ? 'requests:quota' : null, (a) => seerr(a).quota(), { staleMs: 30000 });

  // Live download progress: refetch quietly while something is downloading and this screen is in front.
  const live = (q.data ?? []).some((r) => r.status === 'processing' || !!r.download);
  useEffect(() => {
    if (!live || !focused) return;
    const timer = setInterval(() => invalidate('requests:list'), 15000);
    return () => clearInterval(timer);
  }, [live, focused]);

  const [busy, setBusy] = useState<string | null>(null);
  // A failed approve / retry / decline / delete, shown on the request's own row (the list header is usually out of view).
  const [actionError, setActionError] = useState<{ id: string; error: unknown } | null>(null);
  const listRef = useRef<FlatList<MediaRequest>>(null);
  const [reviewing, setReviewing] = useState<MediaRequest | null>(null);
  const [declining, setDeclining] = useState<MediaRequest | null>(null);
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState<MediaRequest | null>(null);
  const [alsoArr, setAlsoArr] = useState(false);

  const replace = (req: MediaRequest) => {
    q.setData((prev) => prev?.map((r) => (r.id === req.id ? req : r)).filter((r) => !status || r.status === status));
    invalidate('requests:');
  };
  const fail = (id: string, error: unknown) => {
    setActionError({ id, error });
    const info = describeRequestError(error);
    AccessibilityInfo.announceForAccessibility(`${info.title}. ${info.message}`);
  };
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      fail(key, e);
    } finally {
      setBusy(null);
    }
  };
  const failedSend = (out: MediaRequest) => {
    if (out.status === 'failed') fail(out.id, new Error(tr('web.requests.approvedButSendingTo', { mediaType: ARR_FOR[out.mediaType] ?? tr('web.requests.theDownloadManager'), error: out.error ?? tr('admin.plugins.unknownError') })));
  };
  const approve = (r: MediaRequest) =>
    run(r.id, async () => {
      const out = await seerr(api).approve(r.id);
      replace(out);
      failedSend(out);
    });
  const retry = (r: MediaRequest) =>
    run(r.id, async () => {
      const out = await seerr(api).retry(r.id);
      replace(out);
      failedSend(out);
    });
  const decline = () => {
    const r = declining;
    if (!r) return;
    setDeclining(null);
    void run(r.id, async () => replace(await seerr(api).decline(r.id, reason.trim() || undefined)));
  };
  const remove = () => {
    const r = deleting;
    if (!r) return;
    setDeleting(null);
    void run(r.id, async () => {
      await seerr(api).remove(r.id, manager && alsoArr);
      q.setData((prev) => prev?.filter((x) => x.id !== r.id));
      invalidate('requests:');
    });
  };

  // A request the status filter no longer lists can't show its error on its row: the banner above the list does.
  const errorOnRow = !!actionError && (q.data ?? []).some((r) => r.id === actionError.id);
  useEffect(() => {
    if (actionError && !errorOnRow) listRef.current?.scrollToOffset({ offset: 0, animated: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionError]);

  if (!caps.requests) {
    return (
      <Screen>
        <ScreenHeader title={tr('admin.branding.requests')} />
        <EmptyState icon="paper-plane-outline" title={tr('app.requests.requestsAreOff')} message={tr('app.discover.yourServerDoesntTake')} />
      </Screen>
    );
  }

  const list = q.data ?? [];
  const withdraw = !!deleting && !manager && deleting.requestedBy.id === user?.id && deleting.status === 'pending';
  const headerRight = t.isTV ? undefined : (
    <View style={{ flexDirection: 'row', gap: t.space.xs }}>
      {manager || canReportIssues(user) ? <Button icon="flag-outline" accessibilityLabel={tr('web.requests.issues')} size="sm" variant="ghost" onPress={() => router.push('/issues' as never)} /> : null}
      {canRequest ? <Button icon="compass-outline" label={tr('nav.discover')} size="sm" variant="secondary" onPress={() => router.dismissTo('/(tabs)/discover' as never)} /> : null}
    </View>
  );

  const filters = (
    <View style={{ gap: t.space.sm, marginBottom: t.space.md }}>
      {manager ? (
        <View style={{ flexDirection: 'row', gap: t.space.sm }}>
          <Chip label={tr('admin.branding.requests')} icon="paper-plane-outline" selected={view === 'requests'} onPress={() => setView('requests')} hasTVPreferredFocus />
          <Chip label={tr('web.requests.blacklist')} icon="shield-outline" selected={view === 'blacklist'} onPress={() => setView('blacklist')} />
        </View>
      ) : null}
      {view === 'requests' ? (
        <>
          {!manager ? <QuotaPills quotas={quota.data} /> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingVertical: t.isTV ? t.s(6) : 0 }}>
            <Chip label={tr('web.requests.all')} selected={!status} onPress={() => setStatus(null)} />
            {STATUSES.map((s) => (
              <Chip key={s} label={REQUEST_STATUS[s].label} icon={REQUEST_STATUS[s].icon} selected={status === s} onPress={() => setStatus(s)} />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingVertical: t.isTV ? t.s(6) : 0 }}>
            <Chip label={SORTS.find((s) => s.key === sort)!.label()} icon="swap-vertical" onPress={() => setSortOpen(true)} accessibilityLabel={`${tr('web.requests.sort')}: ${SORTS.find((s) => s.key === sort)!.label()}`} />
            {manager ? <Chip label={tr('web.requests.onlyMine')} icon="person-outline" toggle selected={mineOnly} onPress={() => setMineOnly((v) => !v)} /> : null}
            <Chip label={tr('web.requests.allTypes')} selected={!mediaType} onPress={() => setMediaType(null)} />
            {TYPES.map((x) => (
              <Chip key={x.key} label={x.label()} selected={mediaType === x.key} onPress={() => setMediaType(x.key)} />
            ))}
          </ScrollView>
        </>
      ) : null}
      {actionError && !errorOnRow ? <ErrorBanner error={actionError.error} /> : null}
    </View>
  );

  return (
    <Screen>
      <ScreenHeader title={manager ? tr('admin.branding.requests') : tr('web.requests.myRequests')} subtitle={manager ? tr('web.requests.approveEditOrDecline') : tr('web.requests.titlesYouAskedFor')} right={headerRight} />
      {view === 'blacklist' && manager ? (
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace }}>
          {filters}
          <BlacklistPanel />
        </ScrollView>
      ) : (
        <FlatList
          ref={listRef}
          data={list}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.space.sm }}
          refreshControl={t.isTV ? undefined : <RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={t.colors.primary} />}
          ListHeaderComponent={filters}
          ListEmptyComponent={
            q.loading ? (
              <Loading />
            ) : q.error ? (
              <EmptyState icon={describeRequestError(q.error).icon} title={describeRequestError(q.error).title} message={q.error.message} action={tr('web.discover.tryAgain')} onAction={q.refresh} />
            ) : (
              <EmptyState
                icon="paper-plane-outline"
                title={status ? tr(`web.requests.noRequestsByStatus.${status}`) : tr('web.requests.noRequestsYet')}
                message={!canRequest ? tr('web.requests.youCantRequestTitles') : tr('app.requests.findAMovieOr')}
                action={canRequest ? tr('app.requests.openDiscover') : undefined}
                onAction={canRequest ? () => router.dismissTo('/(tabs)/discover' as never) : undefined}
              />
            )
          }
          renderItem={({ item: r, index }) => (
            <RequestRow
              req={r}
              manager={manager}
              mine={r.requestedBy.id === user?.id}
              busy={busy === r.id}
              error={actionError?.id === r.id ? actionError.error : null}
              preferred={!manager && index === 0}
              actions={requestActions(r, { id: user?.id, manager })}
              onOpen={() => router.push(`/requests/${encodeURIComponent(r.id)}` as never)}
              onApprove={() => void approve(r)}
              onRetry={() => void retry(r)}
              onReview={() => setReviewing(r)}
              onDecline={() => {
                setReason('');
                setDeclining(r);
              }}
              onDelete={() => {
                setAlsoArr(false);
                setDeleting(r);
              }}
            />
          )}
        />
      )}

      <OptionSheet
        visible={sortOpen}
        title={tr('web.requests.sort')}
        options={SORTS.map((s) => ({ key: s.key, label: s.label(), selected: s.key === sort }))}
        onSelect={(k) => {
          setSort(k);
          setSortOpen(false);
        }}
        onClose={() => setSortOpen(false)}
      />

      <ReviewRequestSheet
        req={reviewing}
        onClose={() => setReviewing(null)}
        onDone={(out) => {
          setReviewing(null);
          replace(out);
          failedSend(out);
        }}
      />

      <Sheet visible={!!declining} title={declining ? tr('web.requests.decline2', { title: declining.title }) : undefined} subtitle={declining ? tr('app.requests.requestedBy', { displayName: declining.requestedBy.displayName }) : undefined} onClose={() => setDeclining(null)}>
        <Input label={tr('admin.aiSettings.reason')} value={reason} onChangeText={setReason} placeholder={tr('web.requests.eGAlreadyAvailable')} maxLength={500} multiline />
        <T variant="small" tone="muted">
          {tr('web.requests.optionalTheRequesterSees')}
        </T>
        <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
          <Button label={tr('web.requests.decline')} icon="close-circle-outline" variant="danger" onPress={decline} hasTVPreferredFocus />
          <Button label={tr('player.cancel')} variant="secondary" onPress={() => setDeclining(null)} />
        </View>
      </Sheet>

      <Sheet
        visible={!!deleting}
        title={deleting ? (withdraw ? tr('web.requests.withdrawRequestFor', { title: deleting.title }) : tr('web.requests.deleteRequestFor', { title: deleting.title })) : undefined}
        onClose={() => setDeleting(null)}
      >
        <T tone="muted">{withdraw ? tr('web.requests.theAdminsWillNo') : tr('web.requests.theRequestAndIts')}</T>
        {manager && deleting && canRemoveFromArr([deleting]) ? (
          <SettingSection>
            <SettingRow label={tr('web.requests.alsoRemoveFromRadarr')} toggle={alsoArr} onToggle={setAlsoArr} />
          </SettingSection>
        ) : null}
        <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
          <Button label={withdraw ? tr('web.requests.withdraw') : tr('item.delete')} icon="trash-outline" variant="danger" onPress={remove} hasTVPreferredFocus />
          <Button label={tr('app.requests.keepIt')} variant="secondary" onPress={() => setDeleting(null)} />
        </View>
      </Sheet>
    </Screen>
  );
}

function RequestRow({
  req,
  manager,
  mine,
  busy,
  error,
  preferred,
  actions: a,
  onOpen,
  onApprove,
  onRetry,
  onReview,
  onDecline,
  onDelete,
}: {
  req: MediaRequest;
  manager: boolean;
  mine: boolean;
  busy: boolean;
  error?: unknown;
  preferred?: boolean;
  actions: ReturnType<typeof requestActions>;
  onOpen: () => void;
  onApprove: () => void;
  onRetry: () => void;
  onReview: () => void;
  onDecline: () => void;
  onDelete: () => void;
}) {
  const t = useTheme();
  const posterW = t.isTV ? t.s(70) : 56;
  const meta = [
    req.year,
    REQUEST_TYPE_LABEL[req.mediaType]?.() ?? req.mediaType,
    req.subtitle,
    req.mediaType === 'show' ? requestSeasonText(req) : null,
    req.mediaType === 'artist' ? (req.monitor === 'future' ? tr('web.requests.futureAlbums') : tr('web.requests.allAlbums')) : null,
    req.also4k ? '+4K' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const who = [manager && !mine ? req.requestedBy.displayName : null, tr('web.requests.requestedAgo', { value: formatDate(req.requestedAt) })].filter(Boolean).join(' · ');
  const decided = req.decidedBy && req.decidedAt ? tr(req.status === 'declined' ? 'web.requests.declinedBy' : 'web.requests.approvedBy', { name: req.decidedBy.displayName }) : null;
  const badge = req.download ? tr('web.requests.downloadingProgress', { progress: req.download.progress }) : REQUEST_STATUS[req.status].label;
  const timeLeft = req.download?.timeLeft ? req.download.timeLeft.replace(/^00:/, '') : null;
  const declined = req.status === 'declined' && req.declineReason ? tr('web.requests.declinedDeclinereason', { declineReason: req.declineReason }) : null;
  // The label replaces the row's text for screen readers, so it carries everything the row shows.
  const label = [
    req.title,
    badge,
    meta,
    who,
    decided,
    timeLeft ? tr('web.itemDetail.timeLeft', { value: timeLeft }) : null,
    req.note,
    declined,
    req.error,
    req.commentCount ? tr('app.requests.commentCount', { count: req.commentCount }) : null,
  ]
    .filter(Boolean)
    .join(', ');
  const hasActions = a.open || a.quickApprove || a.review || a.decline || a.remove;
  return (
    <View style={{ borderRadius: t.radius, backgroundColor: t.colors.surface, padding: t.space.md, gap: t.space.sm }}>
      <Focusable onPress={onOpen} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={tr('app.requests.opensTimeline')} focusScale={t.isTV ? 1.02 : 1} style={{ flexDirection: 'row', gap: t.space.md }}>
        <View style={{ width: posterW, height: posterW * 1.5, borderRadius: t.radius * 0.6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
          {req.posterUrl ? <Img path={req.posterUrl} width={posterW} style={{ width: '100%', height: '100%' }} /> : <Icon name={REQUEST_TYPE_ICON[req.mediaType] ?? 'film-outline'} color={t.colors.textMuted} />}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space.sm }}>
            <T weight="700" numberOfLines={2} style={{ flex: 1 }}>
              {req.title}
            </T>
            <Badge label={badge} tone={REQUEST_STATUS_TONE[req.status]} />
          </View>
          <T variant="small" tone="muted" numberOfLines={2}>
            {meta}
          </T>
          <T variant="caption" tone="muted" weight="500" numberOfLines={1} style={{ letterSpacing: 0 }}>
            {who}
            {decided ? ` · ${decided}` : ''}
          </T>
          {req.download ? (
            <View style={{ gap: 2 }}>
              <ProgressBar value={req.download.progress / 100} />
              {timeLeft ? (
                <T variant="caption" tone="muted" style={{ letterSpacing: 0 }}>
                  {timeLeft}
                </T>
              ) : null}
            </View>
          ) : null}
          {req.note ? (
            <T variant="small" numberOfLines={3} style={{ fontStyle: 'italic' }}>
              “{req.note}”
            </T>
          ) : null}
          {declined ? (
            <T variant="small" numberOfLines={3}>
              {declined}
            </T>
          ) : null}
          {req.error ? (
            <T variant="small" tone="danger" numberOfLines={3}>
              {req.error}
            </T>
          ) : null}
          <T variant="caption" tone="primary" weight="600" style={{ letterSpacing: 0 }}>
            {tr('web.requests.timeline')}
            {req.commentCount ? ` ${tr('web.requests.comments', { count: req.commentCount })}` : ''}
          </T>
        </View>
      </Focusable>
      {hasActions ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          {a.open ? <Button label={tr('web.requests.view')} icon="play-circle-outline" size="sm" onPress={() => router.push(`/item/${req.itemId}` as never)} hasTVPreferredFocus={preferred} /> : null}
          {a.quickApprove ? <Button label={tr('web.requests.approve')} icon="checkmark-circle-outline" size="sm" onPress={onApprove} loading={busy} disabled={busy} /> : null}
          {a.retry ? <Button label={tr('settings.retry')} icon="refresh" size="sm" onPress={onRetry} loading={busy} disabled={busy} /> : null}
          {a.review ? <Button label={req.status === 'pending' ? tr('common.edit') : tr('web.requests.approve')} icon={req.status === 'pending' ? 'create-outline' : 'checkmark-circle-outline'} size="sm" variant="secondary" onPress={onReview} disabled={busy} /> : null}
          {a.decline ? <Button label={tr('web.requests.decline')} icon="close-circle-outline" size="sm" variant="secondary" onPress={onDecline} disabled={busy} /> : null}
          {a.remove ? <Button label={a.withdraw ? tr('web.requests.withdraw') : tr('item.delete')} icon="trash-outline" size="sm" variant="ghost" onPress={onDelete} disabled={busy} hasTVPreferredFocus={preferred && !a.open} /> : null}
        </View>
      ) : null}
      {error ? <ErrorBanner error={error} /> : null}
    </View>
  );
}

function BlacklistPanel() {
  const t = useTheme();
  const api = useApi();
  const q = useQuery('requests:blacklist', (a) => seerr(a).blacklist(), { staleMs: 10000 });
  const [error, setError] = useState<unknown>(null);
  const remove = async (b: BlacklistEntry) => {
    setError(null);
    try {
      await seerr(api).removeBlacklist(b.mediaType, b.externalId);
      q.setData((l) => (l ?? []).filter((x) => !(x.mediaType === b.mediaType && x.externalId === b.externalId)));
    } catch (e) {
      setError(e);
    }
  };
  if (q.loading && !q.data) return <Loading />;
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={q.refresh} />;
  if (!q.data?.length) return <EmptyState icon="shield-outline" title={tr('web.requests.nothingBlacklisted')} message={tr('web.requests.blacklistTitlesFromTheir')} />;
  return (
    <View style={{ gap: t.space.sm }}>
      {error ? <ErrorBanner error={error} /> : null}
      {q.data.map((b) => (
        <View key={`${b.mediaType}:${b.externalId}`} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
          <Icon name={REQUEST_TYPE_ICON[b.mediaType] ?? 'film-outline'} color={t.colors.textMuted} />
          <View style={{ flex: 1, gap: 2 }}>
            <T weight="700" numberOfLines={2}>
              {b.title}
            </T>
            <T variant="small" tone="muted" numberOfLines={2}>
              {[REQUEST_TYPE_LABEL[b.mediaType]?.(), b.reason, tr('web.requests.byWhen', { name: b.createdBy?.displayName ?? tr('web.requests.unknownUser'), value: formatDate(b.createdAt) })].filter(Boolean).join(' · ')}
            </T>
          </View>
          <Button label={tr('item.remove')} icon="close" size="sm" variant="secondary" onPress={() => void remove(b)} />
        </View>
      ))}
    </View>
  );
}
