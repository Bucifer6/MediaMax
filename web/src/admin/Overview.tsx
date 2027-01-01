import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ActiveSession, BandwidthReport, SessionDetails, StreamAction } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { WeeklySummary } from './WeeklySummary';
import { Badge, EmptyState, Field, Img, Modal, ProgressBar, Skeleton, useConfirm } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { deviceNameLabel, formatBitrate, formatBytes, formatClock, formatUptime, relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';
import { reasonLabel } from '../utils/helpLinks';
import { sessionText } from '../utils/serverText';
import { BandwidthChart, rate } from './Bandwidth';
import { ComputerRequests } from './ComputerRequests';

function Health({ icon, label, value, sub, tone, to }: { icon: IconName; label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'ok' | 'warn' | 'err'; to?: string }) {
  const body = (
    <>
      <span className="health-top"><Icon name={icon} size={16} /> {label}<span className="health-dot" role="img" aria-label={tone === 'ok' ? tr('admin.downloads.healthy') : tone === 'warn' ? tr('admin.overview.needsAttention') : tone === 'err' ? tr('admin.overview.problem') : tr('admin.guideAdmin.status')} /></span>
      <span className="health-value">{value}</span>
      {sub && <span className="health-sub">{sub}</span>}
    </>
  );
  return to ? <Link to={to} className={`health ${tone ?? ''}`}>{body}</Link> : <div className={`health ${tone ?? ''}`}>{body}</div>;
}

/** "Vibe x.y.z is available" with a link to Admin → Updates, once a check has found a newer release. */
function UpdateBanner() {
  const status = useAsync(() => api.admin.updates(), []);
  useServerEvent((ev) => {
    if (ev.type === 'update.status') status.setData(ev.status);
  });
  const s = status.data;
  if (!s?.updateAvailable || !s.latest) return null;
  return (
    <Link to="/admin/updates" className="update-banner" role="status">
      <Icon name="sparkles" size={20} />
      <span><strong>{tr('admin.overview.vibeVersionIsAvailable', { version: s.latest.version })}</strong> <span className="muted">{tr('admin.overview.youHaveVersion', { version: s.currentVersion })} {s.canSelfUpdate ? tr('admin.overview.updateFromAdminUpdates') : tr('admin.overview.seeHowToUpdate')}</span></span>
      <Icon name="chevronRight" size={16} />
    </Link>
  );
}

function Stat({ icon, label, value, to }: { icon: IconName; label: string; value: React.ReactNode; to?: string }) {
  const body = (
    <>
      <span className="stat-icon"><Icon name={icon} size={20} /></span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </>
  );
  return to ? <Link to={to} className="stat">{body}</Link> : <div className="stat">{body}</div>;
}

/** Outgoing streaming rate now, split home network / remote (details in the chart below). */
function BandwidthTile({ bw }: { bw: BandwidthReport | undefined }) {
  if (!bw) return <Health icon="activity" label={tr('admin.overview.bandwidth')} value="…" />;
  const n = bw.now;
  const sub = n.totalKbps ? tr('admin.overview.bandwidthSplit', { local: rate(n.localKbps), remote: rate(n.remoteKbps) }) : tr('admin.overview.bandwidthIdle');
  return <Health icon="activity" label={tr('admin.overview.bandwidth')} value={rate(n.totalKbps)} sub={sub} to="/admin/settings?tab=transcoding" />;
}

const ACTION_LABEL: Record<StreamAction, string> = {
  get direct() { return tr('admin.overview.directPlay'); }, get copy() { return tr('admin.overview.directStream'); }, get transcode() { return tr('admin.stats.transcode'); }, get 'burn-in'() { return tr('admin.overview.burnIn'); }, get external() { return tr('admin.overview.externalFile'); }, get embedded() { return tr('admin.overview.extractedFromFile'); }, get live() { return tr('nav.live'); },
};

const STATE_LABEL: Record<ActiveSession['state'], string> = {
  get playing() { return tr('admin.overview.statePlaying'); }, get paused() { return tr('player.paused'); }, get buffering() { return tr('admin.overview.stateBuffering'); },
};

const METHOD_LABEL: Record<ActiveSession['method'], string> = {
  get direct() { return tr('player.method.direct'); }, get remux() { return tr('player.method.remux'); }, get transcode() { return tr('player.method.transcode'); }, get live() { return tr('player.method.live'); },
};

function Outcome({ children }: { children: React.ReactNode }) {
  return <div className="session-outcome"><Icon name="chevronRight" size={13} /> <span>{children}</span></div>;
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="session-row">
      <span className="session-row-label">{label}</span>
      <div className="session-row-body">{children}</div>
    </div>
  );
}

