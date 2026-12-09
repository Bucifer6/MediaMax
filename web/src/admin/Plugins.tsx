import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { PluginCatalogEntry, PluginInfo, PluginManifest, PluginSetting, PluginStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { safeExternalUrl } from '../api/client';
import { useToast } from '../state/toast';
import { useAsync, type AsyncState } from '../hooks';
import { Badge, EmptyState, ErrorState, Field, Modal, Skeleton, Spinner, Switch, Tabs, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { compareVersions } from '../utils/versions';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

type Tab = 'installed' | 'catalog' | 'repositories';
type SettingValue = string | number | boolean | null;

const DOCS_URL = 'https://github.com/Bucifer6/MediaMax/blob/main/docs/PLUGINS.md';
const MASK = '••••••••';

const STATUS_TONE: Record<PluginStatus, 'success' | 'muted' | 'danger' | 'warning'> = {
  active: 'success', disabled: 'muted', error: 'danger', incompatible: 'warning',
};
const STATUS_LABEL: Record<PluginStatus, string> = {
  get active() { return tr('admin.invites.active'); }, get disabled() { return tr('admin.users.disabled'); }, get error() { return tr('status.job.error'); }, get incompatible() { return tr('admin.plugins.statusIncompatible'); },
};
const SOURCE_LABEL: Record<PluginInfo['source'], string> = { get repository() { return tr('admin.plugins.repository'); }, get upload() { return tr('admin.branding.uploaded'); }, get local() { return tr('admin.plugins.localFolder'); } };
const CAP_LABEL: Record<NonNullable<PluginManifest['capabilities']>[number], string> = {
  get routes() { return tr('admin.plugins.apiRoutes'); }, get events() { return tr('admin.plugins.events'); }, get tasks() { return tr('admin.overview.scheduledTasks'); }, get metadata() { return tr('admin.serverSettings.metadata'); }, get subtitles() { return tr('admin.plugins.subtitleProvider'); }, get adminPage() { return tr('admin.plugins.adminPage'); }, get network() { return tr('admin.plugins.networkAccess'); }, get sources() { return tr('admin.plugins.streamsCatalogsExternalSources'); },
};

function isHttpsUrl(v: string): boolean {
  try {
    const u = new URL(v);
    // https everywhere; plain http only for local development repositories (matches the server rule).
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
  } catch {
    return false;
  }
}

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="link-strong">{children} <Icon name="external" size={12} /></a>;
}

function Capabilities({ caps }: { caps?: PluginManifest['capabilities'] }) {
  if (!caps?.length) return null;
  return (
    <ul className="plugin-caps" aria-label={tr('admin.plugins.capabilities')}>
      {caps.map((c) => <li key={c}><Badge tone={c === 'network' ? 'warning' : 'accent'}>{CAP_LABEL[c] ?? c}</Badge></li>)}
    </ul>
  );
}

export function PluginsAdmin() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = raw === 'catalog' || raw === 'repositories' ? raw : 'installed';
  const setTab = (t: Tab) => setParams(t === 'installed' ? {} : { tab: t }, { replace: true });
  const installed = useAsync(() => api.plugins.list(), []);
  const [viewing, setViewing] = useState<PluginInfo | null>(null);

  if (viewing?.adminPageUrl) {
    return (
      <div>
        <AdminHeader help="admin-plugins"
          title={viewing.manifest.name}
          subtitle={tr('admin.plugins.adminPageProvidedBy', { version: viewing.manifest.version })}
          actions={<button className="btn" onClick={() => setViewing(null)}><Icon name="arrowLeft" size={16} /> {tr('admin.plugins.backToPlugins')}</button>}
        />
        <iframe
          className="plugin-frame"
          src={viewing.adminPageUrl}
          title={tr('admin.plugins.nameAdminPage', { name: viewing.manifest.name })}
          sandbox="allow-scripts allow-forms"
        />
      </div>
    );
  }

  return (
    <div>
      <AdminHeader help="admin-plugins" title={tr('admin.plugins.plugins')} subtitle={tr('admin.plugins.extendTheServerWith')} />
      <div className="callout-warning plugin-warning" role="note">
        <Icon name="alert" size={18} />
        <p><strong>{tr('admin.plugins.pluginsRunInsideThe')}</strong> {tr('admin.plugins.toYourMediaUsers')}</p>
      </div>
      <Tabs<Tab>
        className="plugin-tabs"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'installed', label: <>{tr('admin.plugins.installed')}{installed.data ? ` (${installed.data.length})` : ''}</> },
          { value: 'catalog', get label() { return tr('admin.plugins.catalog'); } },
          { value: 'repositories', get label() { return tr('admin.plugins.repositories'); } },
        ]}
      />
      {tab === 'installed' && <InstalledTab state={installed} onOpen={setViewing} onBrowse={() => setTab('catalog')} />}
      {tab === 'catalog' && <CatalogTab installed={installed.data ?? []} onInstalled={installed.reload} onRepos={() => setTab('repositories')} />}
      {tab === 'repositories' && <RepositoriesTab />}
    </div>
  );
}

