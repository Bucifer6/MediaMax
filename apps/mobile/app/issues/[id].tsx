/**
 * One issue (web pages/Issues.tsx IssueDetail): the report, the replies and who resolved it; reply, resolve / reopen
 * and delete as the server allows (managers, or the reporter while nobody has replied).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, RefreshControl, View } from 'react-native';
import type { Issue, IssueKind } from '@/api/types';
import { ApiError } from '@/api/client';
import { seerr } from '@/api/seerr';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { Badge, Panel } from '@/components/Panel';
import { issueKind, issueWhereLabel } from '@/components/ReportIssueSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate, formatTime } from '@/utils/format';
import { ISSUE_STATUS_TONE, canManageRequests } from '@/utils/requests';
import { t as tr, type MessageKey } from '@/i18n';

const when = (iso: string | null) => (iso ? `${formatDate(iso)} ${formatTime(iso)}` : '');

/** "Video issue · Title": one key per kind, so each language words it its own way. */
const HEADER_TITLE: Record<IssueKind, MessageKey> = { video: 'app.issues.titleVideo', audio: 'app.issues.titleAudio', subtitle: 'app.issues.titleSubtitle', other: 'app.issues.titleOther' };

function Entry({ icon, who, verb, at, body }: { icon: IconName; who: string; verb?: string; at: string | null; body?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: t.space.sm }}>
      <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.primary, 0.14) }}>
        <Icon name={icon} size={15} color={t.colors.primary} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T>
          <T weight="700">{who}</T>
          {verb ? ` ${verb}` : ''}
          <T variant="small" tone="muted">
            {' '}
            · {when(at)}
          </T>
        </T>
        {body ? <T selectable>{body}</T> : null}
      </View>
    </View>
  );
}

export default function IssueScreen() {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const manager = canManageRequests(user);
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const q = useQuery(`issue:${id}`, (a) => seerr(a).issue(id), { staleMs: 5000 });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const i = q.data;

  const run = async (fn: () => Promise<Issue>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      q.setData(() => next);
      invalidate('issues:');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = () =>
    Alert.alert(tr('web.issues.deleteThisIssue'), undefined, [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('item.delete'),
        style: 'destructive',
        onPress: () =>
          void seerr(api)
            .deleteIssue(id)
            .then(() => {
              invalidate('issues:');
              router.back();
            })
            .catch((e) => setError(e instanceof Error ? e.message : String(e))),
      },
    ]);

  const body = () => {
    if (q.error && !i) {
      if (q.error instanceof ApiError && q.error.status === 404)
        return <EmptyState icon="flag-outline" title={tr('web.issues.issueNotFound')} message={tr('web.issues.itMayHaveBeen')} action={tr('web.issues.allIssues')} onAction={() => router.replace('/issues' as never)} />;
      return <ErrorState error={q.error} onRetry={q.refresh} />;
    }
    if (!i) return <Loading />;
    const k = issueKind(i.kind);
    const where = issueWhereLabel(i);
    const mine = i.createdBy?.id === user?.id;
    return (
      <KeyboardAwareScrollView
        // Room for the Send / Resolve / Delete row under the reply box, so it stays above the keyboard too.
        bottomOffset={t.space.xxl * 2}
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom }}
        refreshControl={t.isTV ? undefined : <RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={t.colors.primary} />}
      >
        <View style={{ flexDirection: 'row', gap: t.space.md, marginBottom: t.space.lg }}>
          {i.posterUrl ? (
            <View style={{ width: 80, height: 120, borderRadius: 8, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}>
              <Img path={i.posterUrl} width={160} style={{ width: '100%', height: '100%' }} />
            </View>
          ) : null}
          <View style={{ flex: 1, gap: t.space.xs }}>
            <T variant="heading">
              {i.title}
              {where ? ` ${where}` : ''}
            </T>
            <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
              <Badge label={tr(`status.issue.${i.status}`)} tone={ISSUE_STATUS_TONE[i.status]} />
              <Badge label={k.label()} />
            </View>
            <T variant="small" tone="muted">
              {tr('app.issues.reportedBy', { name: i.createdBy?.displayName ?? tr('web.issues.someone'), when: when(i.createdAt) })}
            </T>
            {i.itemId || i.rootItemId ? <Button label={tr('common.details')} icon="film-outline" size="sm" variant="secondary" onPress={() => router.push(`/item/${i.itemId ?? i.rootItemId}` as never)} /> : null}
          </View>
        </View>
        <Panel>
          <Entry icon="flag-outline" who={i.createdBy?.displayName ?? tr('web.issues.someone')} verb={tr('web.issues.reportedVerb')} at={i.createdAt} body={i.message} />
          {(i.comments ?? []).map((c) => (
            <Entry key={c.id} icon="chatbubble-outline" who={c.user?.displayName ?? tr('web.issues.someone')} at={c.createdAt} body={c.body} />
          ))}
          {i.status === 'resolved' ? <Entry icon="checkmark" who={i.resolvedBy?.displayName ?? tr('web.issues.someone')} verb={tr('web.issues.resolvedThis')} at={i.resolvedAt} /> : null}
        </Panel>
        <Input label={tr('web.issues.reply2')} value={text} onChangeText={setText} multiline maxLength={2000} placeholder={tr('web.issues.reply')} style={{ minHeight: 72, textAlignVertical: 'top' }} />
        {error ? (
          <T tone="danger" weight="600" style={{ marginTop: t.space.sm }}>
            {error}
          </T>
        ) : null}
        <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap', marginTop: t.space.sm }}>
          <Button
            label={tr('admin.overview.send')}
            icon="send"
            loading={busy}
            disabled={!text.trim()}
            onPress={() =>
              void run(async () => {
                const out = await seerr(api).commentIssue(id, text.trim());
                setText('');
                return out;
              })
            }
          />
          {i.status === 'open' ? (
            manager || mine ? <Button label={tr('web.issues.resolve')} icon="checkmark" variant="secondary" disabled={busy} onPress={() => void run(() => seerr(api).resolveIssue(id))} /> : null
          ) : (
            <Button label={tr('web.issues.reopen')} icon="refresh" variant="secondary" disabled={busy} onPress={() => void run(() => seerr(api).reopenIssue(id))} />
          )}
          {manager || (mine && !i.commentCount) ? <Button label={tr('item.delete')} icon="trash-outline" variant="ghost" onPress={remove} /> : null}
        </View>
      </KeyboardAwareScrollView>
    );
  };

  return (
    <Screen>
      <ScreenHeader title={i ? tr(HEADER_TITLE[issueKind(i.kind).value], { title: i.title }) : tr('web.requests.issues')} />
      {body()}
    </Screen>
  );
}