/** What a stream uses now: measured from the segments it pulls, else estimated from its bitrate. */
function sessionRate(s: ActiveSession): number | null {
  if (s.state === 'paused') return null;
  return s.throughput?.rateKbps ?? s.details?.stream.outputBitrate ?? (s.method !== 'direct' ? s.transcodeInfo?.bitrate : null) ?? s.details?.stream.bitrate ?? null;
}

/** Bandwidth this stream uses and the viewer's connection speed (measured from how fast its segments go out). */
function NetworkRow({ s }: { s: ActiveSession }) {
  const used = sessionRate(s);
  const conn = s.throughput?.connectionKbps ?? null;
  const tight = conn != null && used != null && conn < used * 1.5;
  return (
    <DetailRow label={tr('admin.overview.network')}>
      {used != null && <div>{tr('admin.overview.usingRate', { value: formatBitrate(used) })}</div>}
      {conn != null ? <Outcome>{tr('admin.overview.connectionSpeed', { value: formatBitrate(conn) })}</Outcome>
        : <div className="muted">{tr('admin.overview.connectionMeasuring')}</div>}
      {tight && <div className="session-reason">{tr('admin.overview.connectionTight')}</div>}
    </DetailRow>
  );
}

function SessionDetailsView({ s, d }: { s: ActiveSession; d: SessionDetails }) {
  const st = d.stream;
  return (
    <>
      <div className="session-client">
        <Icon name={s.platform === 'web' ? 'monitor' : s.platform === 'androidtv' || s.platform === 'tvos' || s.platform === 'roku' ? 'tv' : 'device'} size={22} />
        <div>
          <div>{sessionText(d.client.app)}{d.client.version ? ` ${d.client.version}` : ''}{d.client.browser ? <span className="muted"> · {d.client.browser}</span> : null}</div>
          <div className="muted">{deviceNameLabel(s.deviceName)}</div>
          <div className="muted">
            {s.remoteAddress ?? tr('admin.overview.unknownAddress')}
            {d.client.protocol ? ` ${d.client.protocol.toLowerCase()}` : ''}
            {d.client.secure && <> <Icon name="lock" size={11} /></>}
            <Badge tone={d.client.local ? 'muted' : 'accent'} className="session-net">{d.client.local ? tr('admin.overview.lan') : tr('web.phoneRemote.remote')}</Badge>
          </div>
        </div>
      </div>
      <div className="session-rows">
        <DetailRow label={tr('admin.overview.stream')}>
          <div>{st.container ?? tr('admin.storage.unknown')}{st.bitrate ? ` (${formatBitrate(st.bitrate)})` : ''}</div>
          <Outcome>{sessionText(st.delivery)}{st.outputBitrate ? ` (${formatBitrate(st.outputBitrate)})` : ''}</Outcome>
          {st.reasons.map((r) => <div key={r} className="session-reason">{sessionText(reasonLabel(r))}</div>)}
        </DetailRow>
        <NetworkRow s={s} />
        {d.video && (
          <DetailRow label={tr('item.video')}>
            <div>{d.video.label}{d.video.range ? ` ${d.video.range}` : ''}{d.video.frameRate ? <span className="muted"> · {tr('admin.hardwareDetect.fps', { value: Math.round(d.video.frameRate * 100) / 100 })}</span> : null}</div>
            <Outcome>{ACTION_LABEL[d.video.action]}{d.video.action === 'transcode' && d.video.notes[0] ? ` (${sessionText(d.video.notes[0])})` : ''}</Outcome>
            {(d.video.action === 'transcode' ? d.video.notes.slice(1) : d.video.notes).map((n) => <Outcome key={n}>{sessionText(n)}</Outcome>)}
          </DetailRow>
        )}
        {d.audio && (
          <DetailRow label={tr('item.audio')}>
            <div>{sessionText(d.audio.label)}</div>
            <Outcome>{ACTION_LABEL[d.audio.action]}{d.audio.output ? ` (${sessionText(d.audio.output)})` : ''}</Outcome>
          </DetailRow>
        )}
        {d.subtitle && (
          <DetailRow label={tr('settings.subtitles')}>
            <div>{sessionText(d.subtitle.label)}</div>
            <Outcome>{ACTION_LABEL[d.subtitle.action]}</Outcome>
          </DetailRow>
        )}
      </div>
    </>
  );
}

