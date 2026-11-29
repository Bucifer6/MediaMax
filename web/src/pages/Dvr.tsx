import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Recording, RecordingRule } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { Badge, Button, EmptyState, ErrorState, Field, Modal, PageHeader, Skeleton, Switch, Tabs, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatBytes, formatTime, relativeTime, weekdayNames } from '../utils/format';
import { HelpLink } from '../components/HelpLink';
import { t as tr } from '../i18n';
import '../styles/epg.css';

type Tab = 'upcoming' | 'completed' | 'rules';

const STATUS_LABEL: Record<string, string> = { get scheduled() { return tr('admin.backups.scheduled'); }, get recording() { return tr('web.livePlayer.recording'); }, get completed() { return tr('web.dvr.recorded'); }, get failed() { return tr('admin.serverImport.failed'); }, get cancelled() { return tr('web.dvr.cancelled'); } };


function ruleChips(r: RecordingRule): string[] {
  const parts = [r.channelId ? tr('web.dvr.oneChannel') : tr('web.dvr.anyChannel'), r.newOnly ? tr('web.dvr.newEpisodesOnly') : tr('web.dvr.allAirings')];
  if (r.daysOfWeek?.length) parts.push(r.daysOfWeek.map((d) => weekdayNames('short')[d]).join(', '));
  if (r.timeFrom && r.timeTo) parts.push(`${r.timeFrom}–${r.timeTo}`);
  if (r.skipRepeats) parts.push(tr('web.dvr.skipRepeats'));
  parts.push(r.keepLatest ? tr('web.dvr.keepLatestN', { value: r.keepLatest }) : tr('web.dvr.keepAll'), tr('web.dvr.priorityN', { value: r.priority }), tr('web.dvr.paddingMin', { before: r.paddingBeforeMin, after: r.paddingAfterMin }));
  return parts;
}

