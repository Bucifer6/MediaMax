/**
 * One request (web pages/Requests.tsx RequestDetail): status, what was asked for, download progress, the timeline
 * of status changes and comments between the requester and the managers, a comment box, and the manager's actions
 * (approve, review / edit, retry, decline). Notifications about a request open here.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, View } from 'react-native';
import type { MediaRequest } from '@/api/types';
import { ApiError } from '@/api/client';
import { seerr } from '@/api/seerr';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { Badge, Panel } from '@/components/Panel';
import { ProgressBar } from '@/components/ProgressBar';
import { ACTIVITY_ICON, ARR_FOR, REQUEST_TYPE_LABEL, ReviewRequestSheet, activityText, requestSeasonText } from '@/components/RequestReview';
import { REQUEST_STATUS } from '@/components/Requests';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate, formatTime } from '@/utils/format';
import { REQUEST_STATUS_TONE, canManageRequests, requestActions } from '@/utils/requests';
import { t as tr } from '@/i18n';

const when = (iso: string) => `${formatDate(iso)} ${formatTime(iso)}`;

export default function RequestScreen() {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const manager = canManageRequests(user);
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const q = useQuery(`requests:one:${id}`, (a) => seerr(a).request(id), { staleMs: 5000 });
  const act = useQuery(`requests:activity:${id}`, (a) => seerr(a).activity(id), { staleMs: 5000 });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const r = q.data;

  const done = (out: MediaRequest) => {
    q.setData(() => out);
    invalidate('requests:');
    if (out.status === 'failed') setError(tr('web.requests.approvedButSendingTo', { mediaType: ARR_FOR[out.mediaType], error: out.error ?? tr('admin.plugins.unknownError') }));
  };
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const send = () =>
    run('comment', async () => {
      await seerr(api).comment(id, text.trim());
      setText('');
      invalidate(`requests:activity:${id}`);
      if (r) q.setData(() => ({ ...r, commentCount: (r.commentCount ?? 0) + 1 }));
      invalidate('requests:list');
    });

  const body = () => {
    if (q.error && !r) {
      if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState icon="paper-plane-outline" title={tr('web.requests.requestNotFound')} message={tr('web.requests.itMayHaveBeenWithdrawn')} action={tr('admin.branding.requests')} onAction={() => router.replace('/requests' as never)} />;
      return <ErrorState error={q.error} onRetry={q.refresh} />;
    }
    if (!r) return <Loading />;
    const a = requestActions(r, { id: user?.id, manager });
    const meta = [r.year, REQUEST_TYPE_LABEL[r.mediaType]?.(), r.subtitle, r.mediaType === 'show' ? requestSeasonText(r) : null, r.also4k ? '+4K' : null].filter(Boolean).join(' · ');
    return (
      <KeyboardAwareScrollView
        // Room for the Send button under the comment box, so both stay above the keyboard.
        bottomOffset={t.space.xxl * 2}
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.md }}
        refreshControl={
          t.isTV ? undefined : (
            <RefreshControl
              refreshing={q.refreshing}
              onRefresh={() => {
                void q.refresh();
                void act.refresh();
              }}
              tintColor={t.colors.primary}
            />
          )
        }
      >
        <View style={{ flexDirection: 'row', gap: t.space.md }}>
          {r.posterUrl ? (
            <View style={{ width: 80, height: 120, borderRadius: 8, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}>
              <Img path={r.posterUrl} width={160} style={{ width: '100%', height: '100%' }} />
            </View>
          ) : null}
          <View style={{ flex: 1, gap: t.space.xs }}>
            <T variant="heading">{r.title}</T>
            <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
              <Badge label={REQUEST_STATUS[r.status].label} tone={REQUEST_STATUS_TONE[r.status]} />
            </View>
            <T variant="small" tone="muted">
              {meta}
            </T>
            <T variant="small" tone="muted">
              {tr('app.requests.requestedByWhen', { name: r.requestedBy.displayName, when: formatDate(r.requestedAt) })}
            </T>
            {manager && r.arr && (r.arr.instanceId || r.arr.qualityProfileId || r.arr.rootFolderPath) ? (
              <T variant="small" tone="muted">
                {tr('web.requests.customDownloadSettings')}
              </T>
            ) : null}
          </View>
        </View>
        {r.download ? (
          <View style={{ gap: 4 }}>
            <T variant="small" weight="600">
              {tr('web.requests.downloadingProgress', { progress: r.download.progress })}
              {r.download.timeLeft ? ` · ${r.download.timeLeft.replace(/^00:/, '')}` : ''}
            </T>
            <ProgressBar value={r.download.progress / 100} height={t.isTV ? t.s(6) : 4} />
          </View>
        ) : null}
        {r.status === 'declined' && r.declineReason ? <T>{tr('web.requests.declinedDeclinereason', { declineReason: r.declineReason })}</T> : null}
        {r.error ? <T tone="danger">{r.error}</T> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          {a.open ? <Button label={tr('web.requests.view')} icon="play-circle-outline" onPress={() => router.push(`/item/${r.itemId}` as never)} hasTVPreferredFocus /> : null}
          {a.quickApprove ? <Button label={tr('web.requests.approve')} icon="checkmark-circle-outline" loading={busy === 'approve'} disabled={!!busy} onPress={() => void run('approve', async () => done(await seerr(api).approve(r.id)))} /> : null}
          {a.retry ? <Button label={tr('settings.retry')} icon="refresh" loading={busy === 'retry'} disabled={!!busy} onPress={() => void run('retry', async () => done(await seerr(api).retry(r.id)))} /> : null}
          {a.review ? (
            <Button label={r.status === 'pending' ? tr('common.edit') : tr('web.requests.approve')} icon="create-outline" variant="secondary" disabled={!!busy} onPress={() => setReviewing(true)} />
          ) : null}
          {a.decline ? (
            <Button
              label={tr('web.requests.decline')}
              icon="close-circle-outline"
              variant="secondary"
              disabled={!!busy}
              onPress={() => {
                setReason('');
                setDeclining((v) => !v);
              }}
            />
          ) : null}
        </View>
        {declining ? (
          <Panel>
            <Input label={tr('admin.aiSettings.reason')} value={reason} onChangeText={setReason} placeholder={tr('web.requests.eGAlreadyAvailable')} maxLength={500} multiline />
            <T variant="small" tone="muted">
              {tr('web.requests.optionalTheRequesterSees')}
            </T>
            <Button
              label={tr('web.requests.decline')}
              icon="close-circle-outline"
              variant="danger"
              loading={busy === 'decline'}
              onPress={() =>
                void run('decline', async () => {
                  done(await seerr(api).decline(r.id, reason.trim() || undefined));
                  setDeclining(false);
                })
              }
            />
          </Panel>
        ) : null}
        {error ? (
          <T tone="danger" weight="600">
            {error}
          </T>
        ) : null}

        <T variant="heading">{tr('web.requests.timeline')}</T>
        <Panel>
          {act.loading && !act.data ? (
            <Loading />
          ) : (
            (act.data ?? []).map((e) => (
              <View key={e.id} style={{ flexDirection: 'row', gap: t.space.sm }}>
                <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.primary, 0.14) }}>
                  <Icon name={ACTIVITY_ICON[e.kind] ?? 'information-circle-outline'} size={15} color={t.colors.primary} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <T>
                    {e.user ? <T weight="700">{e.user.displayName} </T> : null}
                    {activityText(e.kind)}
                    <T variant="small" tone="muted">
                      {' '}
                      · {when(e.createdAt)}
                    </T>
                  </T>
                  {e.body ? <T selectable>{e.body}</T> : null}
                </View>
              </View>
            ))
          )}
        </Panel>
        <Input label={tr('web.requests.comment')} value={text} onChangeText={setText} multiline maxLength={2000} placeholder={tr('web.requests.addACommentFor')} style={{ minHeight: 72, textAlignVertical: 'top' }} />
        <Button label={tr('admin.overview.send')} icon="send" loading={busy === 'comment'} disabled={!text.trim() || !!busy} onPress={() => void send()} />
      </KeyboardAwareScrollView>
    );
  };

  return (
    <Screen>
      <ScreenHeader title={r ? `${r.title}${r.year ? ` (${r.year})` : ''}` : tr('web.yourDjPanel.request')} />
      {body()}
      <ReviewRequestSheet
        req={reviewing ? r ?? null : null}
        onClose={() => setReviewing(false)}
        onDone={(out) => {
          setReviewing(false);
          done(out);
          invalidate(`requests:activity:${id}`);
        }}
      />
    </Screen>
  );
}