/* ------------------------------ Installed ------------------------------ */

function UploadButton({ onUploaded }: { onUploaded: (p: PluginInfo) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f: File) => {
    if (!/\.(tar\.gz|tgz)$/i.test(f.name)) {
      toast.show(tr('admin.plugins.chooseATarGz'), 'error');
      return;
    }
    setBusy(true);
    try {
      const p = await api.plugins.upload(f);
      toast.success(tr('admin.plugins.installedNameVersion', { name: p.manifest.name, version: p.manifest.version }));
      onUploaded(p);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="btn" onClick={() => input.current?.click()} disabled={busy}>
        {busy ? <Spinner size={16} /> : <Icon name="upload" size={16} />} {tr('admin.plugins.uploadPlugin')}
      </button>
      <input
        ref={input}
        type="file"
        accept=".tar.gz,.tgz,application/gzip,application/x-gzip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pick(f);
        }}
      />
    </>
  );
}

function InstalledTab({ state, onOpen, onBrowse }: { state: AsyncState<PluginInfo[]>; onOpen: (p: PluginInfo) => void; onBrowse: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<PluginInfo | null>(null);
  const replace = (p: PluginInfo) => state.setData((l) => ((l ?? []).some((x) => x.manifest.id === p.manifest.id) ? (l ?? []).map((x) => (x.manifest.id === p.manifest.id ? p : x)) : [...(l ?? []), p]));
  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const openPage = (id: string) => run(id, async () => {
    const plugins = await api.plugins.list();
    state.setData(plugins);
    const selected = plugins.find(p => p.manifest.id === id);
    if (selected?.adminPageUrl) onOpen(selected);
  });
  const toggle = (p: PluginInfo, enabled: boolean) => run(p.manifest.id, async () => {
    const next = await api.plugins.setEnabled(p.manifest.id, enabled);
    replace(next);
    if (next.status === 'error') toast.show(tr('admin.plugins.nameFailedToStart', { name: p.manifest.name, error: next.error ?? tr('admin.plugins.unknownError') }), 'error');
    else toast.success(enabled ? tr('admin.plugins.nameEnabled', { name: p.manifest.name }) : tr('admin.plugins.nameDisabled', { name: p.manifest.name }));
  });
  const update = (p: PluginInfo) => run(p.manifest.id, async () => {
    const next = await api.plugins.install(p.manifest.id, p.updateAvailable ?? undefined);
    replace(next);
    toast.success(tr('admin.plugins.nameUpdatedToVersion', { name: p.manifest.name, version: next.manifest.version }));
  });
  const uninstall = async (p: PluginInfo) => {
    if (!(await confirm({ title: tr('admin.plugins.uninstallName', { name: p.manifest.name }), get message() { return tr('admin.plugins.thePluginItsSettings'); }, get confirmLabel() { return tr('admin.plugins.uninstall'); }, danger: true }))) return;
    await run(p.manifest.id, async () => {
      await api.plugins.uninstall(p.manifest.id);
      state.setData((l) => (l ?? []).filter((x) => x.manifest.id !== p.manifest.id));
      toast.success(tr('admin.plugins.nameUninstalled', { name: p.manifest.name }));
    });
  };

  const list = [...(state.data ?? [])].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  return (
    <>
      <div className="toolbar plugin-toolbar">
        <UploadButton onUploaded={replace} />
        <button className="btn btn-ghost" onClick={state.reload} disabled={state.loading}><Icon name="refresh" size={16} className={state.loading ? 'spin' : ''} /> {tr('admin.guideAdmin.refresh')}</button>
      </div>
      {state.loading && !state.data ? <Skeleton h={260} /> : state.error ? <ErrorState message={state.error} onRetry={state.reload} /> : !list.length ? (
        <EmptyState
          icon="puzzle"
          title={tr('admin.plugins.noPluginsInstalled')}
          message={tr('admin.plugins.installOneFromThe')}
          action={<button className="btn btn-primary" onClick={onBrowse}><Icon name="compass" size={16} /> {tr('admin.plugins.browseCatalog')}</button>}
        />
      ) : (
        <div className="plugin-grid">
          {list.map((p) => {
            const m = p.manifest;
            const isBusy = busy === m.id;
            return (
              <article key={m.id} className={`plugin-card status-${p.status}`} aria-busy={isBusy}>
                <div className="plugin-head">
                  <div className="plugin-icon"><Icon name="puzzle" size={22} /></div>
                  <div className="plugin-title">
                    <h3>{m.name} <span className="muted plugin-version">v{m.version}</span></h3>
                    <p className="muted">{m.author ? tr('admin.plugins.by', { author: m.author }) : m.id}</p>
                  </div>
                  <Badge tone={STATUS_TONE[p.status]} className="plugin-status">{STATUS_LABEL[p.status] ?? p.status}</Badge>
                </div>
                {m.description && <p className="plugin-desc">{m.description}</p>}
                {p.error && <p className="form-error plugin-error"><Icon name="alert" size={14} /> {p.error}</p>}
                <Capabilities caps={m.capabilities} />
                <div className="plugin-meta">
                  <span><Icon name={p.source === 'repository' ? 'globe' : p.source === 'upload' ? 'upload' : 'folder'} size={13} /> {SOURCE_LABEL[p.source]}</span>
                  <span><Icon name="clock" size={13} /> {tr('admin.plugins.installed')} {relativeTime(p.installedAt)}</span>
                  {m.homepage && <Ext href={m.homepage}>{tr('admin.plugins.homepage')}</Ext>}
                </div>
                {p.updateAvailable && (
                  <div className="plugin-update">
                    <span><Icon name="sparkles" size={14} /> {tr('admin.plugins.versionUpdateavailableIsAvailable', { updateAvailable: p.updateAvailable })}</span>
                    <button className="btn btn-primary btn-sm" onClick={() => update(p)} disabled={isBusy}>
                      <Icon name="download" size={14} /> {tr('admin.plugins.updateToUpdateavailable', { updateAvailable: p.updateAvailable })}
                    </button>
                  </div>
                )}
                <div className="plugin-foot">
                  <Switch
                    label={tr('admin.branding.enabled')}
                    checked={p.status !== 'disabled'}
                    disabled={isBusy}
                    onChange={(v) => toggle(p, v)}
                  />
                  <div className="plugin-actions">
                    {p.adminPageUrl && (
                      <button className="btn btn-sm" disabled={isBusy} onClick={() => openPage(p.manifest.id)}><Icon name="external" size={14} /> {tr('admin.plugins.open')}</button>
                    )}
                    {!!m.settings?.length && (
                      <button className="btn btn-sm" onClick={() => setEditing(p)}><Icon name="settings" size={14} /> {tr('nav.settings')}</button>
                    )}
                    <button className="btn btn-ghost btn-sm plugin-remove" onClick={() => uninstall(p)} disabled={isBusy} aria-label={tr('admin.plugins.uninstallName2', { name: m.name })}>
                      <Icon name="trash" size={14} /> {tr('admin.plugins.uninstall')}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {editing && <SettingsModal plugin={editing} onClose={() => setEditing(null)} onSaved={(p) => { replace(p); setEditing(null); }} />}
    </>
  );
}

/* ------------------------------ Settings modal ------------------------------ */

function initialValue(s: PluginSetting, current: SettingValue | undefined): SettingValue {
  const v = current !== undefined ? current : s.default ?? null;
  if (s.type === 'boolean') return v === true || v === 'true';
  if (s.type === 'number') return v == null ? '' : String(v);
  if (s.type === 'select') return v == null ? '' : String(v);
  return v == null ? '' : String(v);
}

function SettingsModal({ plugin, onClose, onSaved }: { plugin: PluginInfo; onClose: () => void; onSaved: (p: PluginInfo) => void }) {
  const toast = useToast();
  const defs = useMemo(() => plugin.manifest.settings ?? [], [plugin]);
  const [values, setValues] = useState<Record<string, SettingValue>>(() => Object.fromEntries(defs.map((s) => [s.key, initialValue(s, plugin.settings[s.key])])));
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const formId = `plugin-settings-${plugin.manifest.id}`;
  const set = (key: string, v: SettingValue) => {
    setValues((x) => ({ ...x, [key]: v }));
    setTouched((t) => new Set(t).add(key));
    setErrors((e) => {
      if (!(key in e)) return e;
      const { [key]: _drop, ...rest } = e;
      return rest;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const out: Record<string, SettingValue> = {};
    for (const s of defs) {
      const v = values[s.key];
      if (s.type === 'secret' && !touched.has(s.key)) {
        if (s.required && !v) errs[s.key] = tr('admin.plugins.required');
        continue; // unchanged secret: keep server value
      }
      if (s.type === 'number' && v !== '' && v != null && !Number.isFinite(Number(v))) errs[s.key] = tr('admin.plugins.enterANumber');
      if (s.required && s.type !== 'boolean' && (v === '' || v == null)) errs[s.key] = tr('admin.plugins.required');
      out[s.key] = s.type === 'number' ? (v === '' || v == null ? null : Number(v)) : v;
    }
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.getElementById(`${formId}-${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const next = await api.plugins.saveSettings(plugin.manifest.id, out);
      toast.success(tr('admin.plugins.nameSettingsSaved', { name: plugin.manifest.name }));
      onSaved(next);
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const label = (s: PluginSetting) => <>{s.label}{s.required && <span className="plugin-req" aria-hidden="true"> *</span>}</>;
  return (
    <Modal
      open
      onClose={onClose}
      title={tr('admin.plugins.nameSettings', { name: plugin.manifest.name })}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={16} /> : <Icon name="check" size={16} />} {tr('settings.audio.save')}</button>
        </>
      }
    >
      <form id={formId} className="form-grid" onSubmit={submit} noValidate>
        {defs.some((s) => s.required) && <p className="muted plugin-req-note"><span className="plugin-req">*</span> {tr('admin.plugins.required')}</p>}
        {defs.map((s) => {
          const id = `${formId}-${s.key}`;
          const v = values[s.key];
          const err = errors[s.key];
          const hint = err ? <span className="form-error">{err}</span> : s.help;
          const common = { id, 'aria-required': s.required || undefined, 'aria-invalid': !!err || undefined };
          switch (s.type) {
            case 'boolean':
              return <Switch key={s.key} label={label(s)} hint={s.help} checked={v === true} onChange={(x) => set(s.key, x)} />;
            case 'secret': {
              const isSet = !touched.has(s.key) && v === MASK;
              return (
                <Field key={s.key} label={label(s)} hint={hint ?? (isSet ? tr('admin.plugins.aValueIsSaved') : undefined)}>
                  <input
                    {...common}
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={String(v ?? '')}
                    placeholder={isSet ? MASK : ''}
                    onFocus={(e) => isSet && e.currentTarget.select()}
                    onChange={(e) => set(s.key, e.target.value)}
                  />
                </Field>
              );
            }
            case 'number':
              return (
                <Field key={s.key} label={label(s)} hint={hint}>
                  <input {...common} className="input" type="number" inputMode="decimal" value={String(v ?? '')} onChange={(e) => set(s.key, e.target.value)} />
                </Field>
              );
            case 'select':
              return (
                <Field key={s.key} label={label(s)} hint={hint}>
                  <select {...common} className="select" value={String(v ?? '')} onChange={(e) => set(s.key, e.target.value || null)}>
                    {(!s.required || !v) && <option value="">{s.required ? tr('admin.plugins.choose') : tr('settings.subtitles.off')}</option>}
                    {(s.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </Field>
              );
            case 'text':
              return (
                <Field key={s.key} label={label(s)} hint={hint}>
                  <textarea {...common} className="textarea" rows={5} value={String(v ?? '')} onChange={(e) => set(s.key, e.target.value)} />
                </Field>
              );
            default:
              return (
                <Field key={s.key} label={label(s)} hint={hint}>
                  <input {...common} className="input" type="text" value={String(v ?? '')} onChange={(e) => set(s.key, e.target.value)} />
                </Field>
              );
          }
        })}
      </form>
    </Modal>
  );
}

/* ------------------------------ Catalog ------------------------------ */

function CatalogTab({ installed, onInstalled, onRepos }: { installed: PluginInfo[]; onInstalled: () => void; onRepos: () => void }) {
  const toast = useToast();
  const [refresh, setRefresh] = useState(0);
  const settings = useAsync(() => api.admin.settings(), []);
  const repos = settings.data?.plugins?.repositories ?? [];
  const hasRepos = repos.length > 0;
  const catalog = useAsync(async () => (hasRepos ? api.plugins.catalog(refresh > 0) : ([] as PluginCatalogEntry[])), [refresh, hasRepos]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const byId = useMemo(() => new Map(installed.map((p) => [p.manifest.id, p])), [installed]);

  const install = async (e: PluginCatalogEntry, version: string) => {
    setBusy(e.id);
    try {
      const p = await api.plugins.install(e.id, version);
      toast.success(tr('admin.plugins.installed2', { name: p.manifest.name, version: p.manifest.version, value: p.status === 'disabled' ? tr('admin.plugins.enableItOnThe') : '' }));
      catalog.setData((l) => (l ?? []).map((x) => (x.id === e.id ? { ...x, installedVersion: p.manifest.version } : x)));
      onInstalled();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  if (settings.loading && !settings.data) return <Skeleton h={260} />;
  if (settings.error) return <ErrorState message={settings.error} onRetry={settings.reload} />;
  if (!hasRepos) {
    return (
      <EmptyState
        icon="globe"
        title={tr('admin.plugins.noRepositoriesConfigured')}
        message={tr('admin.plugins.addAPluginRepository')}
        action={<button className="btn btn-primary" onClick={onRepos}><Icon name="plus" size={16} /> {tr('admin.plugins.addARepository')}</button>}
      />
    );
  }

  const needle = q.trim().toLowerCase();
  const list = (catalog.data ?? [])
    .filter((e) => !needle || `${e.name} ${e.description} ${e.author} ${e.id}`.toLowerCase().includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <div className="toolbar plugin-toolbar">
        <div className="search-mini plugin-search">
          <Icon name="search" size={16} />
          <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('admin.plugins.searchPlugins')} aria-label={tr('admin.plugins.searchPlugins')} />
        </div>
        <button className="btn" onClick={() => setRefresh((r) => r + 1)} disabled={catalog.loading}>
          <Icon name="refresh" size={16} className={catalog.loading ? 'spin' : ''} /> {tr('admin.guideAdmin.refresh')}
        </button>
      </div>
      {catalog.loading && !catalog.data ? <Skeleton h={260} /> : catalog.error ? <ErrorState message={catalog.error} onRetry={() => setRefresh((r) => r + 1)} /> : !list.length ? (
        <EmptyState icon="search" title={needle ? tr('admin.plugins.noMatchingPlugins') : tr('admin.plugins.theCatalogIsEmpty')} message={needle ? tr('admin.plugins.tryADifferentSearch') : tr('admin.plugins.yourRepositoriesListNo')} />
      ) : (
        <div className="plugin-grid">
          {list.map((e) => {
            const latest = [...e.versions].sort((a, b) => compareVersions(b.version, a.version))[0];
            const inst = byId.get(e.id);
            const current = e.installedVersion ?? inst?.manifest.version ?? null;
            const state = !current ? 'new' : latest && compareVersions(latest.version, current) > 0 ? 'update' : 'current';
            return (
              <article key={`${e.repository}:${e.id}`} className="plugin-card">
                <div className="plugin-head">
                  <div className="plugin-icon"><Icon name="puzzle" size={22} /></div>
                  <div className="plugin-title">
                    <h3>{e.name} {latest && <span className="muted plugin-version">v{latest.version}</span>}</h3>
                    <p className="muted">{e.author ? tr('admin.plugins.by', { author: e.author }) : e.id}</p>
                  </div>
                  {state === 'current' && <Badge tone="success" className="plugin-status plugin-state"><Icon name="check" size={12} /> {tr('admin.plugins.upToDate')}</Badge>}
                  {state === 'update' && <Badge tone="primary" className="plugin-status plugin-state">{tr('admin.plugins.updateAvailable')}</Badge>}
                </div>
                {e.description && <p className="plugin-desc">{e.description}</p>}
                {inst?.manifest.capabilities?.length ? <Capabilities caps={inst.manifest.capabilities} /> : null}
                <div className="plugin-meta">
                  {current && <span><Icon name="checkCircle" size={13} /> {tr('admin.plugins.installedVCurrent', { current })}</span>}
                  {latest?.minServerVersion && <span>{tr('admin.plugins.needsServerMinserverversion', { minServerVersion: latest.minServerVersion })}</span>}
                  <span title={e.repository} className="plugin-repo"><Icon name="globe" size={13} /> {hostOf(e.repository)}</span>
                  {safeExternalUrl(e.homepage) && <Ext href={safeExternalUrl(e.homepage)!}>{tr('admin.plugins.homepageAmpCapabilities')}</Ext>}
                </div>
                {latest?.changelog && state !== 'current' && <p className="muted plugin-changelog"><strong>{tr('admin.plugins.whatsNew')}</strong> {latest.changelog}</p>}
                <div className="plugin-foot">
                  <span className="muted plugin-versions">{tr('admin.plugins.versions', { count: e.versions.length })}</span>
                  {latest && state !== 'current' && (
                    <button className="btn btn-primary btn-sm" onClick={() => install(e, latest.version)} disabled={busy === e.id}>
                      {busy === e.id ? <Spinner size={14} /> : <Icon name="download" size={14} />} {state === 'update' ? tr('admin.plugins.updateTo', { version: latest.version }) : tr('admin.plugins.install', { version: latest.version })}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/* ------------------------------ Repositories ------------------------------ */

function RepositoriesTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const settings = useAsync(() => api.admin.settings(), []);
  const [repos, setRepos] = useState<string[] | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (settings.data) setRepos(settings.data.plugins?.repositories ?? []);
  }, [settings.data]);

  const save = async (next: string[], msg: string) => {
    setSaving(true);
    try {
      const s = await api.admin.saveRepositories(next);
      setRepos(s.plugins?.repositories ?? next);
      toast.success(msg);
      return true;
    } catch (e) {
      toast.error(e);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const v = url.trim();
    if (!isHttpsUrl(v)) return setError(tr('admin.plugins.enterAFullHttps'));
    if (repos?.includes(v)) return setError(tr('admin.plugins.thisRepositoryIsAlready'));
    setError(null);
    if (await save([...(repos ?? []), v], tr('admin.plugins.repositoryAdded'))) setUrl('');
  };
  const remove = async (r: string) => {
    if (!(await confirm({ get title() { return tr('admin.plugins.removeRepository'); }, message: <>{tr('admin.plugins.pluginsAlreadyInstalledFrom')} <code>{r}</code> {tr('admin.plugins.stayInstalledButWont')}</>, get confirmLabel() { return tr('item.remove'); }, danger: true }))) return;
    await save((repos ?? []).filter((x) => x !== r), tr('admin.plugins.repositoryRemoved'));
  };

  if (settings.loading && !settings.data) return <Skeleton h={220} />;
  if (settings.error) return <ErrorState message={settings.error} onRetry={settings.reload} />;
  return (
    <div className="form-grid plugin-repos">
      <p className="muted">{tr('admin.plugins.theCatalogListsEvery')}</p>
      {repos && repos.length > 0 ? (
        <ul className="repo-list">
          {repos.map((r) => (
            <li key={r}>
              <Icon name="globe" size={16} />
              <span className="repo-url mono">{r}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => remove(r)} disabled={saving} aria-label={tr('web.playRules.removeValue', { value: r })}>
                <Icon name="trash" size={14} /> {tr('item.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="repo-empty muted">{tr('admin.plugins.noRepositoriesYet')}</p>
      )}
      <form className="repo-add" onSubmit={add} noValidate>
        <input
          id="repo-url"
          aria-label={tr('admin.plugins.repositoryUrl')}
          className="input"
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => { setUrl(e.target.value); setError(null); }}
          placeholder="https://example.com/plugins/repository.json"
          aria-invalid={!!error || undefined}
          aria-describedby={error ? 'repo-url-error' : undefined}
        />
        <button type="submit" className="btn btn-primary" disabled={saving || !url.trim()}>
          {saving ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('admin.guideAdmin.add')}
        </button>
      </form>
      {error && <p id="repo-url-error" className="form-error" role="alert">{error}</p>}
      <div className="howto">
        <strong><Icon name="info" size={16} /> {tr('admin.plugins.publishingARepository')}</strong>
        <ol>
          <li>{tr('admin.plugins.packageEachPluginAs')} <em>.tar.gz</em> {tr('admin.plugins.with')} <code>plugin.json</code> {tr('admin.plugins.atItsRoot')}</li>
          <li>{tr('admin.plugins.serveAJsonIndex')}</li>
          <li><code>{'node plugins/pack.mjs https://your.host/path'}</code> {tr('admin.plugins.buildsThePackagesAnd')}</li>
        </ol>
        <p className="plugin-docs-link"><Ext href={DOCS_URL}>{tr('admin.plugins.readThePluginGuide')}</Ext></p>
      </div>
    </div>
  );
}
