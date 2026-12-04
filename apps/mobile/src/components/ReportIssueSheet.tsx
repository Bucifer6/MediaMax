/**
 * "Report a problem" with a title (web components/ReportIssue.tsx): kind, optional season / episode for shows and a
 * description, sent to POST /issues; opens the new issue so the reporter can follow the replies.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { IssueKind, Item } from '@/api/types';
import { seerr } from '@/api/seerr';
import { useApi } from '@/state/session';
import { issueWhere } from '@/utils/requests';
import { useTheme } from '@/theme';
import { Button } from './Button';
import { Chip } from './Chip';
import type { IconName } from './Icon';
import { Input } from './Input';
import { Sheet } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';

export const ISSUE_KINDS: { value: IssueKind; label: () => string; icon: IconName }[] = [
  { value: 'video', label: () => tr('item.video'), icon: 'videocam-outline' },
  { value: 'audio', label: () => tr('item.audio'), icon: 'volume-high-outline' },
  { value: 'subtitle', label: () => tr('settings.subtitles'), icon: 'text-outline' },
  { value: 'other', label: () => tr('web.search.other'), icon: 'information-circle-outline' },
];

export const issueKind = (k: string) => ISSUE_KINDS.find((x) => x.value === k) ?? ISSUE_KINDS[3];

/** "S01E02", "Season 1", or null for the whole title. */
export const issueWhereLabel = (i: { season: number | null; episode: number | null }) => issueWhere(i, (season) => tr('common.seasonN', { season }));

export function ReportIssueSheet({ item, visible, onClose }: { item: Pick<Item, 'id' | 'type' | 'title'>; visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const api = useApi();
  const [kind, setKind] = useState<IssueKind>('video');
  const [message, setMessage] = useState('');
  const [season, setSeason] = useState('');
  const [episode, setEpisode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isShow = item.type === 'show';
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const issue = await seerr(api).createIssue({
        itemId: item.id,
        kind,
        message: message.trim(),
        ...(isShow && season ? { season: Number(season), ...(episode ? { episode: Number(episode) } : {}) } : {}),
      });
      setMessage('');
      setSeason('');
      setEpisode('');
      onClose();
      router.push(`/issues/${issue.id}` as never);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} title={tr('web.reportIssue.reportAProblemWith2', { title: item.title })} onClose={onClose}>
      <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
        {tr('web.reportIssue.whatsWrong')}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }} accessibilityLabel={tr('web.issues.problemType')}>
        {ISSUE_KINDS.map((k) => (
          <Chip key={k.value} label={k.label()} icon={k.icon} selected={kind === k.value} onPress={() => setKind(k.value)} />
        ))}
      </View>
      {isShow ? (
        <View style={{ flexDirection: 'row', gap: t.space.sm }}>
          <View style={{ flex: 1 }}>
            <Input label={`${tr('item.season')} (${tr('web.sourceForm.optional')})`} value={season} onChangeText={(v) => setSeason(v.replace(/\D/g, '').slice(0, 3))} keyboardType="number-pad" placeholder={tr('web.requests.all')} />
          </View>
          <View style={{ flex: 1 }}>
            <Input label={`${tr('web.smartListModal.episode')} (${tr('web.sourceForm.optional')})`} value={episode} editable={!!season} onChangeText={(v) => setEpisode(v.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" placeholder={tr('web.requests.all')} />
          </View>
        </View>
      ) : null}
      <Input label={tr('web.reportIssue.describeTheProblem')} value={message} onChangeText={setMessage} multiline maxLength={2000} placeholder={tr('web.reportIssue.eGAudioIs')} style={{ minHeight: 96, textAlignVertical: 'top' }} />
      {error ? (
        <T tone="danger" weight="600">
          {error}
        </T>
      ) : null}
      <Button label={tr('web.reportIssue.report')} icon="flag-outline" onPress={() => void submit()} loading={busy} disabled={!message.trim()} block />
    </Sheet>
  );
}
