import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View, type HostInstance } from 'react-native';
import type { ActiveSession, BandwidthReport } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Img } from '@/components/Img';
import { ProgressBar } from '@/components/ProgressBar';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { ComputerRequests, type AsksForNew } from '@/admin/ComputerRequests';
import { formatBitrate, formatUptime } from '@/admin/form';
import { platformLabel, relativeTime, videoNote } from '@/admin/format';
import { AdminPage, Badge, Badges, Card, confirmAction, Heading, Note, notify, showError, TextField } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { deviceNameLabel, formatBytes, formatClock } from '@/utils/format';
import { t as tr } from '@/i18n';

const METHOD_LABEL: Record<string, () => string> = {
  direct: () => tr('player.method.direct'),
  remux: () => tr('player.method.remux'),
  transcode: () => tr('player.method.transcode'),
  live: () => tr('player.method.live'),
};
const STATE_LABEL: Record<string, () => string> = {
  playing: () => tr('admin.overview.statePlaying'),
  paused: () => tr('player.paused'),
  buffering: () => tr('admin.overview.stateBuffering'),
};

function Tile({ icon, label, value, sub, tone, onPress }: { icon: IconName; label: string; value: string; sub?: string; tone?: 'success' | 'warning' | 'danger'; onPress?: () => void }) {
  const t = useTheme();
  return (
    <Card onPress={onPress} accessibilityLabel={`${label}, ${value}${sub ? `, ${sub}` : ''}`} style={{ flexBasis: '47%', flexGrow: 1, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name={icon} size={16} color={t.colors.textMuted} />
        <T variant="caption" tone="muted" style={{ flex: 1 }} numberOfLines={1}>
          {label}
        </T>
        {tone ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors[tone] }} /> : null}
      </View>
      <T variant="heading" numberOfLines={1}>
        {value}
      </T>
      {sub ? (
        <T variant="caption" tone="muted" numberOfLines={2} style={{ fontWeight: '400' }}>
          {sub}
        </T>
      ) : null}
    </Card>
  );
}

/** How often the page asks for what changes without an event of its own. */
const ASK_MS = 15000;

/** What a stream uses now: measured from the segments it pulls, else estimated from its bitrate. */
function sessionRate(s: ActiveSession): number | null {
  if (s.state === 'paused') return null;
  return s.throughput?.rateKbps ?? s.details?.stream.outputBitrate ?? (s.method !== 'direct' ? s.transcodeInfo?.bitrate : null) ?? s.details?.stream.bitrate ?? null;
}

/** "0 kbps" rather than a dash: nothing streaming is a real value here. */
const rate = (kbps: number) => (kbps > 0 ? formatBitrate(kbps) : '0 kbps');

function bandwidthSub(bw: BandwidthReport): string {
  const n = bw.now;
  return n.totalKbps ? tr('admin.overview.bandwidthSplit', { local: rate(n.localKbps), remote: rate(n.remoteKbps) }) : tr('admin.overview.bandwidthIdle');
}

