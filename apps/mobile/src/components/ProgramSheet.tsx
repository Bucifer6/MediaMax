/** Programme details + actions (watch live, catch-up, record, record series, remind me). */
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Channel, Program } from '@/api/types';
import { useApi, useCapabilities } from '@/state/session';
import { useTheme } from '@/theme';
import { FocusRingColor } from './Focusable';
import { formatDay, formatTime, isAiring, programProgress } from '@/utils/format';
import { playChannel } from '@/utils/nav';
import { remindersSupported, toggleReminder, useReminder } from '@/player/programReminders';
import { Button } from './Button';
import { Img } from './Img';
import { ProgressBar } from './ProgressBar';
import { useSheetPanel } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';

export function ProgramSheet({
  program,
  channel,
  onClose,
  onChanged,
}: {
  program: Program | null;
  channel: Channel | null | undefined;
  onClose: () => void;
  /** Called after a recording is created/cancelled so the caller can refresh. */
  onChanged?: (p: Program) => void;
}) {
  const t = useTheme();
  const api = useApi();
  const caps = useCapabilities();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  /** A series rule was made from this sheet: a second one would only duplicate it (and its recordings). */
  const [seriesSet, setSeriesSet] = useState(false);
  const reminded = useReminder(program?.id);
  const panel = useSheetPanel(!!program, 640);
  // Callers keep the sheet mounted and swap the programme: don't carry the last programme's message or busy button over.
  useEffect(() => {
    setMsg(null);
    setBusy(null);
    setSeriesSet(false);
  }, [program?.id]);
  if (!program) return null;

  const now = Date.now();
  const start = new Date(program.start).getTime();
  const end = new Date(program.end).getTime();
  const airing = isAiring(program, now);
  const past = end <= now;
  const future = start > now;
  const archiveOk = !!channel?.hasArchive && start > now - (channel.archiveDays || 0) * 86400000;
  const durationMin = Math.round((end - start) / 60000);

  const run = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      setMsg(success);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : tr('admin.serverImport.failed'));
    } finally {
      setBusy(null);
    }
  };

  const record = () =>
    run('rec', async () => {
      const r = await api.createRecording({ channelId: program.channelId, programId: program.id });
      onChanged?.({ ...program, recordingId: r.id });
    }, tr('app.videoPlayerScreen.recordingScheduled'));
  const cancel = () =>
    run('cancel', async () => {
      await api.deleteRecording(program.recordingId!);
      onChanged?.({ ...program, recordingId: null });
    }, tr('web.programModal.recordingCancelled'));
  const series = () =>
    run('series', async () => {
      // Use the server's DVR padding defaults; fall back if the call fails.
      const pad = await api.dvrDefaults().catch(() => ({ paddingBeforeMin: 1, paddingAfterMin: 5 }));
      await api.createRule({ titleMatch: program.title, channelId: program.channelId, newOnly: true, keepLatest: null, paddingBeforeMin: pad.paddingBeforeMin, paddingAfterMin: pad.paddingAfterMin });
      setSeriesSet(true);
    }, tr('app.programSheet.recordingEvery', { title: program.title }));
  /** One recording action at a time: the others wait while one is saving. */
  const blocked = (key: string) => busy !== null && busy !== key;

  const remind = () =>
    void toggleReminder(program, channel)
      .then((on) => setMsg(on ? tr('web.programModal.wellRemindYouWhen', { title: program.title }) : reminded ? tr('web.programModal.reminderRemoved') : tr('app.reminders.notAllowed')))
      .catch((e) => setMsg(e instanceof Error ? e.message : String(e)));

  const go = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <Modal visible transparent animationType={t.isTV ? 'fade' : 'slide'} onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      {/* Sheets sit on theme surfaces, also over the players: the ring goes back to the theme's text colour. */}
      <FocusRingColor.Provider value={null}>
      <View style={{ flex: 1, justifyContent: t.isTV ? 'center' : 'flex-end', alignItems: t.isTV ? 'center' : 'stretch', paddingLeft: t.isTV ? 0 : insets.left, paddingRight: t.isTV ? 0 : insets.right }}>
        {/* Hidden from screen readers: Close and the escape gesture close the sheet. */}
        <Pressable style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)' }} onPress={onClose} focusable={false} accessible={false} importantForAccessibility="no" />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{ backgroundColor: t.colors.surface, borderRadius: t.radius * 1.5, borderBottomLeftRadius: t.isTV ? t.radius * 1.5 : 0, borderBottomRightRadius: t.isTV ? t.radius * 1.5 : 0, ...(t.isTV ? { width: t.s(720) } : panel), maxHeight: '85%', paddingBottom: insets.bottom + t.space.lg, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}
        >
          <ScrollView contentContainerStyle={{ padding: t.space.lg, gap: t.space.md }}>
            <View style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'flex-start' }}>
              {program.iconUrl ? <Img path={program.iconUrl} width={120} style={{ width: t.s(120), height: t.s(80), borderRadius: t.radius / 2 }} /> : null}
              <View style={{ flex: 1, gap: 4 }}>
                <T variant="caption" tone="primary" style={{ textTransform: 'uppercase' }}>
                  {channel?.name ?? ''} · {formatDay(program.start)} {formatTime(program.start)}–{formatTime(program.end)}
                </T>
                <T variant="heading">{program.title}</T>
                {program.subtitle || program.episodeNum ? (
                  <T tone="muted" variant="small">
                    {[program.episodeNum, program.subtitle].filter(Boolean).join(' · ')}
                  </T>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  {program.isNew ? <Badge label={tr('app.calendar.newBadge')} color={t.colors.success} /> : null}
                  {program.category ? <Badge label={program.category} color={t.colors.textMuted} /> : null}
                  {program.recordingId ? <Badge label={tr('app.guide.rec')} color={t.colors.danger} /> : null}
                  {airing ? <Badge label={tr('app.programSheet.onNow')} color={t.colors.primary} /> : null}
                </View>
              </View>
            </View>
            {airing ? <ProgressBar value={programProgress(program, now)} /> : null}
            {program.description ? <T tone="muted">{program.description}</T> : null}
            {msg ? <T tone="accent" weight="700">{msg}</T> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {airing && channel ? <Button label={tr('web.dvr.watchLive')} icon="play" onPress={() => go(() => playChannel(channel))} hasTVPreferredFocus /> : null}
              {(airing || past) && archiveOk && channel ? (
                <Button label={airing ? tr('web.livePlayer.startOver') : tr('app.programSheet.watchCatchUp')} icon={airing ? 'refresh' : 'time-outline'} variant={airing ? 'secondary' : 'primary'} onPress={() => go(() => playChannel(channel, { catchupStart: program.start, durationMin }))} hasTVPreferredFocus={!airing} />
              ) : null}
              {caps.dvr && (future || airing) && !program.recordingId ? <Button label={tr('web.livePlayer.record')} icon="radio-button-on" variant="secondary" onPress={record} loading={busy === 'rec'} disabled={blocked('rec')} hasTVPreferredFocus={future} /> : null}
              {caps.dvr && program.recordingId ? <Button label={tr('web.dvr.cancelRecording')} icon="close-circle-outline" variant="secondary" onPress={cancel} loading={busy === 'cancel'} disabled={blocked('cancel')} /> : null}
              {caps.dvr && (future || airing) ? (
                seriesSet ? (
                  <Button label={tr('web.dvr.seriesRuleSaved')} icon="checkmark" variant="secondary" disabled />
                ) : (
                  <Button label={tr('web.programModal.recordSeries')} icon="repeat" variant="secondary" onPress={series} loading={busy === 'series'} disabled={blocked('series')} />
                )
              ) : null}
              {remindersSupported && future ? <Button label={reminded ? tr('web.programModal.reminderSet') : tr('web.programModal.remindMe')} icon={reminded ? 'notifications' : 'notifications-outline'} variant="secondary" onPress={remind} /> : null}
              <Button label={tr('player.close')} variant="ghost" onPress={onClose} hasTVPreferredFocus={past && !archiveOk} />
            </View>
          </ScrollView>
        </View>
      </View>
      </FocusRingColor.Provider>
    </Modal>
  );
}

function Badge({ label, color }: { label: string; color: string }) {
  return (
    <View style={{ borderWidth: 1, borderColor: color, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 }}>
      <T variant="caption" color={color}>
        {label}
      </T>
    </View>
  );
}
