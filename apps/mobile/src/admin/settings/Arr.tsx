import { useEffect, useState } from 'react';
import { Share, View } from 'react-native';
import type { ArrInstance, ArrKind, ArrOptions, ArrPathMapping } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { Actions, Badge, Badges, Card, confirmAction, MultiSelectField, Note, notify, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatBytes } from '@/utils/format';
import { t as tr } from '@/i18n';
import { ARR_KINDS, ARR_NAME, ARR_PORT, arrHookUrl, arrValid, blankArr, cleanArr, SECRET_MASK, upsertById } from './defaults';

const KIND_WHAT = (): Record<ArrKind, string> => ({
  radarr: tr('admin.branding.movies'),
  sonarr: tr('web.search.tvShows'),
  lidarr: tr('settings.music'),
  readarr: tr('admin.serverSettings.books'),
  bazarr: tr('settings.subtitles'),
});
const MONITOR = (): Partial<Record<ArrKind, { value: string; label: string }[]>> => ({
  radarr: [
    { value: 'movieOnly', label: tr('admin.arrSettings.movieOnly') },
    { value: 'movieAndCollection', label: tr('admin.arrSettings.movieAndCollection') },
    { value: 'none', label: tr('settings.subtitles.off') },
  ],
  sonarr: [
    { value: 'all', label: tr('admin.arrSettings.allEpisodes') },
    { value: 'future', label: tr('admin.arrSettings.futureEpisodes') },
    { value: 'missing', label: tr('admin.arrSettings.missingEpisodes') },
    { value: 'existing', label: tr('admin.arrSettings.existingEpisodes') },
    { value: 'pilot', label: tr('admin.arrSettings.pilotOnly') },
    { value: 'none', label: tr('settings.subtitles.off') },
  ],
});
const newId = () => `arr-${Math.random().toString(36).slice(2, 10)}`;

