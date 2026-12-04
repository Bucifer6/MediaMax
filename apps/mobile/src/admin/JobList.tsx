/** A background job row (subtitle OCR, AI subtitles) with status, progress and an optional remove button. */
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { ProgressBar } from '@/components/ProgressBar';
import { T } from '@/components/Text';
import { jobTone } from './playback';
import { Badge, Card } from './ui';
import { useTheme } from '@/theme';
import { t as tr, type MessageKey } from '@/i18n';

export interface JobLike {
  id: string;
  title: string;
  status: string;
  progress: number;
  error: string | null;
}

export function JobRow({ j, detail, progressText, onRemove }: { j: JobLike; detail?: string; progressText?: string; onRemove?: () => void }) {
  const t = useTheme();
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <T weight="700" style={{ flex: 1 }} numberOfLines={2}>
          {j.title}
        </T>
        <Badge label={tr(`status.job.${j.status}` as MessageKey)} tone={jobTone(j.status)} />
        {onRemove ? <Button icon="close" size="sm" variant="ghost" accessibilityLabel={tr('admin.aiSettings.removeFromTheList')} onPress={onRemove} /> : null}
      </View>
      {detail ? (
        <T variant="small" tone="muted">
          {detail}
        </T>
      ) : null}
      {j.status === 'running' ? <ProgressBar value={Math.max(0, Math.min(1, j.progress / 100))} /> : null}
      {progressText ? (
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {progressText}
        </T>
      ) : null}
      {j.error ? (
        <T variant="small" tone={j.status === 'error' ? 'danger' : 'muted'}>
          {j.error}
        </T>
      ) : null}
    </Card>
  );
}
