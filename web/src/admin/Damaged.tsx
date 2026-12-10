/**
 * Damaged tracks (server services/damaged.ts; the app's app/admin/damaged.tsx): tracks listeners reported from Now
 * Playing, plus, on "Find unreadable files", tracks whose files the scanner could not read. Select rows, then take them
 * off the list or delete them: a delete removes the files from the server's disk (asked first) and the tracks.
 */
import { useEffect, useState } from 'react';
import type { DamagedDeleteResult, DamagedReason, DamagedReport } from '@mediamax/shared';
import { http } from '../api/client';
import { useToast } from '../state/toast';
import { Badge, EmptyState, ErrorState, Skeleton, Spinner, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatBytes, formatDate } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

const api = {
  list: () => http.get<DamagedReport[]>('/damaged'),
  scan: () => http.post<{ added: number }>('/damaged/scan'),
  dismiss: (itemIds: string[]) => http.post<{ ok: true }>('/damaged/dismiss', { itemIds }),
  remove: (itemIds: string[]) => http.post<DamagedDeleteResult>('/damaged/delete', { itemIds }),
};

export function damagedReasonLabel(r: DamagedReason): string {
  switch (r) {
    case 'reported': return tr('app.damaged.reason.reported');
    case 'stutters': return tr('app.damaged.reason.stutters');
    case 'skips': return tr('app.damaged.reason.skips');
    case 'wont-play': return tr('app.damaged.reason.wontPlay');
    case 'noise': return tr('app.damaged.reason.noise');
    case 'cut-off': return tr('app.damaged.reason.cutOff');
    case 'unreadable': return tr('app.damaged.reason.unreadable');
    default: return tr('app.damaged.reason.other');
  }
}

export function DamagedAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const [list, setList] = useState<DamagedReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'load' | 'scan' | 'dismiss' | 'delete' | null>(null);

  const load = async () => {
    try {
      setList(await api.list());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const run = async (kind: 'scan' | 'dismiss' | 'delete', fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
      await load();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const rows = list ?? [];
  const chosen = rows.filter((r) => sel.has(r.item.id));
  const allOn = rows.length > 0 && chosen.length === rows.length;
  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  const scan = () => run('scan', async () => {
    const r = await api.scan();
    toast.success(tr('app.damaged.found', { count: r.added }));
  });
  const dismiss = () => run('dismiss', async () => {
    await api.dismiss(chosen.map((r) => r.item.id));
    setSel(new Set());
  });
  const remove = async () => {
    const files = chosen.reduce((n, r) => n + r.files.length, 0);
    if (!(await confirm({ title: tr('app.damaged.deleteTitle', { count: chosen.length }), message: tr('app.damaged.deleteMessage', { count: files }), confirmLabel: tr('app.damaged.delete'), danger: true }))) return;
    await run('delete', async () => {
      const r = await api.remove(chosen.map((x) => x.item.id));
      setSel(new Set(r.failed.map((f) => f.itemId)));
      if (r.failed.length) toast.error(`${tr('app.damaged.someNotDeleted', { count: r.failed.length })}: ${r.failed.map((f) => `${f.title}: ${f.error}`).join('; ')}`);
      else toast.success(tr('app.damaged.deleted', { count: r.deleted.length }));
    });
  };

  const header = (
    <AdminHeader
      title={tr('app.damaged.title')}
      subtitle={tr('app.damaged.subtitle')}
      actions={<>
        <button className="btn" onClick={() => void scan()} disabled={!!busy}>{busy === 'scan' ? <Spinner size={16} /> : <Icon name="search" size={16} />} {tr('app.damaged.findUnreadable')}</button>
        <button className="btn btn-ghost" onClick={() => void load()} disabled={!!busy} aria-label={tr('admin.guideAdmin.refresh')}><Icon name="refresh" size={16} /></button>
      </>}
    />
  );
  if (error && !list) return <div>{header}<ErrorState message={error} onRetry={() => void load()} /></div>;
  if (!list) return <div>{header}<Skeleton h={320} /></div>;

  return (
    <div>
      {header}
      {!rows.length ? (
        <EmptyState icon="checkCircle" title={tr('app.damaged.title')} message={tr('app.damaged.empty')} />
      ) : (
        <>
          <div className="row gap-sm" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <button className="btn btn-sm btn-ghost" onClick={() => setSel(allOn ? new Set() : new Set(rows.map((r) => r.item.id)))} disabled={!!busy}>
              {allOn ? tr('app.damaged.selectNone') : tr('app.damaged.selectAll')}
            </button>
            {chosen.length > 0 && <>
              <button className="btn btn-sm btn-danger" onClick={() => void remove()} disabled={!!busy}>
                {busy === 'delete' ? <Spinner size={14} /> : <Icon name="trash" size={14} />} {tr('app.damaged.deleteSelected', { count: chosen.length })}
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => void dismiss()} disabled={!!busy}>
                {busy === 'dismiss' ? <Spinner size={14} /> : <Icon name="x" size={14} />} {tr('app.damaged.dismiss')}
              </button>
            </>}
          </div>
          <table className="sec-table damaged-table" style={{ width: '100%' }}>
            <tbody>
              {rows.map((r) => {
                const by = r.item.grandparentTitle ?? r.item.parentTitle ?? '';
                const on = sel.has(r.item.id);
                return (
                  <tr key={r.item.id} onClick={() => toggle(r.item.id)} style={{ cursor: 'pointer' }} aria-selected={on}>
                    <td style={{ width: 32, verticalAlign: 'top' }}>
                      <input type="checkbox" checked={on} onChange={() => toggle(r.item.id)} onClick={(e) => e.stopPropagation()} aria-label={`${r.item.title}${by ? `, ${by}` : ''}`} />
                    </td>
                    <td style={{ verticalAlign: 'top' }}>
                      <strong>{r.item.title}</strong>{by && <span className="muted"> · {by}</span>}
                      {r.note && <div className="small">{r.note}</div>}
                      {r.files.map((f) => (
                        <div key={f.path} className="mono small muted" style={{ wordBreak: 'break-all' }}>{f.path}{f.size != null ? ` · ${formatBytes(f.size)}` : ''}</div>
                      ))}
                    </td>
                    <td style={{ verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                      <Badge tone={r.reason === 'unreadable' ? 'danger' : 'warning'}>{damagedReasonLabel(r.reason)}</Badge>
                    </td>
                    <td className="muted small" style={{ verticalAlign: 'top' }}>
                      {r.reportedBy ? tr('app.damaged.reportedBy', { name: r.reportedBy, date: formatDate(r.reportedAt) }) : tr('app.damaged.foundByServer', { date: formatDate(r.reportedAt) })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small" style={{ marginTop: 12 }}><Icon name="alert" size={14} /> {tr('app.damaged.deleteNote')}</p>
        </>
      )}
    </div>
  );
}
