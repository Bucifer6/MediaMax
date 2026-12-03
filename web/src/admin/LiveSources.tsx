import { useState } from 'react';
import type { ChannelCategory, LiveSource, TunerRecording } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { Badge, Dropdown, EmptyState, ErrorState, Modal, Skeleton, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { AccountInfo, SourceForm, isTuner, sourceTypeInfo } from '../components/SourceForm';
import { relativeTime, formatDateTime } from '../utils/format';
import { withToken } from '../api/client';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

function Categories({ source }: { source: LiveSource }) {
  const toast = useToast();
  const cats = useAsync(() => api.livetv.categories(source.id), [source.id]);
  const [filter, setFilter] = useState('');
  const list = [...(cats.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const patch = async (c: ChannelCategory, body: { hidden?: boolean; sortOrder?: number }) => {
    cats.setData((d) => (d ?? []).map((x) => (x.id === c.id ? { ...x, ...body } : x)));
    try {
      await api.livetv.updateCategory(c.id, body);
    } catch (e) {
      toast.error(e);
      cats.reload();
    }
  };
  const move = async (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const re = [...list];
    [re[i], re[j]] = [re[j]!, re[i]!];
    const updated = re.map((c, idx) => ({ ...c, sortOrder: idx }));
    cats.setData(updated);
    try {
      await Promise.all(updated.filter((c, idx) => list[idx]?.id !== c.id).map((c) => api.livetv.updateCategory(c.id, { sortOrder: c.sortOrder })));
    } catch (e) {
      toast.error(e);
      cats.reload();
    }
  };
  const setAll = async (hidden: boolean) => {
    const targets = list.filter((c) => c.hidden !== hidden && c.name.toLowerCase().includes(filter.toLowerCase()));
    cats.setData((d) => (d ?? []).map((x) => (targets.some((t) => t.id === x.id) ? { ...x, hidden } : x)));
    try {
      await Promise.all(targets.map((c) => api.livetv.updateCategory(c.id, { hidden })));
    } catch (e) {
      toast.error(e);
      cats.reload();
    }
  };

  if (cats.loading && !cats.data) return <Skeleton h={160} />;
  if (!list.length) return <p className="muted">{tr('admin.liveSources.noCategoriesYetRefresh')}</p>;
  const shown = list.filter((c) => c.name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="cat-admin">
      <div className="toolbar">
        <input className="input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tr('admin.liveSources.filterCategories')} />
        <button className="btn btn-sm" onClick={() => setAll(false)}>{tr('admin.liveSources.showAll')}</button>
        <button className="btn btn-sm" onClick={() => setAll(true)}>{tr('admin.liveSources.hideAll')}</button>
        <span className="muted">{tr('admin.liveSources.visible', { value: list.filter((c) => !c.hidden).length, total: list.length })}</span>
      </div>
      <ul className="cat-admin-list">
        {shown.map((c) => {
          const i = list.indexOf(c);
          return (
            <li key={c.id} className={c.hidden ? 'dim' : ''}>
              <div className="lib-order">
                <button className="btn-icon" onClick={() => move(i, -1)} disabled={i === 0 || !!filter} aria-label={tr('admin.branding.moveUp')}><Icon name="chevronUp" size={14} /></button>
                <button className="btn-icon" onClick={() => move(i, 1)} disabled={i === list.length - 1 || !!filter} aria-label={tr('admin.branding.moveDown')}><Icon name="chevronDown" size={14} /></button>
              </div>
              <span className="cat-admin-name">{c.name}</span>
              <span className="muted">{tr('admin.liveSources.ch', { value: c.channelCount })}</span>
              <button className="btn-icon" onClick={() => patch(c, { hidden: !c.hidden })} aria-label={c.hidden ? tr('hero.show') : tr('hero.hide')} title={c.hidden ? tr('admin.liveSources.hiddenClickToShow') : tr('admin.liveSources.visibleClickToHide')}>
                <Icon name={c.hidden ? 'eyeOff' : 'eye'} size={16} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** TVHeadend: finished recordings on the backend (read-only; files download through Vibe). */
function TunerRecordings({ source }: { source: LiveSource }) {
  const recs = useAsync(() => api.livetv.tunerRecordings(source.id), [source.id]);
  if (recs.loading && !recs.data) return <Skeleton h={160} />;
  if (recs.error) return <ErrorState message={recs.error} onRetry={recs.reload} />;
  if (!recs.data?.length) return <p className="muted">{tr('admin.liveSources.noFinishedRecordingsOnName', { name: source.name })}</p>;
  return (
    <ul className="cat-admin-list tuner-recordings">
      {recs.data.map((r: TunerRecording) => (
        <li key={r.id}>
          <div className="cat-admin-name">
            <strong>{r.title}</strong>{r.subtitle ? ` — ${r.subtitle}` : ''}
            <div className="muted">{[r.channelName, r.start && formatDateTime(r.start), r.sizeBytes ? `${(r.sizeBytes / 1e9).toFixed(1)} GB` : null, r.status].filter(Boolean).join(' · ')}</div>
          </div>
          <a className="btn btn-sm" href={withToken(`/api/v1/livetv/sources/${encodeURIComponent(source.id)}/recordings/${encodeURIComponent(r.id)}/file`)} download>
            <Icon name="download" size={14} /> {tr('item.download')}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function LiveSourcesAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const sources = useAsync(() => api.livetv.sources(), []);
  const [edit, setEdit] = useState<LiveSource | 'new' | null>(null);
  const [cats, setCats] = useState<LiveSource | null>(null);
  const [recs, setRecs] = useState<LiveSource | null>(null);
  useServerEvent((ev) => {
    if (ev.type === 'task.updated' && /epg|guide|channel|iptv|source/i.test(ev.task.id + ev.task.name) && !ev.task.running) sources.reload();
  });

  const upsert = (s: LiveSource) =>
    sources.setData((d) => {
      const arr = d ?? [];
      return arr.some((x) => x.id === s.id) ? arr.map((x) => (x.id === s.id ? s : x)) : [...arr, s];
    });

  const refresh = async (s: LiveSource) => {
    try {
      await api.livetv.refreshSource(s.id);
      toast.success(tr('admin.liveSources.refreshingChannelsGuide', { name: s.name, value: s.importVod || s.importSeries ? tr('admin.liveSources.vodSeries') : '' }));
      window.setTimeout(() => sources.reload(), 4000);
    } catch (e) {
      toast.error(e);
    }
  };
  const toggle = async (s: LiveSource, patch: Partial<LiveSource>) => {
    upsert({ ...s, ...patch });
    try {
      upsert(await api.livetv.updateSource(s.id, patch as never));
    } catch (e) {
      toast.error(e);
      sources.reload();
    }
  };
  const remove = async (s: LiveSource) => {
    if (!(await confirm({ title: tr('admin.guideAdmin.removeName', { name: s.name }), get message() { return tr('admin.liveSources.itsChannelsGuideData'); }, get confirmLabel() { return tr('admin.liveSources.removeSource'); }, danger: true }))) return;
    try {
      await api.livetv.removeSource(s.id);
      sources.setData((d) => (d ?? []).filter((x) => x.id !== s.id));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div>
<AdminHeader help="admin-live-tv" title={tr('admin.liveSources.liveTvSources')} subtitle={tr('admin.liveSources.xtreamCodesM3uPlaylists')} actions={<button className="btn btn-primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} /> {tr('web.sourceForm.addSource')}</button>} />
      {sources.loading && !sources.data ? <Skeleton h={200} /> : sources.error ? <ErrorState message={sources.error} onRetry={sources.reload} /> : !sources.data?.length ? (
        <EmptyState icon="antenna" title={tr('admin.liveSources.noLiveTvSources')} message={tr('admin.liveSources.connectAnIptvProvider')} action={<button className="btn btn-primary" onClick={() => setEdit('new')}>{tr('web.sourceForm.addSource')}</button>} />
      ) : (
        <div className="source-list">
          {sources.data.map((s) => (
            <div key={s.id} className={`source-card ${s.enabled ? '' : 'dim'}`}>
              <div className="source-head">
                <span className="lib-icon"><Icon name={sourceTypeInfo(s.type).icon} size={24} /></span>
                <div className="source-title">
                  <strong>{s.name}</strong>
                  <div className="muted">{sourceTypeInfo(s.type).label} · {s.url}</div>
                </div>
                <input type="checkbox" className="switch" checked={s.enabled} onChange={(e) => toggle(s, { enabled: e.target.checked })} aria-label={tr('admin.branding.enabled')} />
                <Dropdown
                  trigger={({ onClick }) => <button className="btn-icon" onClick={onClick} aria-label={tr('nav.more')}><Icon name="more" /></button>}
                  items={[
                    { get label() { return tr('common.edit'); }, icon: 'edit', onClick: () => setEdit(s) },
                    { get label() { return tr('admin.liveSources.categories'); }, icon: 'layers', onClick: () => setCats(s) },
                    { get label() { return tr('admin.liveSources.refreshNow'); }, icon: 'refresh', onClick: () => refresh(s) },
                    ...(s.type === 'tvheadend' ? [{ get label() { return tr('admin.liveSources.recordingsOnTvheadend'); }, icon: 'record' as const, onClick: () => setRecs(s) }] : []),
                    { divider: true, label: '' },
                    { get label() { return tr('item.remove'); }, icon: 'trash', danger: true, onClick: () => remove(s) },
                  ]}
                />
              </div>
              <div className="source-stats">
                <span><Icon name="tv" size={14} /> {tr('admin.liveSources.tolocalestringChannels', { toLocaleString: s.channelCount.toLocaleString() })}</span>
                <span><Icon name="clock" size={14} /> {tr('admin.liveSources.refreshedEveryHours', { time: relativeTime(s.lastRefreshAt), hours: s.refreshIntervalHours })}</span>
                {s.maxConnections != null && <span><Icon name="users" size={14} /> {tr('admin.liveSources.maxMaxconnectionsStreams', { maxConnections: s.maxConnections })}</span>}
                {isTuner(s.type) && s.deviceInfo && (
                  <span title={s.deviceInfo.tuners.join('\n')}><Icon name="antenna" size={14} /> {[s.deviceInfo.name, s.tunerCount != null ? tr('admin.liveSources.tunerCount', { count: s.tunerCount }) : null].filter(Boolean).join(' · ')}</span>
                )}
                {s.proxyStreams && <Badge tone="muted">{tr('admin.liveSources.restreamed')}</Badge>}
              </div>
              {s.accountInfo && <AccountInfo info={s.accountInfo} />}
              {s.lastError && <div className="test-result fail compact"><Icon name="alert" size={16} /> {s.lastError}</div>}
              {s.type === 'xtream' && (
                <div className="source-toggles">
                  <Switch checked={s.importVod} onChange={(v) => toggle(s, { importVod: v })} label={tr('web.sourceForm.importVodMovies')} />
                  <Switch checked={s.importSeries} onChange={(v) => toggle(s, { importSeries: v })} label={tr('web.sourceForm.importSeries')} />
                </div>
              )}
              <div className="source-actions">
                <button className="btn btn-sm" onClick={() => refresh(s)}><Icon name="refresh" size={14} /> {tr('admin.guideAdmin.refresh')}</button>
                <button className="btn btn-sm" onClick={() => setCats(s)}><Icon name="layers" size={14} /> {tr('admin.liveSources.categories')}</button>
                <button className="btn btn-sm btn-ghost" onClick={() => setEdit(s)}><Icon name="edit" size={14} /> {tr('common.edit')}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? tr('admin.liveSources.addLiveTvSource') : tr('admin.guideAdmin.edit', { value: edit ? (edit as LiveSource).name : '' })} size="lg">
        {edit && <SourceForm initial={edit === 'new' ? undefined : edit} onCancel={() => setEdit(null)} onSaved={(s) => { upsert(s); setEdit(null); }} />}
      </Modal>
      <Modal open={!!cats} onClose={() => setCats(null)} title={tr('admin.liveSources.categoriesName', { name: cats?.name ?? '' })} size="md">
        {cats && <Categories source={cats} />}
      </Modal>
      <Modal open={!!recs} onClose={() => setRecs(null)} title={tr('admin.liveSources.recordingsName', { name: recs?.name ?? '' })} size="md">
        {recs && <TunerRecordings source={recs} />}
      </Modal>
    </div>
  );
}