function SessionCard({ s, onCommand, onKill, onMessage }: { s: ActiveSession; onCommand: (s: ActiveSession, a: 'pause' | 'play') => void; onKill: (s: ActiveSession) => void; onMessage: (s: ActiveSession) => void }) {
  const t = useTheme();
  const d = s.details;
  const ti = s.transcodeInfo;
  // The title page for films, episodes and music; a live channel opens in the player.
  const openTo = s.itemId ? `/item/${s.itemId}` : s.channelId ? `/live/${s.channelId}` : null;
  const used = sessionRate(s);
  const conn = s.throughput?.connectionKbps ?? null;
  return (
    <Card>
      <Pressable
        disabled={!openTo}
        onPress={() => openTo && router.push(openTo as never)}
        accessibilityRole={openTo ? 'link' : undefined}
        accessibilityLabel={openTo ? tr('admin.overview.openItem', { title: s.title }) : undefined}
        style={({ pressed }) => ({ flexDirection: 'row', gap: t.space.md, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={{ width: 54, height: 80, borderRadius: 6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
          {s.posterUrl ? <Img path={s.posterUrl} width={120} style={{ width: '100%', height: '100%' }} /> : <Icon name={s.channelId ? 'tv-outline' : 'film-outline'} color={t.colors.textMuted} />}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <T weight="700" numberOfLines={2}>
            {s.title}
          </T>
          {s.subtitle ? (
            <T variant="small" tone="muted" numberOfLines={1}>
              {s.subtitle}
            </T>
          ) : null}
          <T variant="caption" tone="muted">
            {s.durationMs ? `${formatClock(s.positionMs)} / ${formatClock(s.durationMs)}` : tr('admin.overview.startedAgo', { time: relativeTime(s.startedAt) })}
          </T>
          <Badges>
            <Badge label={STATE_LABEL[s.state]?.() ?? s.state} tone={s.state === 'playing' ? 'success' : s.state === 'paused' ? 'muted' : 'warning'} />
            <Badge label={METHOD_LABEL[s.method]?.() ?? s.method} tone={s.method === 'transcode' ? 'warning' : s.method === 'live' ? 'danger' : 'primary'} />
            {ti ? <Badge label={`${ti.videoCodec}/${ti.audioCodec} · ${formatBitrate(ti.bitrate)} · ${ti.hwAccel === 'none' ? 'CPU' : ti.hwAccel.toUpperCase()}`} /> : null}
          </Badges>
        </View>
      </Pressable>
      {s.durationMs ? <ProgressBar value={s.positionMs / s.durationMs} /> : null}
      <T variant="small" tone="muted">
        <Icon name="person-outline" size={12} color={t.colors.textMuted} /> {s.userName} · {deviceNameLabel(s.deviceName)} · {platformLabel(s.platform)}
        {s.remoteAddress ? ` · ${s.remoteAddress}` : ''}
        {d ? ` · ${d.client.local ? tr('admin.overview.lan') : tr('web.phoneRemote.remote')}` : ''}
      </T>
      <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
        {tr('admin.overview.network')}: {[
          used != null ? tr('admin.overview.usingRate', { value: formatBitrate(used) }) : null,
          conn != null ? tr('admin.overview.connectionSpeed', { value: formatBitrate(conn) }) : tr('admin.overview.connectionMeasuring'),
        ].filter(Boolean).join(' · ')}
      </T>
      {conn != null && used != null && conn < used * 1.5 ? (
        <T variant="caption" style={{ color: t.colors.warning }}>{tr('admin.overview.connectionTight')}</T>
      ) : null}
      {d ? (
        <View style={{ gap: 2 }}>
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {tr('admin.overview.stream')}: {d.stream.container ?? tr('admin.storage.unknown')} → {d.stream.delivery}
            {d.stream.outputBitrate ? ` (${formatBitrate(d.stream.outputBitrate)})` : ''}
          </T>
          {d.video ? (
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {tr('item.video')}: {d.video.label}
              {d.video.range ? ` ${d.video.range}` : ''} · {d.video.notes.map(videoNote).join(' · ') || d.video.action}
            </T>
          ) : null}
          {d.audio ? (
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {tr('item.audio')}: {d.audio.label}
              {d.audio.output ? ` → ${d.audio.output}` : ''}
            </T>
          ) : null}
          {d.subtitle ? (
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {tr('settings.subtitles')}: {d.subtitle.label}
            </T>
          ) : null}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        {s.state === 'paused' ? (
          <Button icon="play" variant="secondary" size="sm" accessibilityLabel={tr('common.resume')} onPress={() => onCommand(s, 'play')} />
        ) : (
          <Button icon="pause" variant="secondary" size="sm" accessibilityLabel={tr('player.pause')} onPress={() => onCommand(s, 'pause')} />
        )}
        <Button icon="chatbubble-outline" variant="secondary" size="sm" label={tr('admin.overview.sendMessage')} onPress={() => onMessage(s)} />
        <Button icon="stop" variant="danger" size="sm" label={tr('admin.overview.stopStream')} onPress={() => onKill(s)} />
      </View>
    </Card>
  );
}

function MessageSheet({ s, onClose }: { s: ActiveSession | null; onClose: () => void }) {
  const admin = useAdminApi();
  const [header, setHeader] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (s) {
      setHeader('');
      setText('');
    }
  }, [s]);
  const send = async () => {
    if (!s || !text.trim()) return;
    setBusy(true);
    try {
      await admin.sessionCommand(s.id, { action: 'message', text: text.trim(), header: header.trim() || undefined });
      notify(tr('admin.overview.messageSentToUsername', { userName: s.userName }));
      onClose();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={!!s} onClose={onClose} title={s ? tr('admin.overview.messageOn', { userName: s.userName, deviceName: deviceNameLabel(s.deviceName) }) : ''}>
      <View style={{ marginHorizontal: -16 }}>
        <TextField label={tr('admin.overview.headerOptional')} value={header} onChange={setHeader} placeholder={tr('admin.overview.messageFromTheServer')} maxLength={100} autoCapitalize="sentences" />
        <TextField label={tr('admin.overview.message')} value={text} onChange={setText} multiline maxLength={500} autoCapitalize="sentences" />
      </View>
      <Button label={tr('admin.overview.send')} onPress={send} loading={busy} disabled={!text.trim()} block />
    </Sheet>
  );
}

export default function AdminOverview() {
  const t = useTheme();
  const admin = useAdminApi();
  const { socket } = useSession();
  const stats = useQuery('admin:stats', () => admin.stats(), { staleMs: 0 });
  const tasks = useQuery('admin:tasks', () => admin.tasks(), { staleMs: 0 });
  const activity = useQuery('admin:activity:8', () => admin.activity(8, 0), { staleMs: 0 });
  const updates = useQuery('admin:updates', () => admin.updates(), { staleMs: 60000 });
  const sessionsQ = useQuery('admin:sessions', () => admin.sessions(), { staleMs: 0 });
  const bandwidth = useQuery('admin:bandwidth', () => admin.bandwidth(), { staleMs: 0 });
  const [messageTo, setMessageTo] = useState<ActiveSession | null>(null);
  const sessions = sessionsQ.data;
  const title = useRef<HostInstance>(null);
  const computers = useRef<AsksForNew | null>(null);

  useEffect(() => {
    const id = setInterval(() => void stats.refresh(), 60000);
    // The rate and the cards' measured speeds change without a session event.
    const bw = setInterval(() => {
      void bandwidth.refresh();
      void sessionsQ.refresh();
    }, ASK_MS);
    return () => {
      clearInterval(id);
      clearInterval(bw);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'sessions.updated') sessionsQ.setData(() => ev.sessions);
        else if (ev.type === 'task.updated') tasks.setData((l) => (l ?? []).map((x) => (x.id === ev.task.id ? ev.task : x)));
        else if (ev.type === 'update.status') updates.setData(() => ev.status);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socket],
  );

  const refresh = () => {
    computers.current?.again();
    return Promise.all([stats.refresh(), tasks.refresh(), activity.refresh(), sessionsQ.refresh(), updates.refresh(), bandwidth.refresh()]).then(() => undefined);
  };

  const command = async (s: ActiveSession, action: 'pause' | 'play') => {
    try {
      await admin.sessionCommand(s.id, { action });
      sessionsQ.setData((l) => (l ?? []).map((x) => (x.id === s.id ? { ...x, state: action === 'pause' ? 'paused' : 'playing' } : x)));
    } catch (e) {
      showError(e);
    }
  };
  const kill = async (s: ActiveSession) => {
    if (!(await confirmAction(tr('admin.overview.stopUsernameSStream', { userName: s.userName }), s.title, tr('admin.overview.stopStream')))) return;
    try {
      await admin.killSession(s.id, tr('admin.overview.stoppedByAdmin'));
      sessionsQ.setData((l) => (l ?? []).filter((x) => x.id !== s.id));
      notify(tr('admin.overview.streamStopped'));
    } catch (e) {
      showError(e);
    }
  };

  const st = stats.data;
  const failed = (tasks.data ?? []).filter((x) => x.lastResult === 'error');
  const running = (tasks.data ?? []).filter((x) => x.running);
  const streams = sessions?.length ?? st?.activeSessions ?? 0;
  const transcodes = sessions ? sessions.filter((x) => x.method === 'transcode').length : st?.transcodes ?? 0;
  const lowDisk = st?.diskFreeBytes != null && st.diskFreeBytes < 10 * 1024 ** 3;
  const u = updates.data;

  return (
    <AdminPage
      title={tr('admin.overview.overview')}
      titleRef={title}
      subtitle={st ? tr('admin.overview.vibeUp', { version: st.version, value: formatUptime(st.uptimeSeconds) }) : undefined}
      loading={!st && !stats.error}
      error={!st ? stats.error : null}
      onRetry={() => void stats.refresh()}
      refreshing={stats.refreshing}
      onRefresh={() => void refresh()}
    >
      {u?.updateAvailable && u.latest ? (
        <Card onPress={() => router.push('/admin/updates' as never)} style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: t.colors.primary }}>
          <Icon name="sparkles" color={t.colors.primary} />
          <View style={{ flex: 1 }}>
            <T weight="700">{tr('admin.overview.vibeVersionIsAvailable', { version: u.latest.version })}</T>
            <T variant="small" tone="muted">
              {tr('admin.overview.youHaveVersion', { version: u.currentVersion })}
            </T>
          </View>
          <Icon name="chevron-forward" size={18} color={t.colors.textMuted} />
        </Card>
      ) : null}
      <ComputerRequests everyMs={ASK_MS} heading={title} asks={computers} />
      {st ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
            <Tile icon="server-outline" label={tr('admin.overview.server')} value={tr('admin.overview.running')} sub={formatUptime(st.uptimeSeconds)} tone="success" onPress={() => router.push('/admin/activity' as never)} />
            <Tile icon="play-outline" label={tr('admin.overview.streams')} value={String(streams)} sub={streams ? tr('admin.overview.transcoding', { transcodes }) : tr('admin.overview.nobodyIsWatching')} tone={transcodes > 0 ? 'warning' : 'success'} onPress={() => router.push('/admin/transcoding' as never)} />
            <Tile icon="pulse-outline" label={tr('admin.overview.bandwidth')} value={bandwidth.data ? rate(bandwidth.data.now.totalKbps) : '…'} sub={bandwidth.data ? bandwidthSub(bandwidth.data) : undefined} onPress={() => router.push('/admin/transcoding' as never)} />
            <Tile icon="disc-outline" label={tr('admin.overview.freeDisk')} value={formatBytes(st.diskFreeBytes) || '—'} sub={lowDisk ? tr('admin.overview.runningLow') : tr('admin.overview.spaceForRecordingsAnd')} tone={st.diskFreeBytes == null ? undefined : lowDisk ? 'warning' : 'success'} onPress={() => router.push('/admin/storage' as never)} />
            <Tile
              icon="time-outline"
              label={tr('admin.overview.scheduledTasks')}
              value={tasks.data ? (failed.length ? tr('admin.overview.tasksFailed', { count: failed.length }) : running.length ? tr('admin.overview.tasksRunning', { count: running.length }) : tr('admin.overview.allGood')) : '…'}
              sub={failed[0]?.name ?? running[0]?.name ?? (tasks.data ? tr('admin.overview.taskCount', { count: tasks.data.length }) : undefined)}
              tone={!tasks.data ? undefined : failed.length ? 'danger' : 'success'}
              onPress={() => router.push('/admin/tasks' as never)}
            />
          </View>
          <Heading>{tr('roulette.library')}</Heading>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
            <Tile icon="film-outline" label={tr('admin.branding.movies')} value={st.movies.toLocaleString()} onPress={() => router.push('/admin/libraries' as never)} />
            <Tile icon="tv-outline" label={tr('web.requests.shows')} value={st.shows.toLocaleString()} onPress={() => router.push('/admin/libraries' as never)} />
            <Tile icon="layers-outline" label={tr('item.episodes')} value={st.episodes.toLocaleString()} />
            <Tile icon="musical-notes-outline" label={tr('admin.overview.tracks')} value={st.tracks.toLocaleString()} />
            <Tile icon="radio-outline" label={tr('admin.overview.channels')} value={st.channels.toLocaleString()} onPress={() => router.push('/admin/channels' as never)} />
            <Tile icon="people-outline" label={tr('admin.serverSettings.users')} value={String(st.users)} onPress={() => router.push('/admin/users' as never)} />
            <Tile icon="recording-outline" label={tr('admin.overview.recordingsScheduled')} value={String(st.recordingsScheduled)} />
            <Tile icon="library-outline" label={tr('nav.libraries')} value={String(st.libraries)} onPress={() => router.push('/admin/libraries' as never)} />
          </View>
        </>
      ) : null}

      <Heading>
        {tr('web.phoneRemote.nowPlaying')}
        {sessions?.length ? ` · ${sessions.length}` : ''}
      </Heading>
      {!sessions ? (
        <Note>{tr('admin.overview.loading')}</Note>
      ) : !sessions.length ? (
        <Card>
          <T weight="600">{tr('admin.overview.nobodyIsWatchingRight')}</T>
          <T variant="small" tone="muted">
            {tr('admin.overview.activeStreamsAppearHere')}
          </T>
        </Card>
      ) : (
        sessions.map((s) => <SessionCard key={s.id} s={s} onCommand={command} onKill={kill} onMessage={setMessageTo} />)
      )}

      <Heading right={<Button label={tr('row.seeAll')} variant="ghost" size="sm" onPress={() => router.push('/admin/activity' as never)} />}>{tr('admin.overview.recentActivity')}</Heading>
      <Card>
        {activity.data?.items.length ? (
          activity.data.items.map((a) => (
            <View key={a.id} style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'flex-start' }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: a.severity === 'error' ? t.colors.danger : a.severity === 'warning' ? t.colors.warning : t.colors.success }} />
              <T variant="small" style={{ flex: 1 }}>
                {a.message}
              </T>
              <T variant="caption" tone="muted">
                {relativeTime(a.at)}
              </T>
            </View>
          ))
        ) : (
          <T variant="small" tone="muted">
            {activity.loading ? tr('admin.overview.loading') : tr('admin.overview.noActivityYet')}
          </T>
        )}
      </Card>
      <MessageSheet s={messageTo} onClose={() => setMessageTo(null)} />
    </AdminPage>
  );
}
