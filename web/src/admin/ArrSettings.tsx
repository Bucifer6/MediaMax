import { useEffect, useState } from 'react';
import type { ArrInstance, ArrKind, ArrOptions, ArrPathMapping, ArrWebhookStatus } from '@mediamax/shared';
import { arrApi } from '../api/arr';
import { errorMessage } from '../api/client';
import { useAsync } from '../hooks';
import { useToast } from '../state/toast';
import { Badge, Field, Modal, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatBytes } from '../utils/format';
import { arrErrorText } from '../utils/serverText';
import { ARR_ICON, ARR_NAME } from './Downloads';
import { t as tr } from '../i18n';
import '../styles/arr.css';
import { copyText } from '../pages/SecuritySettings';

const MASK = '••••';
const KINDS: { kind: ArrKind; what: string; port: number }[] = [
  { kind: 'radarr', what: 'Movies', port: 7878 },
  { kind: 'sonarr', what: 'TV shows', port: 8989 },
  { kind: 'lidarr', what: 'Music', port: 8686 },
  { kind: 'readarr', what: 'Books', port: 8787 },
  { kind: 'bazarr', what: 'Subtitles', port: 6767 },
];
const MONITOR: Partial<Record<ArrKind, { value: string; label: string }[]>> = {
  radarr: [{ value: 'movieOnly', get label() { return tr('admin.arrSettings.movieOnly'); } }, { value: 'movieAndCollection', get label() { return tr('admin.arrSettings.movieAndCollection'); } }, { value: 'none', get label() { return tr('settings.subtitles.off'); } }],
  sonarr: [{ value: 'all', get label() { return tr('admin.arrSettings.allEpisodes'); } }, { value: 'future', get label() { return tr('admin.arrSettings.futureEpisodes'); } }, { value: 'missing', get label() { return tr('admin.arrSettings.missingEpisodes'); } }, { value: 'existing', get label() { return tr('admin.arrSettings.existingEpisodes'); } }, { value: 'pilot', get label() { return tr('admin.arrSettings.pilotOnly'); } }, { value: 'none', get label() { return tr('settings.subtitles.off'); } }],
};

const newId = () => `arr-${Math.random().toString(36).slice(2, 10)}`;
const blank = (kind: ArrKind): ArrInstance => ({
  id: newId(), kind, name: ARR_NAME[kind], url: '', apiKey: '', enabled: true, is4k: false, qualityProfileId: null, rootFolderPath: null,
  metadataProfileId: null, languageProfileId: null, tags: [], seasonFolders: true, searchOnAdd: true, pathMappings: [],
});

/** Whether imports in this *arr reach Vibe (its webhook), as a line under the instance. Nothing for unsaved instances or Bazarr. */
function HookState({ status }: { status: ArrWebhookStatus | null }) {
  if (!status) return null;
  const [tone, label] = status.state === 'connected' ? ['success', tr('admin.arrSettings.hookConnected')] as const
    : status.state === 'outdated' ? ['warning', tr('admin.arrSettings.hookOutdated')] as const
      : status.state === 'missing' ? ['muted', tr('admin.arrSettings.hookMissing')] as const
        : ['danger', tr('admin.arrSettings.hookError')] as const;
  const message = status.message && arrErrorText(status.message);
  return <div className="arr-hook-state"><Badge tone={tone} title={message ?? undefined}>{label}</Badge>{message && <small className="muted">{message}</small>}</div>;
}

