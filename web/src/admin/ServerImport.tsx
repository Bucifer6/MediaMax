import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ImportConfig, ImportJob, ImportMatchCount, ImportOptions, ImportPathMapping, ImportPreview, ImportSource, ImportUserResult } from '@mediamax/shared';
import { importApi } from '../api/serverImport';
import { useAsync, useServerEvent } from '../hooks';
import { useToast } from '../state/toast';
import { Badge, ErrorState, Field, ProgressBar, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatDate, formatDateTime, relativeTime } from '../utils/format';
import { copyText } from '../pages/SecuritySettings';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';
import { importPhaseText } from '../utils/serverText';

const MASK = '••••';
const DEFAULT_OPTIONS: ImportOptions = {
  updateExisting: false, mergeExisting: true, includeDisabled: true, importWatched: true, importResume: true, importFavorites: true,
  importPlaylists: true, importCollections: true, importHistory: true, importMetadata: true, overwriteMetadata: false, linkExpiryDays: 30,
};
const ACTION: Record<string, { label: string; tone: 'success' | 'primary' | 'accent' | 'muted' | 'danger' | 'warning' }> = {
  create: { get label() { return tr('admin.serverImport.create'); }, tone: 'success' }, update: { get label() { return tr('admin.serverImport.update'); }, tone: 'primary' }, merge: { get label() { return tr('admin.serverImport.mergeData'); }, tone: 'accent' }, skip: { get label() { return tr('admin.serverImport.skip'); }, tone: 'muted' },
  created: { get label() { return tr('admin.serverImport.created'); }, tone: 'success' }, updated: { get label() { return tr('admin.serverImport.updated'); }, tone: 'primary' }, merged: { get label() { return tr('admin.serverImport.merged'); }, tone: 'accent' }, skipped: { get label() { return tr('admin.serverImport.skipped'); }, tone: 'muted' }, error: { get label() { return tr('admin.serverImport.failed'); }, tone: 'danger' },
};

/** What differs per source in the form and texts. */
const SOURCES: Record<ImportSource, {
  name: string; product: string; urlHint: string; placeholder: string; keyLabel: string; keyHelp: React.ReactNode; favorites: boolean; disabled: boolean; history: string;
}> = {
  emby: {
    name: 'Emby', product: 'Emby Server 4.x', get urlHint() { return tr('admin.serverImport.embyUrlHint'); }, placeholder: 'http://emby.local:8096',
    get keyLabel() { return tr('settings.security.apiKey'); }, keyHelp: <>{tr('admin.serverImport.inEmbyOpen')} <strong>{tr('admin.serverImport.settingsAdvancedApiKeys')}</strong> {tr('admin.serverImport.andCreateAKey')}</>,
    favorites: true, disabled: true, get history() { return tr('admin.serverImport.needsPlaybackReporting'); },
  },
  jellyfin: {
    name: 'Jellyfin', get product() { return tr('admin.serverImport.jellyfinProduct'); }, get urlHint() { return tr('admin.serverImport.jellyfinUrlHint'); }, placeholder: 'http://jellyfin.local:8096',
    get keyLabel() { return tr('settings.security.apiKey'); }, keyHelp: <>{tr('admin.serverImport.inJellyfinOpen')} <strong>{tr('admin.serverImport.dashboardApiKeys')}</strong> {tr('admin.serverImport.andAddAKey')}</>,
    favorites: true, disabled: true, get history() { return tr('admin.serverImport.needsPlaybackReporting'); },
  },
  plex: {
    name: 'Plex', product: 'Plex Media Server', get urlHint() { return tr('admin.serverImport.plexUrlHint'); }, placeholder: 'http://plex.local:32400',
    get keyLabel() { return tr('admin.serverImport.plexTokenXPlex'); },
    keyHelp: <>{tr('admin.serverImport.signInToPlex')} <strong>{tr('admin.serverImport.asTheServerOwner')}</strong>{tr('admin.serverImport.openAnyTitleChoose')} <strong>{tr('admin.serverImport.getInfoViewXml')}</strong> {tr('admin.serverImport.andCopyTheValue')} <code>{'X-Plex-Token='}</code> {tr('admin.serverImport.fromTheAddressBar')}</>,
    favorites: false, disabled: false, get history() { return tr('admin.serverImport.plexHistory'); },
  },
};
const SOURCE_ORDER: ImportSource[] = ['emby', 'jellyfin', 'plex'];
const isSource = (s: string | null): s is ImportSource => s === 'emby' || s === 'jellyfin' || s === 'plex';

