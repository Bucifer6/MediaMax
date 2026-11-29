import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Channel } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync, useDebounced } from '../hooks';
import { EmptyState, Field, Img, Modal, Skeleton } from '../components/ui';
import { Icon } from '../components/Icon';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

const PAGE = 100;

function ChannelEditor({ channel, onClose, onSaved }: { channel: Channel; onClose: () => void; onSaved: (c: Channel) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ number: channel.number?.toString() ?? '', name: channel.name, epgChannelId: channel.epgChannelId ?? '', logoUrl: channel.logoUrl ?? '', hidden: channel.hidden });
  const save = async () => {
    try {
      const c = await api.livetv.updateChannel(channel.id, {
        number: f.number === '' ? null : Number(f.number),
        name: f.name,
        epgChannelId: f.epgChannelId || null,
        logoUrl: f.logoUrl || null,
        hidden: f.hidden,
      });
      onSaved(c);
      toast.success(tr('admin.channels.channelSaved'));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <Modal open onClose={onClose} title={tr('settings.profiles.editNamed', { name: channel.name })} footer={<><button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button><button className="btn btn-primary" onClick={save}>{tr('settings.audio.save')}</button></>}>
      <div className="form-grid">
        <div className="form-row">
          <Field label={tr('admin.channels.number')}><input className="input" type="number" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
          <Field label={tr('settings.profiles.name')}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        </div>
        <Field label={tr('admin.channels.epgChannelId')} hint={<>{tr('admin.channels.aGuideChannelId')} <Link to="/admin/guide?tab=matching">{tr('admin.guideAdmin.guideMatching')}</Link> {tr('admin.channels.pageLetsYouSearch')}</>}><input className="input" value={f.epgChannelId} onChange={(e) => setF({ ...f, epgChannelId: e.target.value })} /></Field>
        <Field label={tr('admin.channels.logoUrl')}>
          <div className="logo-field">
            <span className="ch-logo"><Img src={f.logoUrl} width={80} fallback={<Icon name="tv" size={16} />} /></span>
            <input className="input" value={f.logoUrl} onChange={(e) => setF({ ...f, logoUrl: e.target.value })} />
          </div>
        </Field>
        <label className="check-inline"><input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} /> {tr('admin.channels.hiddenFromUsers')}</label>
      </div>
    </Modal>
  );
}

export function ChannelsAdmin() {
  const toast = useToast();
  const sources = useAsync(() => api.livetv.sources().catch(() => []), []);
  const [sourceId, setSourceId] = useState('');
  const cats = useAsync(() => api.livetv.categories(sourceId || undefined).catch(() => []), [sourceId]);
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 250);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<Channel | null>(null);
  const req = useRef(0);

  const load = async (offset: number) => {
    const id = ++req.current;
    setLoading(true);
    try {
      const r = await api.livetv.channels({ sourceId: sourceId || undefined, categoryId: categoryId || undefined, search: q || undefined, limit: PAGE, offset, withEpg: false, guideStatus: true });
      if (id !== req.current) return;
      setChannels((c) => (offset ? [...c, ...r.items] : r.items));
      setTotal(r.total);
    } catch (e) {
      toast.error(e);
    } finally {
      if (id === req.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, categoryId, q]);

  const quick = async (c: Channel, body: { hidden?: boolean; number?: number | null }) => {
    setChannels((l) => l.map((x) => (x.id === c.id ? { ...x, ...body } : x)));
    try {
      await api.livetv.updateChannel(c.id, body);
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div>
      <AdminHeader help="admin-tv-guide" title={tr('admin.overview.channels')} subtitle={tr('admin.channels.tolocalestringChannelsRenumberRename', { toLocaleString: total.toLocaleString() })} actions={<Link className="btn" to="/admin/guide?tab=matching"><Icon name="guide" size={16} /> {tr('admin.guideAdmin.guideMatching')}</Link>} />
      <div className="toolbar">
        <div className="search-mini"><Icon name="search" size={16} /><input className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('admin.guideAdmin.searchChannels')} /></div>
        <select className="select" value={sourceId} onChange={(e) => { setSourceId(e.target.value); setCategoryId(''); }}>
          <option value="">{tr('admin.channels.allSources')}</option>
          {(sources.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">{tr('admin.channels.allCategories')}</option>
          {(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {loading && !channels.length ? <Skeleton h={300} /> : !channels.length ? <EmptyState icon="tv" title={tr('admin.channels.noChannels')} /> : (
        <div className="table-wrap">
          <table className="table channels-table">
            <thead><tr><th style={{ width: 90 }}>#</th><th>{tr('admin.guideAdmin.channel')}</th><th>{tr('admin.channels.category')}</th><th>{tr('nav.guide')}</th><th>{tr('admin.channels.visible')}</th><th /></tr></thead>
            <tbody>
              {channels.map((c) => (
                <tr key={c.id} className={c.hidden ? 'dim' : ''}>
                  <td>
                    <input className="input input-sm" type="number" defaultValue={c.number ?? ''} onBlur={(e) => {
                      const v = e.target.value === '' ? null : Number(e.target.value);
                      if (v !== c.number) void quick(c, { number: v });
                    }} aria-label={tr('admin.channels.channelNumber')} />
                  </td>
                  <td>
                    <div className="user-cell">
                      <span className="ch-logo"><Img src={c.logoUrl} width={80} fallback={<span className="ch-logo-text">{c.name.slice(0, 3)}</span>} /></span>
                      <span>{c.name} {c.hasArchive && <span className="badge badge-muted">{tr('admin.channels.catchUpArchivedaysD', { archiveDays: c.archiveDays })}</span>}</span>
                    </div>
                  </td>
                  <td className="muted">{c.categoryName ?? '—'}</td>
                  <td>
                    {c.epgChannelId ? <code>{c.epgChannelId}</code> : <span className="text-warning">{c.guideStatus === 'review' ? tr('admin.channels.suggestionWaiting') : tr('admin.channels.unmapped')}</span>}
                    {c.epgOffsetHours ? <span className="muted"> {c.epgOffsetHours > 0 ? '+' : ''}{c.epgOffsetHours} h</span> : null}
                    {c.hasGuide === false && <Link to="/admin/guide?tab=matching" className="badge badge-danger ch-guide-missing" title={tr('admin.channels.noProgrammesFromNow')}>{tr('admin.guideAdmin.missingGuide')}</Link>}
                  </td>
                  <td><input type="checkbox" className="switch" checked={!c.hidden} onChange={(e) => quick(c, { hidden: !e.target.checked })} aria-label={tr('admin.channels.visible')} /></td>
                  <td className="td-actions"><button className="btn-icon" onClick={() => setEdit(c)} aria-label={tr('common.edit')}><Icon name="edit" size={16} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {channels.length < total && (
            <div className="center-pad"><button className="btn" onClick={() => load(channels.length)} disabled={loading}>{tr('admin.channels.loadMore')}{total - channels.length} {tr('admin.channels.remaining')}</button></div>
          )}
        </div>
      )}
      {edit && <ChannelEditor channel={edit} onClose={() => setEdit(null)} onSaved={(c) => { setChannels((l) => l.map((x) => (x.id === c.id ? c : x))); setEdit(null); }} />}
    </div>
  );
}