/** The *arr instances (Radarr, Sonarr, Lidarr, Readarr, Bazarr), saved with the server settings, plus the webhook URL. */
export function ArrEditor({ value, onChange, publicUrl }: { value: ArrInstance[]; onChange: (v: ArrInstance[]) => void; publicUrl: string | null }) {
  const t = useTheme();
  const admin = useAdminApi();
  const { server } = useSession();
  const hook = useQuery('admin:arr-webhook', () => admin.arrWebhookInfo());
  const [editing, setEditing] = useState<{ inst: ArrInstance; isNew: boolean } | null>(null);
  const [tests, setTests] = useState<Record<string, ArrOptions | 'busy'>>({});
  const hookUrl = hook.data ? arrHookUrl(hook.data, publicUrl, server?.url ?? '') : '';

  const test = async (i: ArrInstance) => {
    setTests((x) => ({ ...x, [i.id]: 'busy' }));
    try {
      const r = await admin.arrTestInstance({ id: i.id, kind: i.kind, url: i.url, apiKey: i.apiKey });
      setTests((x) => ({ ...x, [i.id]: r }));
      if (r.ok) notify(`${i.name}: ${r.message}`);
      else showError(`${i.name}: ${r.message || tr('admin.arrSettings.connectionFailed')}`);
    } catch (e) {
      setTests(({ [i.id]: _gone, ...rest }) => rest);
      showError(e);
    }
  };
  const remove = async (i: ArrInstance) => {
    if (!(await confirmAction(tr('admin.guideAdmin.removeName', { name: i.name }), tr('admin.arrSettings.requestsAndTheDownloads'), tr('item.remove')))) return;
    onChange(value.filter((x) => x.id !== i.id));
  };
  const regenerate = async () => {
    if (!(await confirmAction(tr('admin.arrSettings.makeANewWebhook'), tr('admin.arrSettings.theOldUrlStops'), tr('admin.arrSettings.regenerate')))) return;
    try {
      const r = await admin.regenerateArrWebhook();
      hook.setData(() => r);
      notify(tr('admin.arrSettings.newWebhookUrlCreated'));
    } catch (e) {
      showError(e);
    }
  };

  return (
    <View style={{ gap: t.space.sm }}>
      <Note>
        {tr('admin.arrSettings.connectRadarrMoviesSonarr')} {tr('admin.arrSettings.adminDownloads')}.
      </Note>
      {value.length === 0 ? (
        <Card>
          <T weight="700">{tr('admin.arrSettings.noInstancesYet')}</T>
          <T variant="small" tone="muted">
            {tr('admin.arrSettings.addYourFirstArr')}
          </T>
        </Card>
      ) : (
        value.map((i) => {
          const r = tests[i.id];
          return (
            <Card key={i.id} style={{ opacity: i.enabled ? 1 : 0.65 }}>
              <T weight="700" numberOfLines={1}>
                {i.name}
              </T>
              <Badges>
                <Badge label={ARR_NAME[i.kind]} />
                {i.is4k ? <Badge label="4K" tone="primary" /> : null}
                {!i.enabled ? <Badge label={tr('player.off')} /> : null}
                {r && r !== 'busy' ? <Badge icon={r.ok ? 'checkmark' : 'alert-circle'} label={r.ok ? r.message : tr('admin.serverImport.failed')} tone={r.ok ? 'success' : 'danger'} /> : null}
              </Badges>
              <T variant="small" tone="muted" numberOfLines={2}>
                {i.url || tr('admin.arrSettings.noUrl')}
                {(i.pathMappings?.length ?? 0) > 0 ? ` ${tr('admin.arrSettings.pathMapping2', { count: i.pathMappings!.length })}` : ''}
              </T>
              {r && r !== 'busy' && !r.ok && r.message ? (
                <T variant="caption" tone="danger">
                  {r.message}
                </T>
              ) : null}
              <Actions>
                <Button icon="flash-outline" label={tr('admin.serverSettings.test')} size="sm" variant="secondary" loading={r === 'busy'} disabled={!i.url} onPress={() => void test(i)} />
                <Button icon="create-outline" label={tr('common.edit')} size="sm" variant="secondary" onPress={() => setEditing({ inst: i, isNew: false })} />
                <Button icon="trash-outline" accessibilityLabel={tr('admin.arrSettings.removeName', { name: i.name })} size="sm" variant="ghost" onPress={() => void remove(i)} />
              </Actions>
            </Card>
          );
        })
      )}
      <Button icon="add" label={tr('admin.arrSettings.addInstance')} variant="secondary" onPress={() => setEditing({ inst: blankArr('radarr', newId()), isNew: true })} style={{ alignSelf: 'flex-start' }} />

      <Card>
        <T weight="700">{tr('admin.arrSettings.instantLibraryUpdatesWebhook')}</T>
        <T variant="small" tone="muted">
          {tr('admin.arrSettings.whenAnArrApp')}
        </T>
        {hook.data ? (
          <T variant="small" selectable style={{ fontFamily: 'monospace' }}>
            {hookUrl}
          </T>
        ) : hook.error ? (
          <T variant="small" tone="danger">
            {hook.error.message}
          </T>
        ) : null}
        <Actions>
          <Button icon="share-outline" label={tr('app.admin.shareLink')} size="sm" variant="secondary" disabled={!hookUrl} onPress={() => void Share.share({ message: hookUrl }).catch(() => undefined)} />
          <Button icon="refresh" label={tr('admin.arrSettings.newUrl')} size="sm" variant="ghost" disabled={!hook.data} onPress={() => void regenerate()} />
        </Actions>
        {!publicUrl ? (
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {tr('admin.arrSettings.theArrAppsMust')}
          </T>
        ) : null}
        <T variant="small" tone="muted">
          {`1. ${tr('admin.arrSettings.inEachAppOpen')} ${tr('admin.arrSettings.settingsConnect')}${tr('admin.arrSettings.click')} + ${tr('admin.arrSettings.andChoose')} ${tr('admin.arrSettings.webhook')}.\n2. ${tr('admin.arrSettings.nameItVibePaste')} ${tr('admin.arrSettings.post')}${tr('admin.arrSettings.noUsernameOrPassword')}\n3. ${tr('admin.arrSettings.tickTheTriggersListed')} ${tr('admin.serverSettings.test')} ${tr('admin.arrSettings.itShowsUpUnder')} ${tr('settings.audio.save')}.`}
        </T>
        <T variant="small" tone="muted">
          {`${tr('admin.arrSettings.radarr')}: ${tr('admin.arrSettings.onFileImportOn')}\n${tr('admin.arrSettings.sonarr')}: ${tr('admin.arrSettings.onFileImportOn2')}\n${tr('admin.arrSettings.lidarr')}: ${tr('admin.arrSettings.onReleaseImportOn')}\n${tr('admin.arrSettings.readarr')}: ${tr('admin.arrSettings.onReleaseImportOn2')}`}
        </T>
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {`${tr('admin.arrSettings.ifAnAppSees')} ${tr('admin.arrSettings.pathMapping')} ${tr('admin.arrSettings.toThatInstanceE')} /movies → /media/Movies. ${tr('admin.arrSettings.bazarrNoWebhook')}`}
        </T>
      </Card>

      {editing ? (
        <InstanceSheet
          key={editing.inst.id}
          initial={editing.inst}
          isNew={editing.isNew}
          onClose={() => setEditing(null)}
          onSave={(inst) => {
            onChange(upsertById(value, inst));
            setEditing(null);
          }}
        />
      ) : null}
    </View>
  );
}

