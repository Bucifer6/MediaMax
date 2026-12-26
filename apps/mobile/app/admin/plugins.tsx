import * as DocumentPicker from 'expo-document-picker';
import { Redirect } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import type { PluginCatalogEntry, PluginInfo, PluginManifest, PluginSetting, PluginStatus } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Input } from '@/components/Input';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { catalogState, hostOf, isRepositoryUrl, PLUGIN_SECRET_MASK, pluginInitialValue, pluginSettingsPayload, type PluginFormValue } from '@/admin/extras';
import { matchesQuery } from '@/admin/form';
import { relativeTime } from '@/admin/format';
import { Actions, AdminPage, Badge, Badges, Card, confirmAction, Note, notify, SelectField, showError, SwitchField, TextField, type Tone } from '@/admin/ui';
import { isWebLink } from '@/utils/links';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

type Tab = 'installed' | 'catalog' | 'repositories';
const DOCS_URL = 'https://github.com/Bucifer6/MediaMax/blob/main/docs/PLUGINS.md';

const STATUS_TONE: Record<PluginStatus, Tone> = { active: 'success', disabled: 'muted', error: 'danger', incompatible: 'warning' };
const statusLabel = (s: PluginStatus) =>
  s === 'active' ? tr('admin.invites.active') : s === 'disabled' ? tr('admin.users.disabled') : s === 'error' ? tr('status.job.error') : tr('admin.plugins.statusIncompatible');
const sourceLabel = (s: PluginInfo['source']) => (s === 'repository' ? tr('admin.plugins.repository') : s === 'upload' ? tr('admin.branding.uploaded') : tr('admin.plugins.localFolder'));
const capLabel = (c: NonNullable<PluginManifest['capabilities']>[number]) =>
  ({
    routes: tr('admin.plugins.apiRoutes'),
    events: tr('admin.plugins.events'),
    tasks: tr('admin.overview.scheduledTasks'),
    metadata: tr('admin.serverSettings.metadata'),
    subtitles: tr('admin.plugins.subtitleProvider'),
    adminPage: tr('admin.plugins.adminPage'),
    network: tr('admin.plugins.networkAccess'),
    sources: tr('admin.plugins.streamsCatalogsExternalSources'),
  })[c] ?? c;

const open = (url: string) => {
  if (isWebLink(url)) void Linking.openURL(url).catch(() => undefined);
};

function Capabilities({ caps }: { caps?: PluginManifest['capabilities'] }) {
  if (!caps?.length) return null;
  return (
    <Badges>
      {caps.map((c) => (
        <Badge key={c} tone={c === 'network' ? 'warning' : 'primary'} label={capLabel(c)} />
      ))}
    </Badges>
  );
}

/* ------------------------------ Settings sheet ------------------------------ */