function SessionCard({ s, onKill, onCommand, onMessage }: {
  s: ActiveSession; onKill: (s: ActiveSession) => void; onCommand: (s: ActiveSession, action: 'pause' | 'play') => void; onMessage: (s: ActiveSession) => void;
}) {
  const pct = s.durationMs ? (s.positionMs / s.durationMs) * 100 : 0;
  // The title page for films, episodes and music; a live channel opens in the player.
  const openTo = s.itemId ? `/item/${encodeURIComponent(s.itemId)}` : s.channelId ? `/watch/live/${encodeURIComponent(s.channelId)}` : null;
  return (
    <div className="session-card">
      <div className="session-head">
        {(() => {
          const art = <Img src={s.posterUrl} width={160} fallback={<Icon name={s.channelId ? 'tv' : 'film'} size={24} />} />;
          const cls = `session-art${s.channelId ? ' is-logo' : ''}`;
          return openTo ? <Link to={openTo} className={cls} tabIndex={-1} aria-hidden="true">{art}</Link> : <div className={cls}>{art}</div>;
        })()}
        <div className="session-body">
          <div className="session-title">{openTo ? <Link to={openTo} title={tr('admin.overview.openItem', { title: s.title })}>{s.title}</Link> : s.title}</div>
          {s.subtitle && <div className="muted session-sub">{s.subtitle}</div>}
          {s.durationMs ? (
            <small className="muted session-time">{formatClock(s.positionMs)} / {formatClock(s.durationMs)}</small>
          ) : (
            <small className="muted session-time">{tr('admin.overview.startedAgo', { time: relativeTime(s.startedAt) })}</small>
          )}
          <div className="session-badges">
            <Badge tone={s.state === 'playing' ? 'success' : s.state === 'paused' ? 'muted' : 'warning'}>{STATE_LABEL[s.state] ?? s.state}</Badge>
            <Badge tone={s.method === 'transcode' ? 'warning' : s.method === 'live' ? 'danger' : 'accent'}>{METHOD_LABEL[s.method] ?? s.method}</Badge>
            {!s.details && s.transcodeInfo && (
              <Badge tone="muted">
                {s.transcodeInfo.videoCodec}/{s.transcodeInfo.audioCodec} · {formatBitrate(s.transcodeInfo.bitrate)} · {s.transcodeInfo.hwAccel === 'none' ? 'CPU' : s.transcodeInfo.hwAccel.toUpperCase()}
              </Badge>
            )}
          </div>
        </div>
      </div>
      {s.durationMs ? <ProgressBar value={pct} className="session-bar" /> : null}
      {s.details ? <SessionDetailsView s={s} d={s.details} /> : (
        <div className="session-meta">
          <span><Icon name={s.platform === 'web' ? 'monitor' : 'device'} size={13} /> {deviceNameLabel(s.deviceName)}</span>
          {s.remoteAddress && <span><Icon name="globe" size={13} /> {s.remoteAddress}</span>}
        </div>
      )}
      {!s.details && <div className="session-rows"><NetworkRow s={s} /></div>}
      <div className="session-user"><Icon name="user" size={14} /> {s.userName}</div>
      <div className="session-controls">
        {s.state === 'paused'
          ? <button className="btn-icon" onClick={() => onCommand(s, 'play')} title={tr('common.resume')} aria-label={tr('common.resume')}><Icon name="play" size={18} /></button>
          : <button className="btn-icon" onClick={() => onCommand(s, 'pause')} title={tr('player.pause')} aria-label={tr('player.pause')}><Icon name="pause" size={18} /></button>}
        <button className="btn-icon session-kill" onClick={() => onKill(s)} title={tr('admin.overview.stopStream')} aria-label={tr('admin.overview.stopStream')}><Icon name="stop" size={18} /></button>
        <button className="btn-icon" onClick={() => onMessage(s)} title={tr('admin.overview.sendMessage')} aria-label={tr('admin.overview.sendMessage')}><Icon name="message" size={18} /></button>
      </div>
    </div>
  );
}

