import { useState } from 'react';
import type { DateAddedSource, Library, SkippedNames } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync, useServerEvent } from '../hooks';
import { Badge, Dropdown, EmptyState, ErrorState, Modal, ProgressBar, Skeleton, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { DATE_ADDED_OPTIONS, LibraryForm } from '../components/LibraryForm';
import { isIptvLibrary, libraryIcon } from '../utils/items';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

/** Translated label for a library type (shown in the library list). */
function libraryTypeLabel(type: Library['type']): string {
  switch (type) {
    case 'movies': case 'iptv-movies': return tr('admin.branding.movies');
    case 'shows': case 'iptv-shows': return tr('web.search.tvShows');
    case 'music': return tr('settings.music');
    case 'audiobooks': return tr('web.search.audiobooks');
    case 'photos': return tr('admin.branding.photos');
    case 'videos': return tr('web.libraryForm.homeVideos');
    case 'musicvideos': return tr('musicVideos.libraryType');
    case 'podcasts': return tr('nav.podcasts');
    default: return type;
  }
}

export function LibrariesAdmin() {
  const { refreshLibraries } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const libs = useAsync(() => api.libraries.list(), []);
  const settings = useAsync(() => api.admin.settings(), []);
  const defaultDateAdded: DateAddedSource = settings.data?.defaultDateAdded ?? 'created';
  const [edit, setEdit] = useState<Library | 'new' | null>(null);
  const [scan, setScan] = useState<Record<string, { progress?: number; message?: string }>>({});

  useServerEvent((ev) => {
    if (ev.type === 'library.scan') {
      setScan((s) => {
        const n = { ...s };
        if (ev.status === 'finished') delete n[ev.libraryId];
        else n[ev.libraryId] = { progress: ev.progress, message: ev.message };
        return n;
      });
      if (ev.status === 'finished') libs.reload();
    } else if (ev.type === 'library.updated') libs.reload();
  });

  const list = [...(libs.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const doScan = async (l: Library, refreshMetadata = false) => {
    // Shown before the request: a quick scan's "finished" event can arrive before the reply.
    setScan((s) => ({ ...s, [l.id]: { progress: 0, get message() { return tr('admin.libraries.starting'); } } }));
    try {
      await api.libraries.scan(l.id, refreshMetadata);
      toast.success(tr('admin.libraries.startedFor', { value: refreshMetadata ? tr('admin.libraries.metadataRefresh') : tr('admin.libraries.scan'), name: l.name }));
    } catch (e) {
      setScan(({ [l.id]: _, ...rest }) => rest);
      toast.error(e);
    }
  };
  const scanAll = async () => {
    try {
      await api.libraries.scanAll();
      toast.success(tr('admin.libraries.scanningAllLibraries'));
    } catch (e) {
      toast.error(e);
    }
  };
  const recalcDateAdded = async (l: Library) => {
    try {
      const r = await api.libraries.recalculateDateAdded(l.id);
      toast.success(l.dateAdded === 'scan' ? tr('admin.libraries.usesTheScanTime', { name: l.name }) : tr('admin.libraries.dateAddedUpdated', { count: r.changed }));
    } catch (e) {
      toast.error(e);
    }
  };
  const saveDefaultDateAdded = async (v: DateAddedSource) => {
    try {
      settings.setData(await api.admin.saveSettingsPatch({ defaultDateAdded: v }));
      toast.success(tr('admin.libraries.defaultForNewLibraries'));
    } catch (e) {
      toast.error(e);
    }
  };
  const remove = async (l: Library) => {
    if (!(await confirm({ title: tr('admin.libraries.deleteLibraryName', { name: l.name }), get message() { return tr('admin.libraries.itemsAreRemovedFrom'); }, get confirmLabel() { return tr('admin.libraries.deleteLibrary'); }, danger: true }))) return;
    try {
      await api.libraries.remove(l.id);
      libs.setData((d) => (d ?? []).filter((x) => x.id !== l.id));
      void refreshLibraries();
    } catch (e) {
      toast.error(e);
    }
  };
  const move = async (l: Library, dir: -1 | 1) => {
    const i = list.findIndex((x) => x.id === l.id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const reordered = [...list];
    [reordered[i], reordered[j]] = [reordered[j]!, reordered[i]!];
    const withOrder = reordered.map((x, idx) => ({ ...x, sortOrder: idx }));
    libs.setData(withOrder);
    try {
      await Promise.all(withOrder.filter((x, idx) => list[idx]?.id !== x.id).map((x) => api.libraries.update(x.id, { sortOrder: x.sortOrder })));
      void refreshLibraries();
    } catch (e) {
      toast.error(e);
      libs.reload();
    }
  };

  return (
    <div>
      <AdminHeader help="admin-libraries"
        title={tr('nav.libraries')}
        subtitle={tr('admin.libraries.foldersVibeWatchesFor')}
        actions={
          <>
            <button className="btn" onClick={scanAll}><Icon name="refresh" size={16} /> {tr('admin.libraries.scanAll')}</button>
            <button className="btn btn-primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} /> {tr('home.addLibrary')}</button>
          </>
        }
      />
      {settings.data && (
        <div className="lib-default-date muted">
          <label>
            {tr('admin.libraries.dateAddedForNew')}{' '}
            <select className="select" value={defaultDateAdded} onChange={(e) => void saveDefaultDateAdded(e.target.value as DateAddedSource)}>
              {DATE_ADDED_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        </div>
      )}
      {libs.loading && !libs.data ? <Skeleton h={200} /> : libs.error ? <ErrorState message={libs.error} onRetry={libs.reload} /> : !list.length ? (
        <EmptyState icon="database" title={tr('admin.libraries.noLibrariesYet')} message={tr('admin.libraries.addAFolderOf')} action={<button className="btn btn-primary" onClick={() => setEdit('new')}>{tr('home.addLibrary')}</button>} />
      ) : (
        <div className="lib-admin-list">
          {list.map((l, i) => {
            const sc = scan[l.id];
            const scanning = !!sc || l.scanning;
            const pct = sc?.progress != null ? sc.progress : null;
            return (
              <div key={l.id} className="lib-admin-card">
                <div className="lib-order">
                  <button className="btn-icon" disabled={i === 0} onClick={() => move(l, -1)} aria-label={tr('admin.branding.moveUp')}><Icon name="chevronUp" size={16} /></button>
                  <button className="btn-icon" disabled={i === list.length - 1} onClick={() => move(l, 1)} aria-label={tr('admin.branding.moveDown')}><Icon name="chevronDown" size={16} /></button>
                </div>
                <span className="lib-icon"><Icon name={libraryIcon(l.type)} size={26} /></span>
                <div className="lib-info">
                  <div className="lib-name">{l.name} {isIptvLibrary(l.type) && <Badge tone="accent">IPTV</Badge>} {!l.fetchMetadata && <Badge tone="muted">{tr('admin.libraries.localMetadata')}</Badge>}</div>
                  <div className="muted lib-sub">
                    {tr('admin.libraries.items', { count: l.itemCount, value: l.itemCount.toLocaleString() })} · {libraryTypeLabel(l.type)} {tr('admin.libraries.lastScan')} {relativeTime(l.lastScanAt)}
                  </div>
                  {l.paths.length > 0 && <div className="lib-paths">{l.paths.map((p) => <code key={p}>{p}</code>)}</div>}
                  {l.skippedNames && l.skippedNames.count > 0 && <SkippedNamesNote skipped={l.skippedNames} />}
                  {scanning && (
                    <div className="lib-scan">
                      <ProgressBar value={pct ?? 0} className={pct == null ? 'indeterminate' : ''} />
                      <small className="muted">{sc?.message ?? tr('admin.libraries.scanning')} {pct != null ? `${Math.round(pct)}%` : ''}</small>
                    </div>
                  )}
                </div>
                <div className="lib-actions">
                  <button className="btn btn-sm" onClick={() => doScan(l)} disabled={scanning}>
                    <Icon name="refresh" size={14} className={scanning ? 'spin' : ''} /> {tr('admin.libraries.scan')}
                  </button>
                  <Dropdown
                    trigger={({ onClick }) => <button className="btn-icon" onClick={onClick} aria-label={tr('nav.more')}><Icon name="more" /></button>}
                    items={[
                      { get label() { return tr('common.edit'); }, icon: 'edit', onClick: () => setEdit(l) },
                      { get label() { return tr('admin.metadataSettings.refreshAllMetadata'); }, icon: 'sparkles', onClick: () => doScan(l, true) },
                      ...(isIptvLibrary(l.type) || l.type === 'podcasts' ? [] : [{ get label() { return tr('admin.libraries.recalculateDateAdded'); }, icon: 'calendar' as const, onClick: () => void recalcDateAdded(l) }]),
                      { divider: true, label: '' },
                      { get label() { return tr('item.delete'); }, icon: 'trash', danger: true, onClick: () => remove(l) },
                    ]}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? tr('home.addLibrary') : tr('admin.guideAdmin.edit', { value: edit ? edit.name : '' })} size="lg">
        {edit && (
          <LibraryForm
            initial={edit === 'new' ? undefined : edit}
            defaultDateAdded={defaultDateAdded}
            onCancel={() => setEdit(null)}
            onSaved={(l) => {
              libs.setData((d) => {
                const arr = d ?? [];
                return arr.some((x) => x.id === l.id) ? arr.map((x) => (x.id === l.id ? l : x)) : [...arr, l];
              });
              setEdit(null);
              void refreshLibraries();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

/** Files the last scan left out because their names use a legacy character set (not UTF-8). */
function SkippedNamesNote({ skipped }: { skipped: SkippedNames }) {
  const SHOW = 50;
  const n = skipped.count;
  return (
    <details className="lib-skipped">
      <summary>
        <Icon name="alert" size={14} /> {tr('admin.libraries.skippedSummary', { count: n })}
      </summary>
      <p className="muted">
        {tr('admin.libraries.usuallyCopiedFromAn')} <code>convmv</code>{tr('admin.libraries.andScanningAgainImports')} <code>{tr('admin.libraries.xnn')}</code>.
      </p>
      <ul>
        {skipped.paths.slice(0, SHOW).map((p) => (
          <li key={p.path}>
            <code>{p.path}</code>
            {p.files ? <span className="muted"> ({tr('admin.libraries.folderFiles', { count: p.files })})</span> : null}
          </li>
        ))}
      </ul>
      {n > Math.min(SHOW, skipped.paths.length) && <p className="muted">{tr('admin.libraries.andMoreSeeServerLog', { count: n - Math.min(SHOW, skipped.paths.length) })}</p>}
    </details>
  );
}