const ratio = (c: ImportMatchCount, quick: boolean) => (!c.total ? '—' : quick ? String(c.total) : `${c.matched} / ${c.total}`);
const matchHint = (c: ImportMatchCount, quick: boolean) => (quick ? tr('admin.serverImport.quickPreviewTitlesNot') : tr('admin.serverImport.byProviderIdBy', { byProviderId: c.byProviderId, byPath: c.byPath, byTitle: c.byTitle, matched: c.total - c.matched }));

/** CSV with formula-injection guard (a cell starting with = + - @ is prefixed with '). */
function toCsv(rows: ImportUserResult[]): string {
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['username', 'display_name', 'status', 'set_password_link', 'link_expires', 'watched', 'resume', 'favourites', 'playlists', 'history', 'unmatched', 'note'];
  const lines = rows.map((r) => [r.username, r.displayName, r.status, r.setPasswordUrl, r.setPasswordExpiresAt, r.watched, r.resume, r.favorites, r.playlists, r.history, r.unmatched, r.message].map(cell).join(','));
  return [head.join(','), ...lines].join('\r\n');
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ConnectionCard({ source, value, onSaved }: { source: ImportSource; value: ImportConfig; onSaved: (c: ImportConfig) => void }) {
  const toast = useToast();
  const S = SOURCES[source];
  const [f, setF] = useState<ImportConfig>(value);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  useEffect(() => {
    setF(value);
    setTest(null);
  }, [value]);
  const setMap = (i: number, patch: Partial<ImportPathMapping>) => setF((x) => ({ ...x, pathMappings: x.pathMappings.map((m, j) => (j === i ? { ...m, ...patch } : m)) }));

  const save = async () => {
    setBusy('save');
    try {
      onSaved(await importApi.saveConfig(source, { ...f, pathMappings: f.pathMappings.filter((m) => m.from.trim() && m.to.trim()) }));
      toast.success(tr('admin.serverImport.nameConnectionSaved', { name: S.name }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const runTest = async () => {
    setBusy('test');
    try {
      setTest(await importApi.test(source, { url: f.url, apiKey: f.apiKey }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="settings-card">
      <h2>{tr('admin.serverImport.2ConnectToName', { name: S.name })}</h2>
      <p className="muted">{S.keyHelp} {tr('settings.listenbrainz.storedNeverShown')}</p>
      <div className="form-row">
        <Field label={tr('admin.serverImport.nameServerAddress', { name: S.name })} hint={S.urlHint}>
          <input className="input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder={S.placeholder} spellCheck={false} autoCapitalize="none" />
        </Field>
        <Field label={S.keyLabel}>
          <input className="input" type="password" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} onFocus={(e) => f.apiKey === MASK && e.target.select()} autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      <div className="field">
        <span className="field-label">{tr('admin.serverImport.pathMappings')}</span>
        <small className="field-hint">{tr('admin.serverImport.if')} {S.name} {tr('admin.serverImport.seesYourMediaUnder')} <code>{tr('admin.serverImport.dMovies')}</code> → <code>/mnt/d/Movies</code>.</small>
        {f.pathMappings.map((m, i) => (
          <div key={i} className="row-gap">
            <input className="input grow" value={m.from} onChange={(e) => setMap(i, { from: e.target.value })} placeholder={tr('admin.serverImport.pathOnName', { name: S.name })} aria-label={tr('admin.serverImport.pathOnName', { name: S.name })} spellCheck={false} />
            <Icon name="next" size={16} />
            <input className="input grow" value={m.to} onChange={(e) => setMap(i, { to: e.target.value })} placeholder={tr('admin.serverImport.pathOnVibe')} aria-label={tr('admin.serverImport.pathOnVibe')} spellCheck={false} />
            <button className="btn-icon" onClick={() => setF((x) => ({ ...x, pathMappings: x.pathMappings.filter((_, j) => j !== i) }))} aria-label={tr('admin.serverImport.removeMapping')}><Icon name="trash" size={16} /></button>
          </div>
        ))}
        <div><button className="btn btn-sm" onClick={() => setF((x) => ({ ...x, pathMappings: [...x.pathMappings, { from: '', to: '' }] }))}><Icon name="plus" size={14} /> {tr('admin.serverImport.addMapping')}</button></div>
      </div>
      {test && <p className={test.ok ? 'muted' : 'form-error'} role="status"><Icon name={test.ok ? 'check' : 'alert'} size={14} /> {test.message}</p>}
      <div className="row-gap">
        <button className="btn" onClick={() => void runTest()} disabled={!!busy || !f.url}>{busy === 'test' ? <Spinner size={16} /> : <Icon name="zap" size={16} />} {tr('admin.serverImport.testConnection')}</button>
        <button className="btn btn-primary" onClick={() => void save()} disabled={!!busy}>{busy === 'save' ? <Spinner size={16} /> : tr('settings.audio.save')}</button>
      </div>
    </div>
  );
}

function OptionsCard({ source, o, set }: { source: ImportSource; o: ImportOptions; set: (patch: Partial<ImportOptions>) => void }) {
  const S = SOURCES[source];
  return (
    <div className="settings-card">
      <h2>{tr('admin.serverImport.3ChooseWhatTo')}</h2>
      <div className="switch-group">
        <Switch checked={o.importWatched !== false} onChange={(v) => set({ importWatched: v })} label={tr('admin.serverImport.watchedMoviesAndEpisodes')} hint={tr('admin.serverImport.neverUnWatchesAnything')} />
        <Switch checked={o.importResume !== false} onChange={(v) => set({ importResume: v })} label={tr('admin.serverImport.resumePoints')} hint={tr('admin.serverImport.skippedWhenTheTitle')} />
        {S.favorites && <Switch checked={o.importFavorites !== false} onChange={(v) => set({ importFavorites: v })} label={tr('home.row.favorites')} />}
        <Switch checked={o.importHistory !== false} onChange={(v) => set({ importHistory: v })} label={tr('admin.serverImport.playHistory')} hint={`${S.history} ${tr('admin.serverImport.feedsStats')}`} />
        <Switch checked={o.importPlaylists !== false} onChange={(v) => set({ importPlaylists: v })} label={tr('nav.playlists')} hint={tr('admin.serverImport.recreatedForEachUser')} />
        <Switch checked={o.importCollections !== false} onChange={(v) => set({ importCollections: v })} label={tr('nav.collections')} />
        <Switch checked={!!o.importMetadata} onChange={(v) => set({ importMetadata: v })} label={tr('admin.serverImport.metadataAndArtwork')} hint={tr('admin.serverImport.descriptionsGenresCastRatings', { name: S.name })} />
        {o.importMetadata && <Switch checked={!!o.overwriteMetadata} onChange={(v) => set({ overwriteMetadata: v })} label={tr('admin.serverImport.replaceMetadataVibeAlready')} hint={tr('admin.serverImport.offOnlyFillsIn')} />}
        {S.disabled && <Switch checked={o.includeDisabled !== false} onChange={(v) => set({ includeDisabled: v })} label={tr('admin.serverImport.includeUsersThatAre', { name: S.name })} hint={tr('admin.serverImport.theyAreCreatedDisabled')} />}
        <Switch checked={o.mergeExisting !== false} onChange={(v) => set({ mergeExisting: v })} label={tr('admin.serverImport.mergeWatchDataInto')} hint={tr('admin.serverImport.accountsWithTheSame')} />
        <Switch checked={!!o.updateExisting} onChange={(v) => set({ updateExisting: v })} label={tr('admin.serverImport.alsoOverwritePermissionsOf')} hint={tr('admin.serverImport.adminFlagLibraryAccess')} />
      </div>
      <Field label={tr('admin.serverImport.setPasswordLinksExpire')}>
        <select className="select" value={o.linkExpiryDays ?? 30} onChange={(e) => set({ linkExpiryDays: Number(e.target.value) })}>
          {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{tr('admin.serverImport.valueDays', { value: d })}</option>)}
        </select>
      </Field>
    </div>
  );
}

function PreviewView({ p, selected, setSelected }: { p: ImportPreview; selected: Set<string>; setSelected: (s: Set<string>) => void }) {
  const S = SOURCES[p.source];
  const q = p.quick;
  const toggle = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSelected(n);
  };
  const t = p.totals;
  return (
    <>
      <p className="muted">
        {p.server.name} {p.server.version} {tr('admin.serverImport.readIn')} {p.seconds} s{q ? ` ${tr('admin.serverImport.quickPreviewCountsOnly')}` : ''}
      </p>
      {p.notes.length > 0 && <ul className="muted">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <div className="stat-grid">
        <div className="stat"><span className="stat-value">{t.users}</span><span className="stat-label">{tr('admin.serverImport.nameUsers', { name: S.name })}</span></div>
        <div className="stat"><span className="stat-value">{t.create}</span><span className="stat-label">{tr('admin.serverImport.newAccounts')}</span></div>
        <div className="stat"><span className="stat-value">{t.update + t.merge}</span><span className="stat-label">{tr('admin.serverImport.existingAccounts')}</span></div>
        <div className="stat" title={matchHint(t.watched, q)}><span className="stat-value">{ratio(t.watched, q)}</span><span className="stat-label">{tr('admin.serverImport.watchedItems')}{q ? '' : ` ${tr('admin.serverImport.matched')}`}</span></div>
        <div className="stat" title={matchHint(t.resume, q)}><span className="stat-value">{ratio(t.resume, q)}</span><span className="stat-label">{tr('admin.serverImport.resumePoints')}{q ? '' : ` ${tr('admin.serverImport.matched')}`}</span></div>
        {S.favorites && <div className="stat" title={matchHint(t.favorites, q)}><span className="stat-value">{ratio(t.favorites, q)}</span><span className="stat-label">{tr('home.row.favorites')}{q ? '' : ` ${tr('admin.serverImport.matched')}`}</span></div>}
        <div className="stat" title={matchHint(t.history, q)}><span className="stat-value">{ratio(t.history, q)}</span><span className="stat-label">{tr('admin.serverImport.historyPlays')}{q ? '' : ` ${tr('admin.serverImport.matched')}`}</span></div>
        <div className="stat" title={matchHint(p.collectionItems, q)}><span className="stat-value">{p.collections}</span><span className="stat-label">{tr('nav.collections')}{q ? '' : ` ${tr('admin.serverImport.items', { value: ratio(p.collectionItems, q) })}`}</span></div>
      </div>

      <h3 className="form-section-title">{tr('nav.libraries')}</h3>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>{tr('admin.serverImport.nameLibrary', { name: S.name })}</th><th>{tr('admin.serverImport.folders')}</th><th>{tr('admin.serverImport.vibeLibrary')}</th></tr></thead>
          <tbody>
            {p.libraries.map((l) => (
              <tr key={l.sourceId}>
                <td><strong>{l.name}</strong></td>
                <td className="muted">{l.locations.join(', ') || '—'}</td>
                <td>{l.libraryName ? <>{l.libraryName} <Badge tone="muted">{l.method === 'path' ? tr('admin.serverImport.byPath') : l.method === 'name' ? tr('admin.serverImport.byName') : tr('admin.serverImport.byMethod', { method: l.method })}</Badge></> : <Badge tone="warning">{tr('admin.serverImport.noMatch')}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.libraries.some((l) => !l.libraryId) && <p className="muted">{tr('admin.serverImport.usersOnlyGetMatchingLibraries', { name: S.name })}</p>}

      <h3 className="form-section-title">{tr('admin.serverSettings.users')}</h3>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="td-check"><input type="checkbox" aria-label={tr('admin.serverImport.selectAllUsers')} checked={p.users.every((u) => selected.has(u.sourceId))} onChange={(e) => setSelected(e.target.checked ? new Set(p.users.map((u) => u.sourceId)) : new Set())} /></th>
              <th>{tr('admin.users.user')}</th><th>{tr('admin.serverImport.action')}</th><th>{tr('admin.users.access')}</th><th>{tr('item.watched')}</th><th>{tr('common.resume')}</th>{S.favorites && <th>{tr('home.row.favorites')}</th>}<th>{tr('admin.serverImport.history')}</th><th>{tr('nav.playlists')}</th>
            </tr>
          </thead>
          <tbody>
            {p.users.map((u) => (
              <tr key={u.sourceId} className={u.action === 'skip' || !selected.has(u.sourceId) ? 'dim' : ''}>
                <td className="td-check"><input type="checkbox" aria-label={tr('admin.serverImport.importUsername', { username: u.username })} checked={selected.has(u.sourceId)} onChange={() => toggle(u.sourceId)} /></td>
                <td>
                  <strong>{u.displayName}</strong>
                  <div className="muted">@{u.username}{u.renamedFrom && <> ({S.name}: {u.renamedFrom})</>}</div>
                  {p.source !== 'plex' && <div className="muted">{u.lastActivity ? tr('admin.serverImport.active', { value: relativeTime(u.lastActivity) }) : tr('admin.serverImport.neverActive')}</div>}
                  {u.notes.map((n) => <div key={n} className="muted small">{n}</div>)}
                </td>
                <td><Badge tone={ACTION[u.action].tone}>{ACTION[u.action].label}</Badge></td>
                <td>
                  <div className="badge-row">
                    {u.isAdmin && <Badge tone="primary">{tr('nav.admin')}</Badge>}
                    {u.disabled && <Badge tone="danger">{tr('admin.users.disabled')}</Badge>}
                    {u.hidden && <Badge tone="muted">{tr('admin.serverImport.hidden')}</Badge>}
                    {!u.allowRemote && <Badge tone="warning">{tr('admin.users.homeOnly')}</Badge>}
                    {u.allowLiveTv && <Badge tone="muted">{tr('nav.liveTv')}</Badge>}
                    {u.allowDownloads && <Badge tone="muted">{tr('settings.downloads')}</Badge>}
                    <Badge tone="muted">{u.maxStreams == null ? tr('admin.serverImport.unlimitedStreams') : tr('admin.serverImport.streams', { count: u.maxStreams })}</Badge>
                    {u.maxContentRating && <Badge tone="muted">≤ {u.maxContentRating}</Badge>}
                    <Badge tone="muted">{u.libraries === null ? tr('admin.serverImport.allLibraries') : u.libraries.length ? u.libraries.join(', ') : tr('admin.serverImport.noLibraries')}</Badge>
                    {u.unmappedFolders.length > 0 && <Badge tone="warning">{tr('admin.serverImport.unmatched')} {u.unmappedFolders.join(', ')}</Badge>}
                  </div>
                </td>
                <td title={matchHint(u.watched, q)}>{ratio(u.watched, q)}</td>
                <td title={matchHint(u.resume, q)}>{ratio(u.resume, q)}</td>
                {S.favorites && <td title={matchHint(u.favorites, q)}>{ratio(u.favorites, q)}</td>}
                <td title={matchHint(u.history, q)}>{ratio(u.history, q)}</td>
                <td title={matchHint(u.playlistItems, q)}>{u.playlists ? (q ? String(u.playlists) : tr('admin.serverImport.items2', { playlists: u.playlists, value: ratio(u.playlistItems, q) })) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.unmatchedSamples.length > 0 && (
        <details className="settings-card">
          <summary><strong>{tr('admin.serverImport.someTitlesWerentFound')}</strong> <span className="muted">{tr('admin.serverImport.examples')}</span></summary>
          <p className="muted">{tr('admin.serverImport.unmatchedTitlesHint', { name: S.name })}</p>
          <ul>{p.unmatchedSamples.map((s) => <li key={s}>{s}</li>)}</ul>
        </details>
      )}
    </>
  );
}

function ResultsView({ job }: { job: ImportJob }) {
  const toast = useToast();
  const S = SOURCES[job.source];
  const withLinks = job.results.filter((r) => r.setPasswordUrl);
  const copy = async (text: string, copied: string) => {
    if (await copyText(text)) toast.success(copied);
    else toast.show(tr('admin.serverImport.couldNotCopy'), 'error');
  };
  const n = (s: ImportUserResult['status']) => job.results.filter((r) => r.status === s).length;
  return (
    <div className="settings-card">
      <div className="admin-head">
        <div>
          <h2>{tr('admin.serverImport.resultsImportFromName', { name: S.name })}</h2>
          <p className="muted">
            {job.finishedAt ? tr('admin.serverImport.finished', { value: formatDateTime(job.finishedAt) }) : tr('admin.serverImport.started', { value: formatDateTime(job.startedAt) })} · {tr('admin.serverImport.createdN', { value: n('created') })} {tr('admin.serverImport.updatedN', { value: n('updated') + n('merged') })} {tr('admin.serverImport.skippedN', { value: n('skipped') })}{n('error') ? tr('admin.serverImport.failed2', { value: n('error') }) : ''}
            {job.options.importCollections ? ` ${tr('admin.serverImport.collectionsNewUpdated', { created: job.collections.created, updated: job.collections.updated })}` : ''}
            {job.metadata ? ` ${tr('admin.serverImport.metadataTitlesUpdatedImages', { updated: job.metadata.updated, images: job.metadata.images, matched: job.metadata.matched, read: job.metadata.read })}` : ''}
          </p>
        </div>
        <div className="row-gap">
          {withLinks.length > 0 && <button className="btn" onClick={() => void copy(withLinks.map((r) => `${r.username}: ${r.setPasswordUrl}`).join('\n'), tr('admin.serverImport.linksCopied'))}><Icon name="copy" size={16} /> {tr('admin.serverImport.copyAllLinks')}</button>}
          <button className="btn btn-primary" onClick={() => download(`${job.source}-import-${job.startedAt.slice(0, 10)}.csv`, toCsv(job.results))}><Icon name="download" size={16} /> {tr('admin.serverImport.downloadCsv')}</button>
        </div>
      </div>
      {job.notes.length > 0 && <ul className="muted">{job.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
      {withLinks.length > 0 && (
        <p className="muted">
          {tr('admin.serverImport.sendEachPersonTheirLink', { name: S.name, date: formatDate(withLinks[0].setPasswordExpiresAt) })} {tr('admin.serverImport.treatLikePasswords')}
        </p>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>{tr('admin.users.user')}</th><th>{tr('admin.guideAdmin.status')}</th><th>{tr('admin.serverImport.setPasswordLink')}</th><th>{tr('item.watched')}</th><th>{tr('common.resume')}</th><th>{tr('home.row.favorites')}</th><th>{tr('admin.serverImport.history')}</th><th>{tr('nav.playlists')}</th><th>{tr('admin.serverImport.notFound')}</th></tr></thead>
          <tbody>
            {job.results.map((r) => (
              <tr key={r.sourceId}>
                <td><strong>{r.displayName}</strong><div className="muted">@{r.username}</div>{r.message && <div className="muted">{r.message}</div>}</td>
                <td><Badge tone={ACTION[r.status].tone}>{ACTION[r.status].label}</Badge></td>
                <td>{r.setPasswordUrl ? <button className="btn btn-sm" onClick={() => void copy(r.setPasswordUrl!, tr('admin.serverImport.linkCopied'))}><Icon name="copy" size={14} /> {tr('admin.serverImport.copyLink')}</button> : <span className="muted">—</span>}</td>
                <td>{r.watched}</td><td>{r.resume}</td><td>{r.favorites}</td><td>{r.history}</td><td>{r.playlists}</td><td>{r.unmatched}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Admin → Import from another server: pick Emby, Jellyfin or Plex, connect, preview (quick counts or a full dry run),
 * run as a background job, hand out set-password links.
 */
export function ServerImportAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const lastJob = useAsync(() => importApi.job(), []);
  const job = lastJob.data ?? null;
  const running = job?.status === 'running';
  const source: ImportSource = isSource(params.get('source')) ? (params.get('source') as ImportSource) : running ? job!.source : 'emby';
  const S = SOURCES[source];
  const config = useAsync(() => importApi.config(source), [source]);
  const [opts, setOpts] = useState<ImportOptions>(DEFAULT_OPTIONS);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewing, setPreviewing] = useState<'quick' | 'full' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const setJob = lastJob.setData;

  useServerEvent((ev) => {
    if (ev.type === 'import.updated') lastJob.setData(ev.job);
  });
  // Poll as a fallback while a job runs (e.g. the realtime socket is down).
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => void importApi.job().then((j) => setJob(j)).catch(() => undefined), 3000);
    return () => window.clearInterval(t);
  }, [running, setJob]);

  const pickSource = (s: ImportSource) => {
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set('source', s);
      return n;
    }, { replace: true });
    setPreview(null);
  };

  const setOpt = (patch: Partial<ImportOptions>) => {
    setOpts((o) => ({ ...o, ...patch }));
    if ('updateExisting' in patch || 'mergeExisting' in patch || 'includeDisabled' in patch) setPreview(null);
  };

  const runPreview = async (quick: boolean) => {
    setPreviewing(quick ? 'quick' : 'full');
    try {
      const p = await importApi.preview(source, opts, quick);
      setPreview(p);
      setSelected(new Set(p.users.filter((u) => u.action !== 'skip').map((u) => u.sourceId)));
    } catch (e) {
      toast.error(e);
    } finally {
      setPreviewing(null);
    }
  };

  const start = async () => {
    if (!preview) return;
    const users = preview.users.filter((u) => selected.has(u.sourceId) && u.action !== 'skip');
    const creates = users.filter((u) => u.action === 'create').length;
    const metadataOnly = !users.length && !!opts.importMetadata;
    if (!(await confirm(metadataOnly ? {
      title: tr('admin.serverImport.importMetadataAndArtwork', { name: S.name }),
      message: opts.overwriteMetadata
        ? tr('admin.serverImport.metadataAndArtworkOf2')
        : tr('admin.serverImport.missingMetadataAndArtwork'),
      get confirmLabel() { return tr('admin.serverImport.startImport'); },
    } : {
      title: tr('admin.serverImport.importLengthUserLength2', { count: users.length, name: S.name }),
      message: tr('admin.serverImport.newAccountsWillBe', { count: creates, value: opts.importMetadata ? ` ${tr('admin.serverImport.metadataAndArtworkOf')}` : '' }),
      get confirmLabel() { return tr('admin.serverImport.startImport'); },
    }))) return;
    try {
      lastJob.setData(await importApi.run(source, { ...opts, userIds: users.map((u) => u.sourceId) }));
    } catch (e) {
      toast.error(e);
    }
  };

  const configured = !!config.data?.url && !!config.data?.apiKey;
  const shown = preview?.source === source ? preview : null;
  const selectedCount = shown ? shown.users.filter((u) => selected.has(u.sourceId) && u.action !== 'skip').length : 0;
  return (
    <div>
      <AdminHeader help="admin-import" title={tr('admin.serverImport.importFromAnotherServer')} subtitle={tr('admin.serverImport.moveUsersTheirPermissions')} />
      <div className="form-grid">
        <div className="settings-card">
          <h2>{tr('admin.serverImport.1WhereAreYou')}</h2>
          <div className="segmented" role="radiogroup" aria-label={tr('admin.serverImport.sourceServer')}>
            {SOURCE_ORDER.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={s === source} className={s === source ? 'active' : ''} onClick={() => pickSource(s)} disabled={running && job?.source !== s}>{SOURCES[s].name}</button>
            ))}
          </div>
          <p className="muted">{tr('admin.serverImport.productReadOnly', { product: S.product, name: S.name })}</p>
        </div>
        {config.loading && !config.data ? <Skeleton h={220} /> : config.error ? <ErrorState message={config.error} onRetry={config.reload} /> : config.data && <ConnectionCard source={source} value={config.data} onSaved={(c) => { config.setData(c); setPreview(null); }} />}
        <OptionsCard source={source} o={opts} set={setOpt} />
        <div className="settings-card">
          <h2>{tr('admin.serverImport.4Preview')}</h2>
          <p className="muted">{tr('admin.serverImport.aDryRunReads')} {S.name} {tr('admin.serverImport.andShowsWhatWould')} <strong>{tr('admin.serverImport.quick')}</strong> {tr('admin.serverImport.onlyCountsSecondsEven')} <strong>{tr('settings.full')}</strong> {tr('admin.serverImport.readsAndMatchesEvery')}</p>
          <div className="row-gap">
            <button className="btn" onClick={() => void runPreview(true)} disabled={!configured || !!previewing || running}>{previewing === 'quick' ? <><Spinner size={16} /> {tr('admin.serverImport.counting')}</> : <><Icon name="zap" size={16} /> {tr('admin.serverImport.quickPreview')}</>}</button>
            <button className="btn btn-primary" onClick={() => void runPreview(false)} disabled={!configured || !!previewing || running}>{previewing === 'full' ? <><Spinner size={16} /> {tr('admin.serverImport.readingName', { name: S.name })}</> : <><Icon name="eye" size={16} /> {shown && !shown.quick ? tr('admin.serverImport.fullPreviewAgain') : tr('admin.serverImport.fullPreview')}</>}</button>
            {!configured && <span className="muted">{tr('admin.serverImport.saveAddressAndKeyFirst', { name: S.name, key: S.keyLabel })}</span>}
          </div>
          {shown && <PreviewView p={shown} selected={selected} setSelected={setSelected} />}
          {shown && (
            <div className="row-gap">
              <button className="btn btn-primary btn-lg" onClick={() => void start()} disabled={running || (!selectedCount && !opts.importMetadata)}><Icon name="upload" size={18} /> {selectedCount ? tr('admin.serverImport.importUsers', { count: selectedCount }) : tr('admin.serverImport.importMetadataOnly')}</button>
            </div>
          )}
        </div>
        {job && running && (
          <div className="settings-card" role="status" aria-live="polite">
            <h2>{tr('admin.serverImport.importingFromName', { name: SOURCES[job.source].name })}</h2>
            <p className="muted">{importPhaseText(job.phase)}</p>
            <ProgressBar value={job.progress} />
            <p className="muted">{tr('admin.serverImport.youCanLeaveThis')}</p>
          </div>
        )}
        {job && job.status === 'error' && <p className="form-error">{tr('admin.serverImport.lastImportFromStopped', { name: SOURCES[job.source].name, error: job.error })}</p>}
        {job && !running && job.results.length > 0 && <ResultsView job={job} />}
      </div>
    </div>
  );
}
