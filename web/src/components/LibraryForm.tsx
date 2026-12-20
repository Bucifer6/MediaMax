import { useState, type FormEvent } from 'react';
import type { CreateLibraryRequest, DateAddedSource, Library } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { FolderBrowser } from './FolderBrowser';
import { Icon } from './Icon';
import { Field, Spinner, Switch } from './ui';
import { libraryIcon } from '../utils/items';
import { t as tr } from '../i18n';

const TYPES: { value: CreateLibraryRequest['type']; label: string; hint?: string }[] = [
  { value: 'movies', get label() { return tr('admin.branding.movies'); } },
  { value: 'shows', get label() { return tr('web.search.tvShows'); } },
  { value: 'music', get label() { return tr('settings.music'); } },
  { value: 'audiobooks', get label() { return tr('web.search.audiobooks'); }, get hint() { return tr('web.libraryForm.authorBookFoldersOr'); } },
  { value: 'photos', get label() { return tr('admin.branding.photos'); } },
  { value: 'videos', get label() { return tr('web.libraryForm.homeVideos'); } },
  { value: 'musicvideos', get label() { return tr('musicVideos.libraryType'); }, get hint() { return tr('musicVideos.libraryHint'); } },
];

export const DATE_ADDED_OPTIONS: { value: DateAddedSource; label: string }[] = [
  { value: 'created', get label() { return tr('web.libraryForm.fileCreationTime'); } },
  { value: 'modified', get label() { return tr('web.libraryForm.fileModifiedTime'); } },
  { value: 'scan', get label() { return tr('web.libraryForm.scanTime'); } },
];

export function LibraryForm({ initial, onSaved, onCancel, submitLabel, defaultDateAdded }: {
  initial?: Library; onSaved: (l: Library) => void; onCancel?: () => void; submitLabel?: string;
  /** Pre-selected "Date added" for a new library (the server's default). */
  defaultDateAdded?: DateAddedSource;
}) {
  const toast = useToast();
  // IPTV and podcast libraries are managed automatically and have no folders.
  const iptv = initial?.type === 'iptv-movies' || initial?.type === 'iptv-shows' || initial?.type === 'podcasts';
  const [name, setName] = useState(initial?.name ?? '');
  const [type, setType] = useState<CreateLibraryRequest['type']>(iptv || !initial ? 'movies' : (initial.type as CreateLibraryRequest['type']));
  const [paths, setPaths] = useState<string[]>(initial?.paths ?? []);
  const [fetchMetadata, setFetchMetadata] = useState(initial?.fetchMetadata ?? true);
  const [dateAdded, setDateAdded] = useState<DateAddedSource>(initial?.dateAdded ?? defaultDateAdded ?? 'created');
  const [browse, setBrowse] = useState(false);
  const [typedPath, setTypedPath] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const allPaths = typedPath.trim() ? [...paths, typedPath.trim()] : paths;
    if (!iptv && !allPaths.length) {
      toast.show(tr('web.libraryForm.addAtLeastOne'), 'error');
      return;
    }
    setBusy(true);
    try {
      const lib = initial
        ? await api.libraries.update(initial.id, iptv ? { name } : { name, paths: allPaths, fetchMetadata, dateAdded })
        : await api.libraries.create({ name: name || TYPES.find((t) => t.value === type)!.label, type, paths: allPaths, fetchMetadata, dateAdded });
      toast.success(initial ? tr('web.libraryForm.libraryUpdated') : tr('web.libraryForm.libraryCreatedScanningStarted'));
      onSaved(lib);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="form-grid">
      {!initial && (
        <div className="type-picker">
          {TYPES.map((t) => (
            <button type="button" key={t.value} className={`type-option ${type === t.value ? 'active' : ''}`} onClick={() => setType(t.value)}>
              <Icon name={libraryIcon(t.value)} size={26} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      )}
      {!initial && TYPES.find((t) => t.value === type)?.hint && (
        <p className="muted type-hint"><Icon name="info" size={14} /> {TYPES.find((t) => t.value === type)!.hint}</p>
      )}
      <Field label={tr('settings.profiles.name')}>
        <input className="input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={TYPES.find((t) => t.value === type)?.label} />
      </Field>
      {!iptv && (
        <>
          <div className="field">
            <span className="field-label">{tr('admin.serverImport.folders')}</span>
            <div className="path-list">
              {paths.map((p) => (
                <div key={p} className="path-chip">
                  <Icon name="folder" size={16} />
                  <span>{p}</span>
                  <button type="button" className="btn-icon" onClick={() => setPaths((ps) => ps.filter((x) => x !== p))} aria-label={tr('web.playRules.removeValue', { value: p })}>
                    <Icon name="x" size={14} />
                  </button>
                </div>
              ))}
              <div className="path-add">
                <input className="input" value={typedPath} onChange={(e) => setTypedPath(e.target.value)} placeholder="/media/movies"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && typedPath.trim()) {
                      e.preventDefault();
                      setPaths((ps) => [...new Set([...ps, typedPath.trim()])]);
                      setTypedPath('');
                    }
                  }}
                />
                <button type="button" className="btn" onClick={() => setBrowse(true)}>
                  <Icon name="folder" size={16} /> {tr('web.phoneRemote.browse')}
                </button>
              </div>
            </div>
          </div>
          <Switch checked={fetchMetadata} onChange={setFetchMetadata} label={tr('web.libraryForm.fetchOnlineMetadata')} hint={tr('web.libraryForm.postersBackdropsCastAnd')} />
          <Field label={tr('web.library.dateAdded')} hint={initial && dateAdded !== initial.dateAdded
            ? tr('web.libraryForm.appliesToNewlyFound')
            : tr('web.libraryForm.usedForRecentlyAdded')}>
            <select className="select" value={dateAdded} onChange={(e) => setDateAdded(e.target.value as DateAddedSource)}>
              {DATE_ADDED_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Field>
        </>
      )}
      <div className="form-actions">
        {onCancel && <button type="button" className="btn btn-ghost" onClick={onCancel}>{tr('player.cancel')}</button>}
        <button className="btn btn-primary" disabled={busy}>{busy ? <Spinner size={18} /> : submitLabel ?? (initial ? tr('settings.audio.save') : tr('home.addLibrary'))}</button>
      </div>
      <FolderBrowser open={browse} onClose={() => setBrowse(false)} initialPath={paths[paths.length - 1]} onPick={(p) => setPaths((ps) => [...new Set([...ps, p])])} />
    </form>
  );
}