function InstanceSheet({ initial, isNew, onClose, onSave }: { initial: ArrInstance; isNew: boolean; onClose: () => void; onSave: (i: ArrInstance) => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [v, setV] = useState<ArrInstance>(initial);
  const [opts, setOpts] = useState<ArrOptions | null>(null);
  const [testing, setTesting] = useState(false);
  const set = (p: Partial<ArrInstance>) => setV((x) => ({ ...x, ...p }));
  const isMusic = v.kind === 'lidarr' || v.kind === 'readarr';
  const video = v.kind === 'radarr' || v.kind === 'sonarr';

  const test = async (cur: ArrInstance = v) => {
    setTesting(true);
    try {
      const r = await admin.arrTestInstance({ id: cur.id, kind: cur.kind, url: cur.url.trim(), apiKey: cur.apiKey.trim() });
      setOpts(r);
      if (!r.ok || cur.kind === 'bazarr') return;
      // Pick the first option of each list when the stored one is not offered (as the web admin does).
      const p: Partial<ArrInstance> = {};
      if (!r.qualityProfiles.some((q) => q.id === cur.qualityProfileId)) p.qualityProfileId = r.qualityProfiles[0]?.id ?? null;
      if (!r.rootFolders.some((f) => f.path === cur.rootFolderPath)) p.rootFolderPath = r.rootFolders[0]?.path ?? null;
      if (r.metadataProfiles?.length && !r.metadataProfiles.some((m) => m.id === cur.metadataProfileId)) p.metadataProfileId = r.metadataProfiles.find((m) => m.name !== 'None')?.id ?? r.metadataProfiles[0]!.id;
      if (r.languageProfiles?.length && !r.languageProfiles.some((m) => m.id === cur.languageProfileId)) p.languageProfileId = r.languageProfiles[0]!.id;
      if (Object.keys(p).length) set(p);
    } catch (e) {
      showError(e);
    } finally {
      setTesting(false);
    }
  };
  useEffect(() => {
    // Saved instances load their pickers straight away.
    if (!isNew && initial.url && initial.apiKey) void test(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const profiles = opts?.ok ? opts.qualityProfiles : v.qualityProfileId != null ? [{ id: v.qualityProfileId, name: tr('admin.arrSettings.profile', { qualityProfileId: v.qualityProfileId }) }] : [];
  const folders = opts?.ok ? opts.rootFolders : v.rootFolderPath ? [{ path: v.rootFolderPath, freeSpace: null }] : [];
  const metas = opts?.ok ? opts.metadataProfiles ?? [] : v.metadataProfileId != null ? [{ id: v.metadataProfileId, name: tr('admin.arrSettings.profile2', { metadataProfileId: v.metadataProfileId }) }] : [];
  const tags = opts?.ok ? opts.tags ?? [] : [];
  const langs = opts?.ok ? opts.languageProfiles ?? [] : [];
  const monitor = MONITOR()[v.kind];
  const maps = v.pathMappings ?? [];
  const setMap = (i: number, p: Partial<ArrPathMapping>) => set({ pathMappings: maps.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const sample = v.kind === 'radarr' ? 'movies' : v.kind === 'sonarr' ? 'tv' : v.kind === 'lidarr' ? 'music' : 'books';

  return (
    <Sheet visible onClose={onClose} title={isNew ? tr('admin.arrSettings.addArrInstance') : tr('settings.profiles.editNamed', { name: initial.name })}>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          {isNew ? (
            <SelectField<ArrKind>
              label={tr('admin.arrSettings.app')}
              value={v.kind}
              options={ARR_KINDS.map((k) => ({ value: k, label: `${ARR_NAME[k]} · ${KIND_WHAT()[k]}` }))}
              onChange={(kind) => {
                setOpts(null);
                set({ kind, name: v.name === ARR_NAME[v.kind] || !v.name ? ARR_NAME[kind] : v.name, is4k: false, monitor: undefined });
              }}
            />
          ) : null}
          <TextField label={tr('settings.profiles.name')} value={v.name} onChange={(name) => set({ name })} maxLength={80} autoCapitalize="words" />
          <TextField label="URL" hint={tr('admin.arrSettings.includeAnyUrlBase')} value={v.url} onChange={(url) => set({ url })} placeholder={`http://${v.kind}:${ARR_PORT[v.kind]}`} mono keyboardType="url" />
          <TextField
            label={tr('settings.security.apiKey')}
            hint={tr('admin.arrSettings.settingsGeneralSecurity', { value: ARR_NAME[v.kind], value2: v.apiKey === SECRET_MASK ? ` ${tr('admin.arrSettings.leaveAsIsTo')}` : '' })}
            value={v.apiKey}
            onChange={(apiKey) => set({ apiKey })}
            secure
            mono
          />
          <SwitchField label={tr('admin.branding.enabled')} value={v.enabled} onChange={(enabled) => set({ enabled })} />
          {video ? <SwitchField label={tr('admin.arrSettings.4kInstance')} hint={tr('admin.arrSettings.usedForAlsoRequest')} value={!!v.is4k} onChange={(is4k) => set({ is4k })} /> : null}
        </SettingSection>
        <View style={{ paddingHorizontal: 16, marginTop: -8, marginBottom: 12, gap: 6 }}>
          <Button
            icon="flash-outline"
            label={`${tr('admin.serverSettings.test')}${v.kind !== 'bazarr' ? ` ${tr('admin.arrSettings.loadOptions')}` : ''}`}
            variant="secondary"
            size="sm"
            loading={testing}
            disabled={!v.url.trim() || !v.apiKey.trim()}
            onPress={() => void test()}
            style={{ alignSelf: 'flex-start' }}
          />
          {opts ? (
            <T variant="small" tone={opts.ok ? 'success' : 'danger'}>
              {opts.message}
            </T>
          ) : null}
        </View>
        {v.kind !== 'bazarr' ? (
          <>
            <SettingSection>
              <SelectField<number | null>
                label={tr('web.requests.qualityProfile')}
                disabled={!profiles.length}
                value={v.qualityProfileId ?? null}
                options={[{ value: null, label: profiles.length ? tr('admin.arrSettings.firstProfile') : tr('admin.arrSettings.testTheConnectionFirst') }, ...profiles.map((q) => ({ value: q.id, label: q.name }))]}
                onChange={(qualityProfileId) => set({ qualityProfileId })}
              />
              <SelectField<string | null>
                label={tr('web.requests.rootFolder')}
                disabled={!folders.length}
                value={v.rootFolderPath ?? null}
                options={[
                  { value: null, label: folders.length ? tr('admin.arrSettings.firstRootFolder') : tr('admin.arrSettings.testTheConnectionFirst') },
                  ...folders.map((f) => ({ value: f.path, label: `${f.path}${f.freeSpace != null ? ` ${tr('admin.arrSettings.free', { value: formatBytes(f.freeSpace) })}` : ''}` })),
                ]}
                onChange={(rootFolderPath) => set({ rootFolderPath })}
              />
              {isMusic ? (
                <SelectField<number | null>
                  label={tr('admin.arrSettings.metadataProfile')}
                  disabled={!metas.length}
                  value={v.metadataProfileId ?? null}
                  options={[{ value: null, label: metas.length ? tr('item.default') : tr('admin.arrSettings.testTheConnectionFirst') }, ...metas.map((q) => ({ value: q.id, label: q.name }))]}
                  onChange={(metadataProfileId) => set({ metadataProfileId })}
                />
              ) : null}
              {langs.length ? (
                <SelectField<number | null>
                  label={tr('web.requests.languageProfile')}
                  hint={tr('admin.arrSettings.sonarrV3Only')}
                  value={v.languageProfileId ?? null}
                  options={langs.map((q) => ({ value: q.id, label: q.name }))}
                  onChange={(languageProfileId) => set({ languageProfileId })}
                />
              ) : null}
              {monitor ? (
                <SelectField<string | null>
                  label={tr('admin.arrSettings.monitorWhenAdding')}
                  hint={v.kind === 'sonarr' ? tr('admin.arrSettings.usedWhenAllSeasons') : undefined}
                  value={v.monitor ?? null}
                  options={[{ value: null, label: tr('admin.arrSettings.defaultValue', { value: monitor[0]!.label }) }, ...monitor]}
                  onChange={(m) => set({ monitor: m ?? undefined })}
                />
              ) : null}
              {tags.length ? (
                <MultiSelectField
                  label={tr('admin.arrSettings.tagsForAddedTitles')}
                  options={tags.map((x) => ({ value: String(x.id), label: x.label }))}
                  selected={(v.tags ?? []).map(String)}
                  onChange={(sel) => set({ tags: (sel ?? []).map(Number) })}
                />
              ) : null}
              {v.kind === 'sonarr' ? <SwitchField label={tr('admin.arrSettings.seasonFolders')} value={v.seasonFolders !== false} onChange={(seasonFolders) => set({ seasonFolders })} /> : null}
              <SwitchField label={tr('admin.arrSettings.searchOnAdd')} hint={tr('admin.arrSettings.askKindToStart', { kind: ARR_NAME[v.kind] })} value={v.searchOnAdd !== false} onChange={(searchOnAdd) => set({ searchOnAdd })} />
            </SettingSection>
            <SettingSection title={tr('admin.serverImport.pathMappings')}>
              {maps.map((m, i) => (
                <View key={i}>
                  <TextField label={tr('admin.arrSettings.kindPath', { kind: ARR_NAME[v.kind] })} value={m.remotePath} onChange={(remotePath) => setMap(i, { remotePath })} placeholder={`/${sample}`} mono />
                  <TextField label={tr('admin.arrSettings.vibePath')} value={m.localPath} onChange={(localPath) => setMap(i, { localPath })} placeholder="/media/..." mono />
                  <View style={{ paddingHorizontal: t.space.md, paddingVertical: 6 }}>
                    <Button icon="trash-outline" label={tr('admin.serverImport.removeMapping')} variant="ghost" size="sm" onPress={() => set({ pathMappings: maps.filter((_, j) => j !== i) })} style={{ alignSelf: 'flex-start' }} />
                  </View>
                </View>
              ))}
              <View style={{ paddingHorizontal: t.space.md, paddingVertical: 10, gap: 6 }}>
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {tr('admin.arrSettings.webhookPathMappingHint', { name: ARR_NAME[v.kind] })}
                </T>
                <Button icon="add" label={tr('admin.serverImport.addMapping')} variant="secondary" size="sm" onPress={() => set({ pathMappings: [...maps, { remotePath: '', localPath: '' }] })} style={{ alignSelf: 'flex-start' }} />
              </View>
            </SettingSection>
          </>
        ) : null}
      </View>
      <Actions>
        <Button label={tr('player.cancel')} variant="ghost" onPress={onClose} />
        <Button icon="checkmark" label={isNew ? tr('admin.guideAdmin.add') : tr('common.done')} disabled={!arrValid(v)} onPress={() => onSave(cleanArr(v))} />
      </Actions>
    </Sheet>
  );
}