function MessageDialog({ s, onClose }: { s: ActiveSession | null; onClose: () => void }) {
  const toast = useToast();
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
      await api.playback.command(s.id, { action: 'message', text: text.trim(), header: header.trim() || undefined });
      toast.success(tr('admin.overview.messageSentToUsername', { userName: s.userName }));
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={!!s} onClose={onClose} title={s ? tr('admin.overview.messageOn', { userName: s.userName, deviceName: deviceNameLabel(s.deviceName) }) : ''} size="sm"
      footer={<><button className="btn" onClick={onClose}>{tr('player.cancel')}</button><button className="btn btn-primary" disabled={busy || !text.trim()} onClick={send}>{tr('admin.overview.send')}</button></>}>
      <Field label={tr('admin.overview.headerOptional')}><input className="input" value={header} maxLength={100} onChange={(e) => setHeader(e.target.value)} placeholder={tr('admin.overview.messageFromTheServer')} /></Field>
      <Field label={tr('admin.overview.message')}><textarea className="input" rows={3} value={text} maxLength={500} autoFocus onChange={(e) => setText(e.target.value)} /></Field>
    </Modal>
  );
}

export function Overview() {
  const toast = useToast();
  const confirm = useConfirm();
  const stats = useAsync(() => api.system.stats(), []);
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const activity = useAsync(() => api.admin.activity(8, 0), []);
  const tasks = useAsync(() => api.admin.tasks(), []);
  const bandwidth = useAsync(() => api.system.bandwidth(), []);
  const bwTimer = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    api.playback.sessions().then(setSessions).catch(() => setSessions([]));
    const t = window.setInterval(() => stats.reload(), 60000);
    // Every 15 s: the rate chart, and the cards' measured speeds (those change without a session event).
    const b = window.setInterval(() => {
      bandwidth.reload();
      api.playback.sessions().then(setSessions).catch(() => {});
    }, 15000);
    return () => {
      window.clearInterval(t);
      window.clearInterval(b);
      window.clearTimeout(bwTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useServerEvent((ev) => {
    if (ev.type !== 'sessions.updated') return;
    setSessions(ev.sessions);
    // A stream started, stopped or paused: refresh the rate soon (progress updates arrive often; one fetch is enough).
    window.clearTimeout(bwTimer.current);
    bwTimer.current = window.setTimeout(() => bandwidth.reload(), 1500);
  });

  const [messageTo, setMessageTo] = useState<ActiveSession | null>(null);
  const command = async (s: ActiveSession, action: 'pause' | 'play') => {
    try {
      await api.playback.command(s.id, { action });
      setSessions((l) => (l ?? []).map((x) => (x.id === s.id ? { ...x, state: action === 'pause' ? 'paused' : 'playing' } : x)));
    } catch (e) {
      toast.error(e);
    }
  };
  const kill = async (s: ActiveSession) => {
    if (!(await confirm({ title: tr('admin.overview.stopUsernameSStream', { userName: s.userName }), message: s.title, get confirmLabel() { return tr('admin.overview.stopStream'); }, danger: true }))) return;
    try {
      await api.playback.kill(s.id, tr('admin.overview.stoppedByAdmin'));
      setSessions((l) => (l ?? []).filter((x) => x.id !== s.id));
      toast.success(tr('admin.overview.streamStopped'));
    } catch (e) {
      toast.error(e);
    }
  };

  const st = stats.data;
  return (
    <div>
      <AdminHeader heading={heading} help="admin-setup" title={tr('admin.overview.overview')} subtitle={st ? tr('admin.overview.vibeUp', { version: st.version, value: formatUptime(st.uptimeSeconds) }) : undefined} />
      <UpdateBanner />
      <ComputerRequests everyMs={15_000} heading={heading} />
      <h2 className="sr-only">{tr('admin.overview.serverHealth')}</h2>
      <div className="health-grid">
        {!st ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} h={112} />) : (() => {
          const streams = sessions?.length ?? st.activeSessions;
          const transcodes = sessions ? sessions.filter((x) => x.method === 'transcode').length : st.transcodes;
          const failed = (tasks.data ?? []).filter((t) => t.lastResult === 'error');
          const running = (tasks.data ?? []).filter((t) => t.running);
          const lowDisk = st.diskFreeBytes != null && st.diskFreeBytes < 10 * 1024 ** 3;
          return (
            <>
              <Health icon="server" label={tr('admin.overview.server')} value={tr('admin.overview.running')} sub={tr('admin.overview.vibeUp', { version: st.version, value: formatUptime(st.uptimeSeconds) })} tone="ok" to="/admin/activity" />
              <Health icon="play" label={tr('admin.overview.streams')} value={streams} sub={streams ? tr('admin.overview.transcoding', { transcodes }) : tr('admin.overview.nobodyIsWatching')} tone={transcodes > 0 ? 'warn' : 'ok'} to="/admin/settings?tab=transcoding" />
              <BandwidthTile bw={bandwidth.data} />
              <Health icon="database" label={tr('admin.overview.freeDisk')} value={formatBytes(st.diskFreeBytes)} sub={lowDisk ? tr('admin.overview.runningLow') : tr('admin.overview.spaceForRecordingsAnd')} tone={st.diskFreeBytes == null ? undefined : lowDisk ? 'warn' : 'ok'} to="/admin/storage" />
              <Health icon="clock" label={tr('admin.overview.scheduledTasks')} value={tasks.data ? (failed.length ? tr('admin.overview.tasksFailed', { count: failed.length }) : running.length ? tr('admin.overview.tasksRunning', { count: running.length }) : tr('admin.overview.allGood')) : '…'} sub={failed[0]?.name ?? (running[0] ? running[0].name : tasks.data ? tr('admin.overview.taskCount', { count: tasks.data.length }) : undefined)} tone={!tasks.data ? undefined : failed.length ? 'err' : 'ok'} to="/admin/tasks" />
            </>
          );
        })()}
      </div>

      {bandwidth.data && (
        <section className="admin-section">
          <h2 className="section-title">{tr('admin.overview.streamingBandwidth')}</h2>
          <BandwidthChart report={bandwidth.data} />
        </section>
      )}

      <section className="admin-section">
        <h2 className="section-title">{tr('roulette.library')}</h2>
        <div className="stat-grid">
          {!st ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} h={96} />) : (
            <>
              <Stat icon="film" label={tr('admin.branding.movies')} value={st.movies.toLocaleString()} to="/admin/libraries" />
              <Stat icon="shows" label={tr('web.requests.shows')} value={st.shows.toLocaleString()} to="/admin/libraries" />
              <Stat icon="layers" label={tr('item.episodes')} value={st.episodes.toLocaleString()} />
              <Stat icon="music" label={tr('admin.overview.tracks')} value={st.tracks.toLocaleString()} />
              <Stat icon="tv" label={tr('admin.overview.channels')} value={st.channels.toLocaleString()} to="/admin/channels" />
              <Stat icon="users" label={tr('admin.serverSettings.users')} value={st.users} to="/admin/users" />
              <Stat icon="recordOutline" label={tr('admin.overview.recordingsScheduled')} value={st.recordingsScheduled} />
              <Stat icon="server" label={tr('nav.libraries')} value={st.libraries} to="/admin/libraries" />
            </>
          )}
        </div>
      </section>
      {stats.error && <p className="form-error">{stats.error}</p>}

      <section className="admin-section">
        <h2 className="section-title">{tr('web.phoneRemote.nowPlaying')} {sessions && sessions.length > 0 && <Badge tone="success">{sessions.length}</Badge>}</h2>
        {sessions === null ? <Skeleton h={120} /> : sessions.length === 0 ? (
          <EmptyState icon="play" title={tr('admin.overview.nobodyIsWatchingRight')} message={tr('admin.overview.activeStreamsAppearHere')} />
        ) : (
          <div className="session-grid">{sessions.map((s) => <SessionCard key={s.id} s={s} onKill={kill} onCommand={command} onMessage={setMessageTo} />)}</div>
        )}
      </section>

      <MessageDialog s={messageTo} onClose={() => setMessageTo(null)} />

      <section className="admin-section">
        <h2 className="section-title">{tr('admin.overview.recentActivity')} <Link to="/admin/activity" className="see-all">{tr('row.seeAll')}</Link></h2>
        {activity.data?.items.length ? (
          <ul className="activity-list compact">
            {activity.data.items.map((a) => (
              <li key={a.id} className={`sev-${a.severity}`}>
                <span className="activity-dot" />
                <span className="activity-msg">{a.message}</span>
                <span className="muted">{relativeTime(a.at)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">{activity.loading ? tr('admin.overview.loading') : tr('admin.overview.noActivityYet')}</p>}
      </section>

      <section className="admin-section">
        <h2 className="section-title">{tr('admin.weekly.title')} <Link to="/admin/activity?tab=week" className="see-all">{tr('row.seeAll')}</Link></h2>
        <WeeklySummary limit={6} />
      </section>
    </div>
  );
}