/** The *arr instances editor, plus the webhook URL and setup steps. Saved with the rest of the server settings. */
export function ArrSettingsPanel({ value, onChange, publicUrl }: { value: ArrInstance[]; onChange: (v: ArrInstance[]) => void; publicUrl: string | null }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<{ inst: ArrInstance; isNew: boolean } | null>(null);
  const [tests, setTests] = useState<Record<string, ArrOptions | 'busy'>>({});
  const hook = useAsync(() => arrApi.webhook(), []);
  const hookStatus = useAsync(() => arrApi.webhookStatus(), []);
  const [connecting, setConnecting] = useState<Record<string, boolean>>({});

  const test = async (i: ArrInstance) => {
    setTests((t) => ({ ...t, [i.id]: 'busy' }));
    try {
      const r = await arrApi.test({ id: i.id, kind: i.kind, url: i.url, apiKey: i.apiKey });
      setTests((t) => ({ ...t, [i.id]: r }));
      if (r.ok) toast.success(`${i.name}: ${r.message}`);
      else toast.show(`${i.name}: ${arrErrorText(r.message) || tr('admin.arrSettings.connectionFailed')}`, 'error');
    } catch (e) {
      setTests((t) => {
        const { [i.id]: _gone, ...rest } = t;
        return rest;
      });
      toast.error(e);
    }
  };
  const remove = async (i: ArrInstance) => {
    if (!(await confirm({ title: tr('admin.guideAdmin.removeName', { name: i.name }), get message() { return tr('admin.arrSettings.requestsAndTheDownloads'); }, get confirmLabel() { return tr('item.remove'); }, danger: true }))) return;
    onChange(value.filter((x) => x.id !== i.id));
  };
  const save = (inst: ArrInstance) => {
    onChange(value.some((x) => x.id === inst.id) ? value.map((x) => (x.id === inst.id ? inst : x)) : [...value, inst]);
    setEditing(null);
  };

  const base = (publicUrl || window.location.origin).replace(/\/+$/, '');
  const hookUrl = hook.data ? hook.data.url ?? base + hook.data.path : '';
  const statusOf = (id: string) => hookStatus.data?.find((h) => h.id === id) ?? null;
  const connect = async (ids: string[]) => {
    setConnecting((c) => ({ ...c, ...Object.fromEntries(ids.map((id) => [id, true])) }));
    for (const id of ids) {
      const name = value.find((i) => i.id === id)?.name ?? id;
      try {
        await arrApi.connectWebhook(id, hookUrl);
        toast.success(tr('admin.arrSettings.hookDone', { name }));
      } catch (e) {
        toast.show(`${name}: ${errorMessage(e)}`, 'error');
      }
    }
    setConnecting((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !ids.includes(k))));
    hookStatus.reload();
  };
  const unhooked = (hookStatus.data ?? []).filter((h) => h.state === 'missing' || h.state === 'outdated').map((h) => h.id);
  const regenerate = async () => {
    if (!(await confirm({ get title() { return tr('admin.arrSettings.makeANewWebhook'); }, get message() { return tr('admin.arrSettings.theOldUrlStops'); }, get confirmLabel() { return tr('admin.arrSettings.regenerate'); }, danger: true }))) return;
    try {
      hook.setData(await arrApi.regenerateWebhook());
      toast.success(tr('admin.arrSettings.newWebhookUrlCreated'));
      hookStatus.reload();
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="form-grid">
      <p className="muted">
        {tr('admin.arrSettings.connectRadarrMoviesSonarr')} <strong>{tr('admin.arrSettings.adminDownloads')}</strong>.
      </p>

      {value.length === 0 ? (
        <div className="howto"><strong><Icon name="info" size={16} /> {tr('admin.arrSettings.noInstancesYet')}</strong><p className="muted" style={{ margin: '6px 0 0' }}>{tr('admin.arrSettings.addYourFirstArr')}</p></div>
      ) : (
        <div className="arr-instances">
          {value.map((i) => {
            const t = tests[i.id];
            return (
              <div key={i.id} className={`arr-instance ${i.enabled ? '' : 'is-off'}`}>
                <Icon name={ARR_ICON[i.kind]} size={22} />
                <div className="arr-instance-main">
                  <div><strong>{i.name}</strong> <Badge tone="muted">{ARR_NAME[i.kind]}</Badge> {i.is4k && <Badge tone="accent">4K</Badge>} {!i.enabled && <Badge tone="muted">{tr('player.off')}</Badge>}</div>
                  <div className="mono">{i.url || tr('admin.arrSettings.noUrl')}{(i.pathMappings?.length ?? 0) > 0 && ` ${tr('admin.arrSettings.pathMapping2', { count: i.pathMappings!.length })}`}</div>
                  <HookState status={statusOf(i.id)} />
                </div>
                <div className="arr-instance-actions">
                  {(() => {
                    const h = statusOf(i.id);
                    if (!h || !hookUrl || (h.state !== 'missing' && h.state !== 'outdated')) return null;
                    return (
                      <button className="btn btn-sm" onClick={() => void connect([i.id])} disabled={!!connecting[i.id]}>
                        {connecting[i.id] ? <Spinner size={14} /> : <Icon name="link" size={14} />} {h.state === 'outdated' ? tr('admin.arrSettings.fixHook') : tr('admin.arrSettings.setUpHook')}
                      </button>
                    );
                  })()}
                  {t && t !== 'busy' && (t.ok ? <span className="arr-test-ok"><Icon name="check" size={13} /> {t.message}</span> : <span className="arr-test-bad" title={arrErrorText(t.message)}><Icon name="alert" size={13} /> {tr('admin.serverImport.failed')}</span>)}
                  <button className="btn btn-sm" onClick={() => void test(i)} disabled={t === 'busy' || !i.url}>{t === 'busy' ? <Spinner size={14} /> : <Icon name="zap" size={14} />} {tr('admin.serverSettings.test')}</button>
                  <button className="btn btn-sm" onClick={() => setEditing({ inst: i, isNew: false })}><Icon name="edit" size={14} /> {tr('common.edit')}</button>
                  <button className="btn-icon" onClick={() => void remove(i)} aria-label={tr('admin.arrSettings.removeName', { name: i.name })}><Icon name="trash" size={16} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div><button className="btn" onClick={() => setEditing({ inst: blank('radarr'), isNew: true })}><Icon name="plus" size={16} /> {tr('admin.arrSettings.addInstance')}</button></div>

      <div className="howto">
        <strong><Icon name="zap" size={16} /> {tr('admin.arrSettings.instantLibraryUpdatesWebhook')}</strong>
        <p className="muted" style={{ margin: '6px 0 0' }}>
          {tr('admin.arrSettings.whenAnArrApp')}
        </p>
        {hook.loading && !hook.data ? <Skeleton h={38} /> : hook.error ? <p className="form-error">{hook.error}</p> : (
          <div className="copy-row">
            <code className="mono">{hookUrl}</code>
            <button type="button" className="btn btn-sm" onClick={() => void copyText(hookUrl).then((ok) => (ok ? toast.success(tr('admin.serverSettings.copied')) : toast.error(tr('settings.security.copyFailedSelectThe'))))}><Icon name="copy" size={14} /> {tr('admin.serverSettings.copy')}</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void regenerate()}><Icon name="refresh" size={14} /> {tr('admin.arrSettings.newUrl')}</button>
          </div>
        )}
        {!publicUrl && <p className="muted" style={{ marginTop: 8 }}>{tr('admin.arrSettings.theArrAppsMust')}</p>}
        <p className="muted" style={{ marginTop: 8 }}>{tr('admin.arrSettings.autoSetup')}</p>
        {unhooked.length > 0 && hookUrl && (
          <div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void connect(unhooked)} disabled={unhooked.some((id) => connecting[id])}>
              {unhooked.some((id) => connecting[id]) ? <Spinner size={14} /> : <Icon name="link" size={14} />} {tr('admin.arrSettings.setUpAll')}
            </button>
          </div>
        )}
        <ol className="arr-steps">
          <li>{tr('admin.arrSettings.inEachAppOpen')} <strong>{tr('admin.arrSettings.settingsConnect')}</strong>{tr('admin.arrSettings.click')} <strong>+</strong> {tr('admin.arrSettings.andChoose')} <strong>{tr('admin.arrSettings.webhook')}</strong>.</li>
          <li>{tr('admin.arrSettings.nameItVibePaste')} <strong>{tr('admin.arrSettings.post')}</strong>{tr('admin.arrSettings.noUsernameOrPassword')}</li>
          <li>{tr('admin.arrSettings.tickTheTriggersListed')} <strong>{tr('admin.serverSettings.test')}</strong> {tr('admin.arrSettings.itShowsUpUnder')} <strong>{tr('settings.audio.save')}</strong>.</li>
        </ol>
        <div className="arr-apps">
          <div className="arr-app-help"><strong><Icon name="film" size={14} /> {tr('admin.arrSettings.radarr')}</strong><p>{tr('admin.arrSettings.onFileImportOn')}</p></div>
          <div className="arr-app-help"><strong><Icon name="shows" size={14} /> {tr('admin.arrSettings.sonarr')}</strong><p>{tr('admin.arrSettings.onFileImportOn2')}</p></div>
          <div className="arr-app-help"><strong><Icon name="music" size={14} /> {tr('admin.arrSettings.lidarr')}</strong><p>{tr('admin.arrSettings.onReleaseImportOn')}</p></div>
          <div className="arr-app-help"><strong><Icon name="book" size={14} /> {tr('admin.arrSettings.readarr')}</strong><p>{tr('admin.arrSettings.onReleaseImportOn2')}</p></div>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          {tr('admin.arrSettings.ifAnAppSees')} <strong>{tr('admin.arrSettings.pathMapping')}</strong> {tr('admin.arrSettings.toThatInstanceE')} <code>/movies</code> → <code>/media/Movies</code>. {tr('admin.arrSettings.bazarrNoWebhook')}
        </p>
      </div>

      {editing && <InstanceModal key={editing.inst.id} initial={editing.inst} isNew={editing.isNew} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}

function InstanceModal({ initial, isNew, onClose, onSave }: { initial: ArrInstance; isNew: boolean; onClose: () => void; onSave: (i: ArrInstance) => void }) {
  const toast = useToast();
  const [v, setV] = useState<ArrInstance>(initial);
  const [opts, setOpts] = useState<ArrOptions | null>(null);
  const [testing, setTesting] = useState(false);
  const set = (p: Partial<ArrInstance>) => setV((x) => ({ ...x, ...p }));
  const kind = KINDS.find((k) => k.kind === v.kind)!;
  const isMusic = v.kind === 'lidarr' || v.kind === 'readarr';
  const video = v.kind === 'radarr' || v.kind === 'sonarr';

  const test = async () => {
    setTesting(true);
    try {
      const r = await arrApi.test({ id: v.id, kind: v.kind, url: v.url.trim(), apiKey: v.apiKey.trim() });
      setOpts(r);
      if (!r.ok) return;
      if (v.kind === 'bazarr') return;
      const p: Partial<ArrInstance> = {};
      if (!r.qualityProfiles.some((q) => q.id === v.qualityProfileId)) p.qualityProfileId = r.qualityProfiles[0]?.id ?? null;
      if (!r.rootFolders.some((f) => f.path === v.rootFolderPath)) p.rootFolderPath = r.rootFolders[0]?.path ?? null;
      if (r.metadataProfiles?.length && !r.metadataProfiles.some((m) => m.id === v.metadataProfileId)) p.metadataProfileId = r.metadataProfiles.find((m) => m.name !== 'None')?.id ?? r.metadataProfiles[0].id;
      if (r.languageProfiles?.length && !r.languageProfiles.some((m) => m.id === v.languageProfileId)) p.languageProfileId = r.languageProfiles[0].id;
      if (Object.keys(p).length) set(p);
    } catch (e) {
      toast.error(e);
    } finally {
      setTesting(false);
    }
  };
  // Load the pickers straight away for saved instances.
  useEffect(() => {
    if (!isNew && initial.url && initial.apiKey) void test();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const profiles = opts?.ok ? opts.qualityProfiles : v.qualityProfileId != null ? [{ id: v.qualityProfileId, name: tr('admin.arrSettings.profile', { qualityProfileId: v.qualityProfileId }) }] : [];
  const folders = opts?.ok ? opts.rootFolders : v.rootFolderPath ? [{ path: v.rootFolderPath, freeSpace: null }] : [];
  const metas = opts?.ok ? opts.metadataProfiles ?? [] : v.metadataProfileId != null ? [{ id: v.metadataProfileId, name: tr('admin.arrSettings.profile2', { metadataProfileId: v.metadataProfileId }) }] : [];
  const tags = opts?.ok ? opts.tags ?? [] : [];
  const maps = v.pathMappings ?? [];
  const setMap = (i: number, p: Partial<ArrPathMapping>) => set({ pathMappings: maps.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const valid = /^https?:\/\/\S+$/i.test(v.url.trim()) && !!v.apiKey.trim() && !!v.name.trim();

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={isNew ? tr('admin.arrSettings.addArrInstance') : tr('settings.profiles.editNamed', { name: initial.name })}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button>
          <button className="btn btn-primary" disabled={!valid} onClick={() => onSave({ ...v, url: v.url.trim().replace(/\/+$/, ''), name: v.name.trim(), pathMappings: maps.filter((m) => m.remotePath.trim() && m.localPath.trim()) })}>
            <Icon name="check" size={16} /> {isNew ? tr('admin.guideAdmin.add') : tr('common.done')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        {isNew && (
          <div className="arr-kinds" role="group" aria-label={tr('admin.arrSettings.app')}>
            {KINDS.map((k) => (
              <button key={k.kind} type="button" className="arr-kind" aria-pressed={v.kind === k.kind} onClick={() => { setOpts(null); set({ kind: k.kind, name: v.name === ARR_NAME[v.kind] || !v.name ? ARR_NAME[k.kind] : v.name, is4k: false, monitor: undefined }); }}>
                <Icon name={ARR_ICON[k.kind]} size={22} /> {ARR_NAME[k.kind]} <small>{k.what}</small>
              </button>
            ))}
          </div>
        )}
        <div className="form-row">
          <Field label={tr('settings.profiles.name')}><input className="input" value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} /></Field>
          <Field label="URL" hint={tr('admin.arrSettings.includeAnyUrlBase')}>
            <input className="input mono" value={v.url} onChange={(e) => set({ url: e.target.value })} placeholder={`http://${v.kind}:${kind.port}`} spellCheck={false} />
          </Field>
        </div>
        <Field label={tr('settings.security.apiKey')} hint={tr('admin.arrSettings.settingsGeneralSecurity', { value: ARR_NAME[v.kind], value2: v.apiKey === MASK ? ` ${tr('admin.arrSettings.leaveAsIsTo')}` : '' })}>
          <input className="input mono" type="password" autoComplete="off" value={v.apiKey} onChange={(e) => set({ apiKey: e.target.value })} onFocus={(e) => v.apiKey === MASK && e.target.select()} spellCheck={false} />
        </Field>
        <div className="row-gap">
          <button className="btn" onClick={() => void test()} disabled={testing || !v.url.trim() || !v.apiKey.trim()}>
            {testing ? <Spinner size={14} /> : <Icon name="zap" size={14} />} {tr('admin.serverSettings.test')}{v.kind !== 'bazarr' ? ` ${tr('admin.arrSettings.loadOptions')}` : ''}
          </button>
          {opts && (opts.ok ? <span className="arr-test-ok"><Icon name="check" size={13} /> {opts.message}</span> : <span className="form-error">{arrErrorText(opts.message)}</span>)}
        </div>
        <Switch checked={v.enabled} onChange={(c) => set({ enabled: c })} label={tr('admin.branding.enabled')} />
        {video && <Switch checked={!!v.is4k} onChange={(c) => set({ is4k: c })} label={tr('admin.arrSettings.4kInstance')} hint={tr('admin.arrSettings.usedForAlsoRequest')} />}

        {v.kind !== 'bazarr' && (
          <>
            <div className="form-row">
              <Field label={tr('web.requests.qualityProfile')}>
                <select className="select" value={v.qualityProfileId ?? ''} onChange={(e) => set({ qualityProfileId: e.target.value ? Number(e.target.value) : null })} disabled={!profiles.length}>
                  <option value="">{profiles.length ? tr('admin.arrSettings.firstProfile') : tr('admin.arrSettings.testTheConnectionFirst')}</option>
                  {profiles.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
                </select>
              </Field>
              <Field label={tr('web.requests.rootFolder')}>
                <select className="select" value={v.rootFolderPath ?? ''} onChange={(e) => set({ rootFolderPath: e.target.value || null })} disabled={!folders.length}>
                  <option value="">{folders.length ? tr('admin.arrSettings.firstRootFolder') : tr('admin.arrSettings.testTheConnectionFirst')}</option>
                  {folders.map((f) => <option key={f.path} value={f.path}>{f.path}{f.freeSpace != null ? ` ${tr('admin.arrSettings.free', { value: formatBytes(f.freeSpace) })}` : ''}</option>)}
                </select>
              </Field>
            </div>
            {(isMusic || (opts?.languageProfiles?.length ?? 0) > 0) && (
              <div className="form-row">
                {isMusic && (
                  <Field label={tr('admin.arrSettings.metadataProfile')}>
                    <select className="select" value={v.metadataProfileId ?? ''} onChange={(e) => set({ metadataProfileId: e.target.value ? Number(e.target.value) : null })} disabled={!metas.length}>
                      <option value="">{metas.length ? tr('item.default') : tr('admin.arrSettings.testTheConnectionFirst')}</option>
                      {metas.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
                    </select>
                  </Field>
                )}
                {(opts?.languageProfiles?.length ?? 0) > 0 && (
                  <Field label={tr('web.requests.languageProfile')} hint={tr('admin.arrSettings.sonarrV3Only')}>
                    <select className="select" value={v.languageProfileId ?? ''} onChange={(e) => set({ languageProfileId: e.target.value ? Number(e.target.value) : null })}>
                      {opts!.languageProfiles!.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
                    </select>
                  </Field>
                )}
              </div>
            )}
            {MONITOR[v.kind] && (
              <Field label={tr('admin.arrSettings.monitorWhenAdding')} hint={v.kind === 'sonarr' ? tr('admin.arrSettings.usedWhenAllSeasons') : undefined}>
                <select className="select" value={v.monitor ?? ''} onChange={(e) => set({ monitor: e.target.value || undefined })}>
                  <option value="">{tr('admin.arrSettings.defaultValue', { value: MONITOR[v.kind]![0].label })}</option>
                  {MONITOR[v.kind]!.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </Field>
            )}
            {tags.length > 0 && (
              <fieldset className="settings-fieldset">
                <legend className="field-label">{tr('admin.arrSettings.tagsForAddedTitles')}</legend>
                <div className="event-chips">
                  {tags.map((t) => {
                    const on = (v.tags ?? []).includes(t.id);
                    return (
                      <label key={t.id} className={`check-chip ${on ? 'on' : ''}`}>
                        <input type="checkbox" checked={on} onChange={(e) => set({ tags: e.target.checked ? [...(v.tags ?? []), t.id] : (v.tags ?? []).filter((x) => x !== t.id) })} /> {t.label}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
            {v.kind === 'sonarr' && <Switch checked={v.seasonFolders !== false} onChange={(c) => set({ seasonFolders: c })} label={tr('admin.arrSettings.seasonFolders')} />}
            <Switch checked={v.searchOnAdd !== false} onChange={(c) => set({ searchOnAdd: c })} label={tr('admin.arrSettings.searchOnAdd')} hint={tr('admin.arrSettings.askKindToStart', { kind: ARR_NAME[v.kind] })} />

            <fieldset className="settings-fieldset">
              <legend className="field-label">{tr('admin.serverImport.pathMappings')}</legend>
              <small className="field-hint">{tr('admin.arrSettings.webhookPathMappingHint', { name: ARR_NAME[v.kind] })}</small>
              {maps.map((m, i) => (
                <div key={i} className="arr-mapping" style={{ marginTop: 8 }}>
                  <input className="input mono" value={m.remotePath} onChange={(e) => setMap(i, { remotePath: e.target.value })} placeholder={`/${v.kind === 'radarr' ? 'movies' : v.kind === 'sonarr' ? 'tv' : v.kind === 'lidarr' ? 'music' : 'books'}`} aria-label={tr('admin.arrSettings.kindPath', { kind: ARR_NAME[v.kind] })} spellCheck={false} />
                  <Icon name="next" size={16} />
                  <input className="input mono" value={m.localPath} onChange={(e) => setMap(i, { localPath: e.target.value })} placeholder="/media/..." aria-label={tr('admin.arrSettings.vibePath')} spellCheck={false} />
                  <button className="btn-icon" onClick={() => set({ pathMappings: maps.filter((_, j) => j !== i) })} aria-label={tr('admin.serverImport.removeMapping')}><Icon name="trash" size={16} /></button>
                </div>
              ))}
              <div style={{ marginTop: 8 }}><button className="btn btn-sm" onClick={() => set({ pathMappings: [...maps, { remotePath: '', localPath: '' }] })}><Icon name="plus" size={14} /> {tr('admin.serverImport.addMapping')}</button></div>
            </fieldset>
          </>
        )}
      </div>
    </Modal>
  );
}