function formatGap(sec: number) {
  if (sec < 90) return `${Math.max(1, Math.round(sec))}s`;
  const m = Math.round(sec / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

function RecordingRow({ r, onDelete, onPriority }: { r: Recording; onDelete: (r: Recording) => void; onPriority: (r: Recording, p: number) => void }) {
  const conflict = !!r.conflict && r.status === 'scheduled';
  const tone = conflict ? 'warning' : r.status === 'recording' ? 'live' : r.status === 'completed' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'cancelled' ? 'muted' : 'outline';
  const active = r.status === 'scheduled' || r.status === 'recording';
  return (
    <li className={`rec-row ${r.status === 'recording' ? 'is-recording' : ''} ${conflict ? 'is-conflict' : ''} ${r.status === 'failed' ? 'is-failed' : ''}`}>
      <div className="rec-when">
        <strong>{formatTime(r.start)} – {formatTime(r.end)}</strong>
        <span>{r.status === 'scheduled' ? relativeTime(r.start) : new Date(r.start).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</span>
      </div>
      <div className="rec-info">
        <div className="rec-title">
          {r.status === 'recording' && <span className="live-dot rec-dot" aria-hidden="true" />}<span>{r.title}</span>
        </div>
        <div className="rec-sub">
          <span>{r.channelName}</span>
          {r.ruleId && <><span aria-hidden="true">·</span><Icon name="layers" size={12} /> <span>{tr('roulette.series')}</span></>}
          {r.sizeBytes ? <><span aria-hidden="true">·</span><span>{formatBytes(r.sizeBytes)}</span></> : null}
          {r.status === 'scheduled' && r.priority !== 50 && <><span aria-hidden="true">·</span><span>{tr('web.dvr.priorityPriority', { priority: r.priority })}</span></>}
        </div>
        {conflict && (
          <div className="rec-conflict" role="note">
            <Icon name="alert" size={14} /> {tr('web.dvr.wontRecordEveryTuner')}
            <button className="btn btn-xs" onClick={() => onPriority(r, 100)} disabled={r.priority >= 100}>{tr('web.dvr.makeTopPriority')}</button>
          </div>
        )}
        {r.error && <div className="rec-error">{r.error}</div>}
        {!!r.gapSeconds && r.gapSeconds > 0 && (
          <div className="rec-note"><Icon name="alert" size={12} /> {tr('web.dvr.recordingWasInterruptedFor')}{formatGap(r.gapSeconds)} {tr('web.dvr.serverRestartTheParts')}</div>
        )}
        {!!r.leftoverParts?.length && (
          <div className="rec-note">
            {r.leftoverParts.length === 1 ? tr('web.dvr.aPartRecordedBefore') : tr('web.dvr.partsRecordedBeforeThe', { leftoverParts: r.leftoverParts.length })} {tr('web.dvr.couldNotBeJoined')} {r.leftoverParts.length === 1 ? 'is' : 'are'} {tr('web.dvr.keptSeparatelyDeletedWith')}{' '}
            {r.leftoverParts.map((p) => <code key={p.name}>{p.name}{p.sizeBytes ? ` (${formatBytes(p.sizeBytes)})` : ''}</code>)}
          </div>
        )}
        {r.description && <p className="rec-desc">{r.description}</p>}
      </div>
      <Badge tone={tone} className="rec-status">{conflict ? tr('web.dvr.conflict') : STATUS_LABEL[r.status] ?? r.status}</Badge>
      <div className="rec-actions">
        {r.itemId && (
          <Link to={`/play/${r.itemId}`} className="btn btn-primary btn-sm"><Icon name="play" size={14} /> {tr('common.play')}</Link>
        )}
        {r.status === 'recording' && (
          <Link to={`/watch/live/${r.channelId}`} className="btn btn-sm"><Icon name="tv" size={14} /> {tr('web.dvr.watchLive')}</Link>
        )}
        <button className="btn-icon btn-icon-sm" onClick={() => onDelete(r)} aria-label={active ? tr('web.dvr.cancelRecording2', { title: r.title }) : tr('web.dvr.deleteRecording', { title: r.title })} title={active ? tr('player.cancel') : tr('item.delete')}>
          <Icon name={active ? 'x' : 'trash'} size={16} />
        </button>
      </div>
    </li>
  );
}

/** Scheduled recordings grouped by day ("Today", "Tomorrow", "Wed 26 Nov"). */
function byDay(list: Recording[]): [string, Recording[]][] {
  const out = new Map<string, Recording[]>();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (const r of list) {
    const d = new Date(r.start);
    d.setHours(0, 0, 0, 0);
    const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
    const key = r.status === 'recording' ? tr('web.dvr.recordingNow') : diff === 0 ? tr('web.dvr.today') : diff === 1 ? tr('web.dvr.tomorrow') : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
    if (!out.has(key)) out.set(key, []);
    out.get(key)!.push(r);
  }
  return [...out];
}

export default function DvrPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('upcoming');
  const recs = useAsync(() => api.dvr.recordings(), []);
  const rules = useAsync(() => api.dvr.rules(), []);
  const defaults = useAsync(() => api.dvr.defaults().catch(() => ({ paddingBeforeMin: 1, paddingAfterMin: 5 })), []);
  const padBefore = defaults.data?.paddingBeforeMin ?? 1;
  const padAfter = defaults.data?.paddingAfterMin ?? 5;
  const [editRule, setEditRule] = useState<Partial<RecordingRule> | null>(null);

  useServerEvent((ev) => {
    if (ev.type === 'recording.updated') {
      recs.setData((list) => {
        const l = list ?? [];
        return l.some((x) => x.id === ev.recording.id) ? l.map((x) => (x.id === ev.recording.id ? ev.recording : x)) : [...l, ev.recording];
      });
    }
  });

  const all = recs.data ?? [];
  const upcoming = all.filter((r) => r.status === 'scheduled' || r.status === 'recording').sort((a, b) => a.start.localeCompare(b.start));
  const done = all.filter((r) => r.status === 'completed' || r.status === 'failed' || r.status === 'cancelled').sort((a, b) => b.start.localeCompare(a.start));

  const del = async (r: Recording) => {
    const active = r.status === 'scheduled' || r.status === 'recording';
    if (!(await confirm({ title: active ? tr('web.dvr.cancelThisRecording') : tr('web.dvr.deleteThisRecording'), message: r.title, confirmLabel: active ? tr('web.dvr.cancelRecording') : tr('item.delete'), danger: true }))) return;
    try {
      await api.dvr.removeRecording(r.id);
      recs.setData((l) => (l ?? []).filter((x) => x.id !== r.id));
    } catch (e) {
      toast.error(e);
    }
  };

  const setPriority = async (r: Recording, priority: number) => {
    try {
      const u = await api.dvr.updateRecording(r.id, { priority });
      recs.setData((l) => (l ?? []).map((x) => (x.id === u.id ? u : x)));
      recs.reload(); // other recordings' conflict flags may have changed
    } catch (e) {
      toast.error(e);
    }
  };

  const saveRule = async () => {
    if (!editRule?.titleMatch?.trim()) return;
    try {
      const body = {
        titleMatch: editRule.titleMatch.trim(),
        channelId: editRule.channelId || null,
        newOnly: editRule.newOnly ?? true,
        keepLatest: editRule.keepLatest ?? null,
        paddingBeforeMin: editRule.paddingBeforeMin ?? padBefore,
        paddingAfterMin: editRule.paddingAfterMin ?? padAfter,
        enabled: editRule.enabled ?? true,
        priority: editRule.priority ?? 50,
        daysOfWeek: editRule.daysOfWeek?.length ? editRule.daysOfWeek : null,
        timeFrom: editRule.timeFrom && editRule.timeTo ? editRule.timeFrom : null,
        timeTo: editRule.timeFrom && editRule.timeTo ? editRule.timeTo : null,
        skipRepeats: editRule.skipRepeats ?? true,
      };
      if (editRule.id) {
        const r = await api.dvr.updateRule(editRule.id, body);
        rules.setData((l) => (l ?? []).map((x) => (x.id === r.id ? r : x)));
      } else {
        const r = await api.dvr.createRule(body);
        rules.setData((l) => [...(l ?? []), r]);
      }
      setEditRule(null);
      toast.success(tr('web.dvr.seriesRuleSaved'));
      recs.reload();
    } catch (e) {
      toast.error(e);
    }
  };

  const toggleRule = async (r: RecordingRule) => {
    try {
      const u = await api.dvr.updateRule(r.id, { enabled: !r.enabled });
      rules.setData((l) => (l ?? []).map((x) => (x.id === u.id ? u : x)));
    } catch (e) {
      toast.error(e);
    }
  };
  const deleteRule = async (r: RecordingRule) => {
    if (!(await confirm({ title: tr('web.dvr.deleteSeriesRuleTitlematch', { titleMatch: r.titleMatch }), get confirmLabel() { return tr('item.delete'); }, danger: true }))) return;
    try {
      await api.dvr.removeRule(r.id);
      rules.setData((l) => (l ?? []).filter((x) => x.id !== r.id));
    } catch (e) {
      toast.error(e);
    }
  };

  const recordingNow = upcoming.filter((r) => r.status === 'recording').length;
  const conflicts = upcoming.filter((r) => r.conflict && r.status === 'scheduled');
  const newRule = () => setEditRule({ newOnly: true, paddingBeforeMin: padBefore, paddingAfterMin: padAfter, enabled: true, priority: 50, skipRepeats: true });

  return (
    <div className="page dvr-page">
      <PageHeader
        title={<>{tr('nav.recordings')} <HelpLink slug="recordings" label={tr('nav.recordings')} /></>}
        actions={(
          <>
            <Link to="/livetv/guide" className="btn"><Icon name="guide" size={16} /> {tr('web.dvr.scheduleFromGuide')}</Link>
            <Button variant="ghost" icon="plus" onClick={newRule}>{tr('web.dvr.seriesRule')}</Button>
          </>
        )}
      />
      {recs.data && (recordingNow > 0 || conflicts.length > 0) && (
        <div className="dvr-summary" aria-label={tr('admin.guideAdmin.status')}>
          {recordingNow > 0 && <span className="dvr-stat is-live"><span className="live-dot" aria-hidden="true" /> {tr('web.dvr.recordingNow')} <strong>{recordingNow}</strong></span>}
          {conflicts.length > 0 && <span className="dvr-stat is-warn"><Icon name="alert" size={14} /> {tr('web.dvr.conflicts')} <strong>{conflicts.length}</strong></span>}
        </div>
      )}
      {conflicts.length > 0 && tab === 'upcoming' && (
        <div className="dvr-conflicts" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>{conflicts.length === 1 ? tr('web.dvr.1RecordingWontHappen') : tr('web.dvr.recordingsWontHappen', { conflicts: conflicts.length })}</strong>
            <p>{tr('web.dvr.everyTunerOrProvider')} {conflicts.length === 1 ? tr('web.dvr.thatTime') : tr('web.dvr.thoseTimes')}. {tr('web.dvr.makeTopPriorityBelow', { count: conflicts.length })}</p>
          </div>
        </div>
      )}
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'upcoming', label: <>{tr('admin.backups.scheduled')} {upcoming.length > 0 && <span className="tab-count">{upcoming.length}</span>}</> },
          { value: 'completed', label: <>{tr('web.dvr.recorded')} {done.length > 0 && <span className="tab-count">{done.length}</span>}</> },
          { value: 'rules', label: <>{tr('web.dvr.seriesRules')} {rules.data?.length ? <span className="tab-count">{rules.data.length}</span> : null}</> },
        ]}
      />
      <div className="dvr-body">
        {tab !== 'rules' ? (
          recs.loading && !recs.data ? (
            <div>{[0, 1, 2].map((i) => <Skeleton key={i} h={72} r={14} style={{ marginBottom: 8 }} />)}</div>
          ) : recs.error ? (
            <ErrorState message={recs.error} onRetry={recs.reload} />
          ) : (tab === 'upcoming' ? upcoming : done).length === 0 ? (
            <EmptyState icon="recordOutline" title={tab === 'upcoming' ? tr('web.dvr.nothingScheduled') : tr('web.dvr.noRecordingsYet')} message={tr('web.dvr.openTheGuidePick')} action={<Link to="/livetv/guide" className="btn"><Icon name="guide" size={16} /> {tr('web.dvr.openTheGuide')}</Link>} />
          ) : tab === 'upcoming' ? (
            byDay(upcoming).map(([day, list]) => (
              <section key={day} className="dvr-day" aria-label={day}>
                <h2 className="dvr-day-title">{day}</h2>
                <ul className="rec-list">{list.map((r) => <RecordingRow key={r.id} r={r} onDelete={del} onPriority={setPriority} />)}</ul>
              </section>
            ))
          ) : (
            <ul className="rec-list">{done.map((r) => <RecordingRow key={r.id} r={r} onDelete={del} onPriority={setPriority} />)}</ul>
          )
        ) : rules.loading && !rules.data ? (
          <Skeleton h={120} r={14} />
        ) : !rules.data?.length ? (
          <EmptyState icon="layers" title={tr('web.dvr.noSeriesRules')} message={tr('web.dvr.rulesAutomaticallyRecordEvery')} action={<Button variant="primary" icon="plus" onClick={newRule}>{tr('web.dvr.newRule')}</Button>} />
        ) : (
          <ul className="rec-list">
            {rules.data.map((r) => (
              <li key={r.id} className={`rec-row rule-row ${r.enabled ? '' : 'is-off'}`}>
                <span className="rule-icon" aria-hidden="true"><Icon name="layers" size={20} /></span>
                <div className="rec-info">
                  <div className="rec-title"><span>“{r.titleMatch}”</span>{!r.enabled && <Badge tone="muted">{tr('player.paused')}</Badge>}</div>
                  <div className="rule-chips">{ruleChips(r).map((c) => <Badge key={c} tone="outline">{c}</Badge>)}</div>
                </div>
                <input type="checkbox" className="switch" checked={r.enabled} onChange={() => toggleRule(r)} aria-label={tr('web.dvr.ruleTitlematchEnabled', { titleMatch: r.titleMatch })} />
                <div className="rec-actions">
                  <button className="btn-icon btn-icon-sm" onClick={() => setEditRule(r)} aria-label={tr('web.dvr.editRuleTitlematch', { titleMatch: r.titleMatch })} title={tr('common.edit')}><Icon name="edit" size={16} /></button>
                  <button className="btn-icon btn-icon-sm" onClick={() => deleteRule(r)} aria-label={tr('web.dvr.deleteRuleTitlematch', { titleMatch: r.titleMatch })} title={tr('item.delete')}><Icon name="trash" size={16} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Modal
        open={!!editRule}
        onClose={() => setEditRule(null)}
        title={editRule?.id ? tr('web.dvr.editSeriesRule') : tr('web.dvr.newSeriesRule')}
        footer={<><button className="btn btn-ghost" onClick={() => setEditRule(null)}>{tr('player.cancel')}</button><button className="btn btn-primary" onClick={saveRule} disabled={!editRule?.titleMatch?.trim()}>{tr('settings.audio.save')}</button></>}
      >
        {editRule && (
          <div className="form-grid">
            <Field label={tr('web.dvr.titleContains')}><input className="input" value={editRule.titleMatch ?? ''} onChange={(e) => setEditRule({ ...editRule, titleMatch: e.target.value })} autoFocus /></Field>
            <div className="form-row form-row-3">
              <Field label={tr('web.dvr.startEarlyMin')}><input className="input" type="number" min={0} value={editRule.paddingBeforeMin ?? 0} onChange={(e) => setEditRule({ ...editRule, paddingBeforeMin: Number(e.target.value) })} /></Field>
              <Field label={tr('web.dvr.endLateMin')}><input className="input" type="number" min={0} value={editRule.paddingAfterMin ?? 0} onChange={(e) => setEditRule({ ...editRule, paddingAfterMin: Number(e.target.value) })} /></Field>
              <Field label={tr('web.dvr.keepLatest')} hint={tr('web.dvr.blankKeepAll')}><input className="input" type="number" min={1} value={editRule.keepLatest ?? ''} onChange={(e) => setEditRule({ ...editRule, keepLatest: e.target.value ? Number(e.target.value) : null })} /></Field>
            </div>
            <Field label={tr('web.dvr.days')} hint={tr('web.dvr.noneSelectedEveryDay')}>
              <div className="chip-row" style={{ display: "flex", flexWrap: "wrap", gap: 6 }} role="group" aria-label={tr('web.dvr.daysOfTheWeek')}>
                {weekdayNames('short').map((d, i) => {
                  const on = editRule.daysOfWeek?.includes(i) ?? false;
                  return (
                    <button key={d} type="button" className={`chip${on ? ' active' : ''}`} aria-pressed={on}
                      onClick={() => setEditRule({ ...editRule, daysOfWeek: on ? (editRule.daysOfWeek ?? []).filter((x) => x !== i) : [...(editRule.daysOfWeek ?? []), i].sort() })}>
                      {d}
                    </button>
                  );
                })}
              </div>
            </Field>
            <div className="form-row form-row-3">
              <Field label={tr('admin.branding.from')} hint={tr('web.dvr.optionalTimeWindow')}><input className="input" type="time" value={editRule.timeFrom ?? ''} onChange={(e) => setEditRule({ ...editRule, timeFrom: e.target.value || null })} /></Field>
              <Field label={tr('admin.branding.to')}><input className="input" type="time" value={editRule.timeTo ?? ''} onChange={(e) => setEditRule({ ...editRule, timeTo: e.target.value || null })} /></Field>
              <Field label={tr('admin.guideAdmin.priority')} hint={tr('web.dvr.099WinsTuner')}><input className="input" type="number" min={0} max={99} value={editRule.priority ?? 50} onChange={(e) => setEditRule({ ...editRule, priority: Number(e.target.value) })} /></Field>
            </div>
            <Switch checked={editRule.newOnly ?? true} onChange={(v) => setEditRule({ ...editRule, newOnly: v })} label={tr('web.dvr.newEpisodesOnly')} />
            <Switch checked={editRule.skipRepeats ?? true} onChange={(v) => setEditRule({ ...editRule, skipRepeats: v })} label={tr('web.dvr.skipEpisodesAlreadyRecorded')} />
            <Switch checked={editRule.enabled ?? true} onChange={(v) => setEditRule({ ...editRule, enabled: v })} label={tr('admin.branding.enabled')} />
          </div>
        )}
      </Modal>
    </div>
  );
}