function SettingsSheet({ plugin, onClose, onSaved }: { plugin: PluginInfo; onClose: () => void; onSaved: (p: PluginInfo) => void }) {
  const admin = useAdminApi();
  const defs = useMemo<PluginSetting[]>(() => plugin.manifest.settings ?? [], [plugin]);
  const [values, setValues] = useState<Record<string, PluginFormValue>>(() => Object.fromEntries(defs.map((s) => [s.key, pluginInitialValue(s, plugin.settings[s.key])])));
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = (key: string, v: PluginFormValue) => {
    setValues((x) => ({ ...x, [key]: v }));
    setTouched((x) => new Set(x).add(key));
    setErrors((e) => {
      if (!(key in e)) return e;
      const { [key]: _drop, ...rest } = e;
      return rest;
    });
  };
  const submit = async () => {
    const r = pluginSettingsPayload(defs, values, touched);
    const errs = Object.fromEntries(Object.entries(r.errors).map(([k, v]) => [k, v === 'number' ? tr('admin.plugins.enterANumber') : tr('admin.plugins.required')]));
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const next = await admin.savePluginSettings(plugin.manifest.id, r.values);
      notify(tr('admin.plugins.nameSettingsSaved', { name: plugin.manifest.name }));
      onSaved(next);
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const label = (s: PluginSetting) => `${s.label}${s.required ? ' *' : ''}`;
  return (
    <Sheet visible onClose={onClose} title={tr('admin.plugins.nameSettings', { name: plugin.manifest.name })}>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          {defs.map((s) => {
            const v = values[s.key];
            const err = errors[s.key];
            switch (s.type) {
              case 'boolean':
                return <SwitchField key={s.key} label={label(s)} hint={s.help} value={v === true} onChange={(x) => set(s.key, x)} />;
              case 'secret': {
                const isSet = !touched.has(s.key) && v === PLUGIN_SECRET_MASK;
                return (
                  <TextField
                    key={s.key}
                    label={label(s)}
                    secure
                    hint={s.help ?? (isSet ? tr('admin.plugins.aValueIsSaved') : undefined)}
                    error={err}
                    value={isSet ? '' : String(v ?? '')}
                    placeholder={isSet ? PLUGIN_SECRET_MASK : undefined}
                    onChange={(x) => set(s.key, x)}
                  />
                );
              }
              case 'number':
                return <TextField key={s.key} label={label(s)} hint={s.help} error={err} keyboardType="decimal-pad" value={String(v ?? '')} onChange={(x) => set(s.key, x)} />;
              case 'select':
                return (
                  <SelectField<string>
                    key={s.key}
                    label={label(s)}
                    hint={err ?? s.help}
                    value={String(v ?? '')}
                    options={[...(!s.required || !v ? [{ value: '', label: s.required ? tr('admin.plugins.choose') : tr('settings.subtitles.off') }] : []), ...(s.options ?? [])]}
                    onChange={(x) => set(s.key, x || null)}
                  />
                );
              case 'text':
                return <TextField key={s.key} label={label(s)} hint={s.help} error={err} multiline autoCapitalize="sentences" value={String(v ?? '')} onChange={(x) => set(s.key, x)} />;
              default:
                return <TextField key={s.key} label={label(s)} hint={s.help} error={err} value={String(v ?? '')} onChange={(x) => set(s.key, x)} />;
            }
          })}
        </SettingSection>
      </View>
      {defs.some((s) => s.required) ? <Note>{`* ${tr('admin.plugins.required')}`}</Note> : null}
      <Button icon="checkmark" label={tr('settings.audio.save')} block loading={saving} onPress={() => void submit()} />
    </Sheet>
  );
}

/* ------------------------------ Installed ------------------------------ */

function InstalledTab({ q, onBrowse }: { q: ReturnType<typeof usePlugins>; onBrowse: () => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<PluginInfo | null>(null);
  const replace = (p: PluginInfo) =>
    q.setData((l) => ((l ?? []).some((x) => x.manifest.id === p.manifest.id) ? (l ?? []).map((x) => (x.manifest.id === p.manifest.id ? p : x)) : [...(l ?? []), p]));
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const toggle = (p: PluginInfo, enabled: boolean) =>
    run(p.manifest.id, async () => {
      const next = await admin.setPluginEnabled(p.manifest.id, enabled);
      replace(next);
      if (next.status === 'error') showError(new Error(tr('admin.plugins.nameFailedToStart', { name: p.manifest.name, error: next.error ?? tr('admin.plugins.unknownError') })));
      else notify(enabled ? tr('admin.plugins.nameEnabled', { name: p.manifest.name }) : tr('admin.plugins.nameDisabled', { name: p.manifest.name }));
    });
  const update = (p: PluginInfo) =>
    run(p.manifest.id, async () => {
      const next = await admin.installPlugin(p.manifest.id, p.updateAvailable ?? undefined);
      replace(next);
      notify(tr('admin.plugins.nameUpdatedToVersion', { name: p.manifest.name, version: next.manifest.version }));
    });
  const uninstall = async (p: PluginInfo) => {
    if (!(await confirmAction(tr('admin.plugins.uninstallName', { name: p.manifest.name }), tr('admin.plugins.thePluginItsSettings'), tr('admin.plugins.uninstall')))) return;
    await run(p.manifest.id, async () => {
      await admin.uninstallPlugin(p.manifest.id);
      q.setData((l) => (l ?? []).filter((x) => x.manifest.id !== p.manifest.id));
      notify(tr('admin.plugins.nameUninstalled', { name: p.manifest.name }));
    });
  };
  const upload = async () => {
    const pick = await DocumentPicker.getDocumentAsync({ type: ['application/gzip', 'application/x-gzip', 'application/x-tar', '*/*'], copyToCacheDirectory: true }).catch(() => null);
    const asset = pick && !pick.canceled ? pick.assets[0] : null;
    if (!asset) return;
    if (!/\.(tar\.gz|tgz)$/i.test(asset.name)) return showError(new Error(tr('admin.plugins.chooseATarGz')));
    await run('upload', async () => {
      const p = await admin.uploadPlugin({ uri: asset.uri, name: asset.name, type: asset.mimeType ?? 'application/gzip' });
      replace(p);
      notify(tr('admin.plugins.installedNameVersion', { name: p.manifest.name, version: p.manifest.version }));
    });
  };

  const list = [...(q.data ?? [])].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  return (
    <>
      <Actions>
        <Button icon="cloud-upload-outline" label={tr('admin.plugins.uploadPlugin')} size="sm" variant="secondary" loading={busy === 'upload'} onPress={() => void upload()} />
      </Actions>
      {!q.data ? (
        q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refresh()} />
        ) : (
          <Loading style={{ paddingVertical: 60 }} />
        )
      ) : !list.length ? (
        <>
          <EmptyState icon="extension-puzzle-outline" title={tr('admin.plugins.noPluginsInstalled')} message={tr('admin.plugins.installOneFromThe')} />
          <Button icon="compass-outline" label={tr('admin.plugins.browseCatalog')} onPress={onBrowse} />
        </>
      ) : (
        list.map((p) => {
          const m = p.manifest;
          const isBusy = busy === m.id;
          return (
            <Card key={m.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700" numberOfLines={1}>
                    {m.name}{' '}
                    <T variant="small" tone="muted">
                      v{m.version}
                    </T>
                  </T>
                  <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                    {m.author ? tr('admin.plugins.by', { author: m.author }) : m.id}
                  </T>
                </View>
                <Badge tone={STATUS_TONE[p.status]} label={statusLabel(p.status)} />
              </View>
              {m.description ? <T variant="small">{m.description}</T> : null}
              {p.error ? (
                <T variant="small" tone="danger">
                  {p.error}
                </T>
              ) : null}
              <Capabilities caps={m.capabilities} />
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {sourceLabel(p.source)} · {tr('admin.plugins.installed')} {relativeTime(p.installedAt)}
              </T>
              {p.updateAvailable ? (
                <Note tone="success">{tr('admin.plugins.versionUpdateavailableIsAvailable', { updateAvailable: p.updateAvailable })}</Note>
              ) : null}
              <View style={{ marginHorizontal: -t.space.md }}>
                <SwitchField label={tr('admin.branding.enabled')} value={p.status !== 'disabled'} disabled={isBusy} onChange={(v) => void toggle(p, v)} />
              </View>
              <Actions>
                {p.updateAvailable ? (
                  <Button icon="download-outline" label={tr('admin.plugins.updateToUpdateavailable', { updateAvailable: p.updateAvailable })} size="sm" loading={isBusy} onPress={() => void update(p)} />
                ) : null}
                {m.settings?.length ? <Button icon="settings-outline" label={tr('nav.settings')} size="sm" variant="secondary" onPress={() => setEditing(p)} /> : null}
                {m.homepage ? <Button icon="open-outline" label={tr('admin.plugins.homepage')} size="sm" variant="ghost" onPress={() => open(m.homepage!)} /> : null}
                <Button icon="trash-outline" label={tr('admin.plugins.uninstall')} size="sm" variant="ghost" disabled={isBusy} accessibilityLabel={tr('admin.plugins.uninstallName2', { name: m.name })} onPress={() => void uninstall(p)} />
              </Actions>
              {p.adminPageUrl ? (
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {tr('app.admin.pluginPageOnWeb')}
                </T>
              ) : null}
            </Card>
          );
        })
      )}
      {editing ? (
        <SettingsSheet
          plugin={editing}
          onClose={() => setEditing(null)}
          onSaved={(p) => {
            replace(p);
            setEditing(null);
          }}
        />
      ) : null}
    </>
  );
}

/* ------------------------------ Catalogue ------------------------------ */

function CatalogTab({ installed, onInstalled, onRepos, repos }: { installed: PluginInfo[]; onInstalled: (p: PluginInfo) => void; onRepos: () => void; repos: string[] }) {
  const t = useTheme();
  const admin = useAdminApi();
  const catalog = useQuery(repos.length ? 'admin:plugins:catalog' : null, () => admin.pluginCatalog(), { staleMs: 60_000 });
  const [reloading, setReloading] = useState(false);
  // Refresh asks the server to fetch the repositories again instead of using its cached catalogue.
  const reload = async () => {
    setReloading(true);
    try {
      const fresh = await admin.pluginCatalog(true);
      catalog.setData(() => fresh);
    } catch (e) {
      showError(e);
    } finally {
      setReloading(false);
    }
  };
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const byId = useMemo(() => new Map(installed.map((p) => [p.manifest.id, p])), [installed]);

  const install = async (e: PluginCatalogEntry, version: string) => {
    setBusy(e.id);
    try {
      const p = await admin.installPlugin(e.id, version);
      notify(tr('admin.plugins.installed2', { name: p.manifest.name, version: p.manifest.version, value: p.status === 'disabled' ? tr('admin.plugins.enableItOnThe') : '' }));
      catalog.setData((l) => (l ?? []).map((x) => (x.id === e.id ? { ...x, installedVersion: p.manifest.version } : x)));
      onInstalled(p);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  if (!repos.length) {
    return (
      <>
        <EmptyState icon="globe-outline" title={tr('admin.plugins.noRepositoriesConfigured')} message={tr('admin.plugins.addAPluginRepository')} />
        <Button icon="add" label={tr('admin.plugins.addARepository')} onPress={onRepos} />
      </>
    );
  }
  const list = (catalog.data ?? []).filter((e) => matchesQuery([e.name, e.description, e.author, e.id], query)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <View style={{ flex: 1 }}>
          <Input value={query} onChangeText={setQuery} placeholder={tr('admin.plugins.searchPlugins')} accessibilityLabel={tr('admin.plugins.searchPlugins')} autoCapitalize="none" />
        </View>
        <Button
          icon="refresh"
          size="sm"
          variant="secondary"
          accessibilityLabel={tr('admin.guideAdmin.refresh')}
          loading={reloading}
          onPress={() => void reload()}
        />
      </View>
      {!catalog.data ? (
        catalog.error ? (
          <ErrorState error={catalog.error} onRetry={() => void catalog.refresh()} />
        ) : (
          <Loading style={{ paddingVertical: 60 }} />
        )
      ) : !list.length ? (
        <EmptyState
          icon="search-outline"
          title={query.trim() ? tr('admin.plugins.noMatchingPlugins') : tr('admin.plugins.theCatalogIsEmpty')}
          message={query.trim() ? tr('admin.plugins.tryADifferentSearch') : tr('admin.plugins.yourRepositoriesListNo')}
        />
      ) : (
        list.map((e) => {
          const inst = byId.get(e.id);
          const { state, latest } = catalogState(e, inst?.manifest.version);
          const current = e.installedVersion ?? inst?.manifest.version ?? null;
          const latestEntry = e.versions.find((v) => v.version === latest);
          return (
            <Card key={`${e.repository}:${e.id}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700" numberOfLines={1}>
                    {e.name}
                    {latest ? (
                      <T variant="small" tone="muted">
                        {' '}
                        v{latest}
                      </T>
                    ) : null}
                  </T>
                  <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                    {e.author ? tr('admin.plugins.by', { author: e.author }) : e.id}
                  </T>
                </View>
                {state === 'current' ? <Badge tone="success" icon="checkmark" label={tr('admin.plugins.upToDate')} /> : null}
                {state === 'update' ? <Badge tone="primary" label={tr('admin.plugins.updateAvailable')} /> : null}
              </View>
              {e.description ? <T variant="small">{e.description}</T> : null}
              {inst?.manifest.capabilities?.length ? <Capabilities caps={inst.manifest.capabilities} /> : null}
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {[current ? tr('admin.plugins.installedVCurrent', { current }) : null, latestEntry?.minServerVersion ? tr('admin.plugins.needsServerMinserverversion', { minServerVersion: latestEntry.minServerVersion }) : null, hostOf(e.repository), tr('admin.plugins.versions', { count: e.versions.length })]
                  .filter(Boolean)
                  .join(' · ')}
              </T>
              {latestEntry?.changelog && state !== 'current' ? (
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {tr('admin.plugins.whatsNew')} {latestEntry.changelog}
                </T>
              ) : null}
              <Actions>
                {latest && state !== 'current' ? (
                  <Button
                    icon="download-outline"
                    label={state === 'update' ? tr('admin.plugins.updateTo', { version: latest }) : tr('admin.plugins.install', { version: latest })}
                    size="sm"
                    loading={busy === e.id}
                    onPress={() => void install(e, latest)}
                  />
                ) : null}
                {e.homepage ? <Button icon="open-outline" label={tr('admin.plugins.homepageAmpCapabilities')} size="sm" variant="ghost" onPress={() => open(e.homepage!)} /> : null}
              </Actions>
            </Card>
          );
        })
      )}
    </>
  );
}

/* ------------------------------ Repositories ------------------------------ */

function RepositoriesTab({ repos, onChange }: { repos: string[]; onChange: (next: string[]) => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const save = async (next: string[], msg: string) => {
    setSaving(true);
    try {
      const s = await admin.savePluginRepositories(next);
      onChange(s.plugins?.repositories ?? next);
      invalidate('admin:settings');
      invalidate('admin:plugins:catalog');
      notify(msg);
      return true;
    } catch (e) {
      showError(e);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const add = async () => {
    const v = url.trim();
    if (!isRepositoryUrl(v)) return setError(tr('admin.plugins.enterAFullHttps'));
    if (repos.includes(v)) return setError(tr('admin.plugins.thisRepositoryIsAlready'));
    setError(undefined);
    if (await save([...repos, v], tr('admin.plugins.repositoryAdded'))) setUrl('');
  };
  const remove = async (r: string) => {
    if (!(await confirmAction(tr('admin.plugins.removeRepository'), `${tr('admin.plugins.pluginsAlreadyInstalledFrom')} ${r} ${tr('admin.plugins.stayInstalledButWont')}`, tr('item.remove')))) return;
    await save(
      repos.filter((x) => x !== r),
      tr('admin.plugins.repositoryRemoved'),
    );
  };
  return (
    <>
      <Note>{tr('admin.plugins.theCatalogListsEvery')}</Note>
      {repos.length ? (
        repos.map((r) => (
          <Card key={r}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
              <T variant="small" selectable style={{ flex: 1, fontFamily: 'monospace' }}>
                {r}
              </T>
              <Button icon="trash-outline" size="sm" variant="ghost" disabled={saving} accessibilityLabel={tr('web.playRules.removeValue', { value: r })} onPress={() => void remove(r)} />
            </View>
          </Card>
        ))
      ) : (
        <T variant="small" tone="muted">
          {tr('admin.plugins.noRepositoriesYet')}
        </T>
      )}
      <SettingSection>
        <TextField
          label={tr('admin.plugins.repositoryUrl')}
          placeholder="https://example.com/plugins/repository.json"
          keyboardType="url"
          mono
          value={url}
          error={error}
          onChange={(v) => {
            setUrl(v);
            setError(undefined);
          }}
        />
      </SettingSection>
      <Actions>
        <Button icon="add" label={tr('admin.guideAdmin.add')} size="sm" loading={saving} disabled={!url.trim()} onPress={() => void add()} />
        <Button icon="open-outline" label={tr('admin.plugins.readThePluginGuide')} size="sm" variant="ghost" onPress={() => open(DOCS_URL)} />
      </Actions>
      <Card>
        <T variant="small" weight="600">
          {tr('admin.plugins.publishingARepository')}
        </T>
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {`1. ${tr('admin.plugins.packageEachPluginAs')} .tar.gz ${tr('admin.plugins.with')} plugin.json ${tr('admin.plugins.atItsRoot')}`}
        </T>
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {`2. ${tr('admin.plugins.serveAJsonIndex')}`}
        </T>
        <T variant="caption" tone="muted" selectable style={{ fontWeight: '400' }}>
          {`3. node plugins/pack.mjs https://your.host/path ${tr('admin.plugins.buildsThePackagesAnd')}`}
        </T>
      </Card>
    </>
  );
}

function usePlugins() {
  const admin = useAdminApi();
  return useQuery('admin:plugins', () => admin.plugins(), { staleMs: 0 });
}

/** Installed plugins (enable, settings, update, uninstall, upload), the repositories' catalogue, and the repository list. */
/** Store builds leave plugins out (see src/storeBuild.ts); the web app still manages them. */
export default function AdminPlugins() {
  if (STORE_BUILD) return <Redirect href={'/admin' as never} />;
  return <AdminPluginsScreen />;
}

function AdminPluginsScreen() {
  const admin = useAdminApi();
  const [tab, setTab] = useState<Tab>('installed');
  const installed = usePlugins();
  const settings = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const [repos, setRepos] = useState<string[] | null>(null);
  useEffect(() => {
    if (settings.data) setRepos(settings.data.plugins?.repositories ?? []);
  }, [settings.data]);
  const t = useTheme();
  const count = installed.data?.length;

  return (
    <AdminPage
      title={tr('admin.plugins.plugins')}
      refreshing={installed.refreshing}
      onRefresh={() => {
        void installed.refresh();
        void settings.refresh();
      }}
    >
      <T variant="small" tone="muted">
        {tr('admin.plugins.extendTheServerWith')}
      </T>
      <Note tone="warning">{`${tr('admin.plugins.pluginsRunInsideThe')} ${tr('admin.plugins.toYourMediaUsers')}`}</Note>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: t.space.xs }}>
        <Chip label={count != null ? `${tr('admin.plugins.installed')} (${count})` : tr('admin.plugins.installed')} selected={tab === 'installed'} onPress={() => setTab('installed')} />
        <Chip label={tr('admin.plugins.catalog')} selected={tab === 'catalog'} onPress={() => setTab('catalog')} />
        <Chip label={tr('admin.plugins.repositories')} selected={tab === 'repositories'} onPress={() => setTab('repositories')} />
      </View>
      {tab === 'installed' ? (
        <InstalledTab q={installed} onBrowse={() => setTab('catalog')} />
      ) : !repos ? (
        settings.error ? (
          <ErrorState error={settings.error} onRetry={() => void settings.refresh()} />
        ) : (
          <Loading style={{ paddingVertical: 60 }} />
        )
      ) : tab === 'catalog' ? (
        <CatalogTab
          repos={repos}
          installed={installed.data ?? []}
          onRepos={() => setTab('repositories')}
          onInstalled={(p) => installed.setData((l) => [...(l ?? []).filter((x) => x.manifest.id !== p.manifest.id), p])}
        />
      ) : (
        <RepositoriesTab repos={repos} onChange={setRepos} />
      )}
    </AdminPage>
  );
}
