import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { ArtworkTarget, BuiltinProviderId, MetadataProviderId, MetadataProviderInfo, MetadataSettings, MetadataSettingsResponse, MetadataTestResult, MusicSettings, MusicSettingsResponse } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { isDirty } from '@/admin/form';
import { Actions, AdminPage, Badge, Badges, Card, Heading, Note, notify, NumberField, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { formatBytes } from '@/utils/format';
import { t as tr } from '@/i18n';
import { moveProvider, SECRET_MASK } from './defaults';
import { ExtLink } from './specs';

const TARGETS = (): { value: ArtworkTarget; label: string }[] => [
  { value: 'movie', label: tr('admin.branding.movies') },
  { value: 'show', label: tr('web.requests.shows') },
  { value: 'artist', label: tr('web.playRules.artists') },
  { value: 'album', label: tr('web.library.albums') },
  { value: 'audiobook', label: tr('web.search.audiobooks') },
];
const TYPE_LABEL = (): Record<string, string> => ({
  movie: tr('admin.branding.movies'),
  show: tr('web.requests.shows'),
  artist: tr('web.playRules.artists'),
  album: tr('web.library.albums'),
  audiobook: tr('web.search.audiobooks'),
  track: tr('settings.lyrics'),
});

/** Write-only key: a stored key comes back as "••••"; typing replaces it, Remove clears it. */
export function SecretKeyField({ label, hint, value, onChange }: { label: string; hint?: string; value: string | null; onChange: (v: string | null) => void }) {
  const t = useTheme();
  const stored = value === SECRET_MASK;
  return (
    <View>
      <TextField
        label={label}
        hint={hint}
        secure
        mono
        value={stored ? '' : value ?? ''}
        placeholder={stored ? tr('admin.metadataSettings.savedTypeToReplace') : tr('admin.remoteAccess.notSet')}
        onChange={(s) => onChange(s || (stored ? SECRET_MASK : null))}
      />
      {stored || value ? (
        <View style={{ paddingHorizontal: t.space.md, paddingBottom: 8, marginTop: -4 }}>
          <Button icon="close" label={tr('admin.metadataSettings.removeLabel', { label })} variant="ghost" size="sm" onPress={() => onChange(null)} style={{ alignSelf: 'flex-start' }} />
        </View>
      ) : null}
    </View>
  );
}

/** Server settings → Metadata: built-in providers (on/off, keys, priority, Test), artwork source, cache, and music identification. */
export function MetadataSettingsScreen({ title }: { title: string }) {
  const t = useTheme();
  const admin = useAdminApi();
  const mq = useQuery('admin:metadata', () => admin.metadataSettings(), { staleMs: 0 });
  const uq = useQuery('admin:music-settings', () => admin.musicSettings(), { staleMs: 0 });
  const [resp, setResp] = useState<MetadataSettingsResponse | null>(null);
  const [s, setS] = useState<MetadataSettings | null>(null);
  const [mresp, setMresp] = useState<MusicSettingsResponse | null>(null);
  const [m, setM] = useState<MusicSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<MetadataProviderId | null>(null);
  const [results, setResults] = useState<Partial<Record<MetadataProviderId, MetadataTestResult>>>({});
  const [refreshing, setRefreshing] = useState(false);

  const apply = (r: MetadataSettingsResponse) => {
    setResp(r);
    setS(r.settings);
  };
  const applyMusic = (r: MusicSettingsResponse) => {
    setMresp(r);
    setM(r.settings);
  };
  useEffect(() => {
    if (mq.data && (!resp || !isDirty(resp.settings, s))) apply(mq.data);
  }, [mq.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (uq.data && (!mresp || !isDirty(mresp.settings, m))) applyMusic(uq.data);
  }, [uq.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const mdDirty = !!resp && isDirty(resp.settings, s);
  const musicDirty = !!mresp && isDirty(mresp.settings, m);
  const dirty = mdDirty || musicDirty;

  const save = async (quiet = false): Promise<boolean> => {
    setSaving(true);
    try {
      if (mdDirty && s) apply(await admin.saveMetadataSettings(s));
      if (musicDirty && m) applyMusic(await admin.saveMusicSettings(m));
      if (!quiet) notify(tr('admin.metadataSettings.metadataSettingsSaved'));
      return true;
    } catch (e) {
      showError(e);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    if (resp) setS(resp.settings);
    if (mresp) setM(mresp.settings);
  };
  const test = async (id: MetadataProviderId) => {
    if (!s) return;
    setTesting(id);
    try {
      const cfg = id === 'tmdb' ? undefined : s.providers[id as BuiltinProviderId];
      const r = await admin.testMetadataProvider(id, cfg ? { apiKey: cfg.apiKey, pin: cfg.pin ?? null } : {});
      setResults((x) => ({ ...x, [id]: r }));
    } catch (e) {
      setResults((x) => ({ ...x, [id]: { ok: false, message: e instanceof Error ? e.message : String(e), ms: 0 } }));
    } finally {
      setTesting(null);
    }
  };
  const refreshAll = async () => {
    setRefreshing(true);
    try {
      if (mdDirty && !(await save(true))) return;
      await admin.runTask('refresh-metadata');
      notify(tr('admin.metadataSettings.refreshingAllMetadataFollow'));
    } catch (e) {
      showError(e);
    } finally {
      setRefreshing(false);
    }
  };
  const clearCache = async () => {
    if (!resp) return;
    try {
      await admin.clearMetadataCache();
      setResp({ ...resp, cache: { entries: 0, bytes: 0 } });
      notify(tr('admin.metadataSettings.metadataCacheCleared'));
    } catch (e) {
      showError(e);
    }
  };
  const identifyNow = async () => {
    try {
      await admin.identifyUntagged();
      notify(tr('admin.musicIdentification.identifyingUntaggedTracksIn'));
    } catch (e) {
      showError(e);
    }
  };

  const setP = (id: BuiltinProviderId, patch: Partial<MetadataSettings['providers'][BuiltinProviderId]>) => s && setS({ ...s, providers: { ...s.providers, [id]: { ...s.providers[id], ...patch } } });
  const ordered = resp && s ? s.order.map((id) => resp.providers.find((p) => p.id === id)).filter((p): p is MetadataProviderInfo => !!p) : [];
  const setA = (patch: Partial<MusicSettings['acoustid']>) => m && setM({ ...m, acoustid: { ...m.acoustid, ...patch } });
  const setH = (patch: Partial<MusicSettings['missingHide']>) => m && setM({ ...m, missingHide: { ...m.missingHide, ...patch } });

  return (
    <AdminPage
      title={title}
      loading={!s && !mq.error}
      error={!s ? mq.error : null}
      onRetry={() => void mq.refresh()}
      refreshing={mq.refreshing}
      onRefresh={() => {
        void mq.refresh();
        void uq.refresh();
      }}
      footer={<SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onDiscard={discard} />}
    >
      {s && resp ? (
        <>
          <Note>{`${tr('admin.metadataSettings.builtInProvidersFill')} ${tr('admin.metadataSettings.emptyUnlocked')} ${tr('admin.metadataSettings.fieldsInTheOrder')}`}</Note>
          <Button icon="refresh" label={tr('admin.metadataSettings.refreshAllMetadata')} variant="secondary" size="sm" loading={refreshing} onPress={() => void refreshAll()} style={{ alignSelf: 'flex-start' }} />
          <Heading>{`${tr('admin.subtitleSettings.providers')} ${tr('admin.metadataSettings.priorityOrderHighestFirst')}`}</Heading>
          {ordered.map((p, i) => {
            const isTmdb = p.id === 'tmdb';
            const cfg = isTmdb ? null : s.providers[p.id as BuiltinProviderId];
            const enabled = isTmdb ? p.enabled : !!cfg?.enabled;
            const needsKey = p.key === 'required' && !isTmdb && !cfg?.apiKey;
            const res = results[p.id];
            return (
              <Card key={p.id} style={{ opacity: enabled ? 1 : 0.75 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <T weight="700" tone="muted">
                    {i + 1}
                  </T>
                  <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
                    {p.name}
                  </T>
                  <Button icon="chevron-up" variant="ghost" size="sm" accessibilityLabel={tr('nav.moveUp', { name: p.name })} disabled={isTmdb || i <= 1} onPress={() => setS({ ...s, order: moveProvider(s.order, p.id, -1) })} />
                  <Button icon="chevron-down" variant="ghost" size="sm" accessibilityLabel={tr('nav.moveDown', { name: p.name })} disabled={isTmdb || i === ordered.length - 1} onPress={() => setS({ ...s, order: moveProvider(s.order, p.id, 1) })} />
                </View>
                <Badges>
                  {p.key === 'none' ? <Badge label={tr('admin.metadataSettings.noKey')} tone="success" /> : p.key === 'optional' ? <Badge label={tr('admin.metadataSettings.optionalKey')} /> : <Badge label={tr('settings.security.apiKey')} tone="primary" />}
                  {p.types
                    .filter((x) => TYPE_LABEL()[x] && x !== 'season' && x !== 'episode')
                    .map((x) => (
                      <Badge key={x} label={TYPE_LABEL()[x]!} />
                    ))}
                  {enabled ? p.ready ? <Badge icon="checkmark" label={tr('admin.invites.active')} tone="success" /> : needsKey ? <Badge label={tr('admin.metadataSettings.needsAKey')} tone="warning" /> : null : null}
                </Badges>
                <T variant="small" tone="muted">
                  {p.description}
                </T>
                {isTmdb ? (
                  <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                    {tr('admin.metadataSettings.keyOnTheGeneral')}
                  </T>
                ) : (
                  <View style={{ marginHorizontal: -t.space.md }}>
                    <SwitchField label={tr('admin.metadataSettings.enableName', { name: p.name })} value={!!cfg?.enabled} onChange={(v) => setP(p.id as BuiltinProviderId, { enabled: v })} />
                    {p.key !== 'none' && cfg ? (
                      <>
                        <SecretKeyField label={p.key === 'optional' ? tr('admin.metadataSettings.apiKeyOptional') : tr('settings.security.apiKey')} value={cfg.apiKey} onChange={(v) => setP(p.id as BuiltinProviderId, { apiKey: v })} />
                        {p.pin ? <SecretKeyField label={tr('admin.metadataSettings.subscriberPinOptional')} hint={tr('admin.metadataSettings.onlyForThetvdbSubscriber')} value={cfg.pin ?? null} onChange={(v) => setP(p.id as BuiltinProviderId, { pin: v })} /> : null}
                      </>
                    ) : null}
                  </View>
                )}
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {`${p.cost} ${p.rateLimit}`}
                  {p.missing != null && p.missingLabel ? ` · ${p.missing.toLocaleString()} ${p.missingLabel}` : ''}
                </T>
                {res ? (
                  <T variant="small" tone={res.ok ? 'success' : 'danger'}>
                    {res.message}
                    {res.ms ? ` (${res.ms} ms)` : ''}
                  </T>
                ) : null}
                <Actions>
                  <Button icon="flash-outline" label={tr('admin.serverSettings.test')} size="sm" variant="secondary" loading={testing === p.id} onPress={() => void test(p.id)} />
                  {!isTmdb && p.key !== 'none' && p.keyUrl ? <ExtLink url={p.keyUrl} label={tr('admin.metadataSettings.getAKey')} /> : null}
                </Actions>
              </Card>
            );
          })}

          <SettingSection title={tr('admin.metadataSettings.preferredArtworkSource')}>
            {TARGETS().map((x) => (
              <SelectField<string>
                key={x.value}
                label={x.label}
                value={s.artwork[x.value]}
                options={[
                  { value: 'auto', label: tr('settings.automatic') },
                  ...resp.providers.filter((p) => p.artwork.includes(x.value)).map((p) => ({ value: p.id, label: `${p.name}${p.ready ? '' : ` ${tr('admin.metadataSettings.notActive')}`}` })),
                ]}
                onChange={(v) => setS({ ...s, artwork: { ...s.artwork, [x.value]: v as MetadataProviderId | 'auto' } })}
              />
            ))}
          </SettingSection>
          <Note style={{ marginTop: -8 }}>{tr('admin.metadataSettings.automaticKeepsLocalAnd')}</Note>

          <SettingSection title={tr('admin.metadataSettings.cache')}>
            <NumberField label={tr('admin.metadataSettings.keepProviderResponsesFor')} hint={tr('admin.metadataSettings.0TurnsTheCache')} value={s.cacheTtlHours} rules={{ min: 0, max: 2160, integer: true }} onChange={(n) => setS({ ...s, cacheTtlHours: Math.max(0, n ?? 0) })} />
          </SettingSection>
          <Actions style={{ marginTop: -8 }}>
            <T variant="small" tone="muted">
              {`${resp.cache.entries.toLocaleString()} ${tr('admin.metadataSettings.cachedResponses')} ${formatBytes(resp.cache.bytes)}`}
            </T>
            <Button icon="trash-outline" label={tr('admin.metadataSettings.clearCache')} size="sm" variant="ghost" disabled={!resp.cache.entries} onPress={() => void clearCache()} />
          </Actions>

          <Heading>{tr('admin.musicIdentification.musicIdentification')}</Heading>
          {m && mresp ? (
            <>
              <Note>{`${tr('admin.musicIdentification.musicbrainzIdsInYour')} ${tr('admin.musicIdentification.musicbrainzPicard')}${tr('admin.musicIdentification.areUsedDirectlyFor')} ${tr('admin.musicIdentification.acoustid')}. ${tr('admin.musicIdentification.savedInVibeOnly')}`}</Note>
              <Badges>
                <Badge label={mresp.fingerprinter.available ? mresp.fingerprinter.detail : tr('admin.musicIdentification.noFingerprinter')} tone={mresp.fingerprinter.available ? 'success' : 'warning'} />
                {mresp.untagged > 0 ? <Badge label={tr('admin.musicIdentification.untaggedTracks', { count: mresp.untagged, value: mresp.untagged.toLocaleString() })} /> : null}
              </Badges>
              {!mresp.fingerprinter.available ? <Note tone="warning">{`${mresp.fingerprinter.detail}. ${tr('admin.musicIdentification.dockerIncludesIt')}`}</Note> : null}
              <SettingSection title={tr('admin.musicIdentification.acoustid')}>
                <SecretKeyField label={tr('admin.musicIdentification.applicationApiKey')} hint={`${tr('admin.musicIdentification.freeSignInAt')} acoustid.org/new-application ${tr('admin.musicIdentification.andCopyItsApi')}`} value={m.acoustid.apiKey} onChange={(apiKey) => setA({ apiKey })} />
                <SwitchField label={tr('admin.musicIdentification.identifyUntaggedTracksAutomatically')} hint={tr('admin.musicIdentification.afterEachMusicScan')} value={m.acoustid.autoIdentify} onChange={(autoIdentify) => setA({ autoIdentify })} />
                <NumberField label={tr('admin.musicIdentification.applyMatchesAutomaticallyFrom')} hint={tr('admin.musicIdentification.0AlwaysAskFix')} value={m.acoustid.autoApplyScore} rules={{ min: 0, max: 1 }} onChange={(n) => setA({ autoApplyScore: Math.max(0, Math.min(1, n ?? 0)) })} />
              </SettingSection>
              <Actions style={{ marginTop: -8 }}>
                <Button icon="musical-notes-outline" label={tr('admin.musicIdentification.identifyUntaggedTracksNow')} size="sm" variant="secondary" disabled={!mresp.fingerprinter.available || !m.acoustid.apiKey || musicDirty} onPress={() => void identifyNow()} />
                <ExtLink url="https://acoustid.org/new-application" label={tr('admin.musicIdentification.registerAnApplication')} />
              </Actions>
              <SettingSection title={tr('admin.musicIdentification.missingFromYourLibrary')}>
                <SwitchField label={tr('admin.musicIdentification.singles')} value={m.missingHide.singles} onChange={(singles) => setH({ singles })} />
                <SwitchField label={tr('admin.musicIdentification.eps')} value={m.missingHide.eps} onChange={(eps) => setH({ eps })} />
                <SwitchField label={tr('admin.musicIdentification.compilations')} value={m.missingHide.compilations} onChange={(compilations) => setH({ compilations })} />
                <SwitchField label={tr('admin.musicIdentification.liveAlbums')} value={m.missingHide.live} onChange={(live) => setH({ live })} />
                <SwitchField label={tr('admin.musicIdentification.soundtracksRemixesDemosAnd')} value={m.missingHide.other} onChange={(other) => setH({ other })} />
              </SettingSection>
              <Note style={{ marginTop: -8 }}>{tr('admin.musicIdentification.releaseGroupsFromMusicbrainz')}</Note>
            </>
          ) : uq.error ? (
            <Note tone="danger">{uq.error.message}</Note>
          ) : null}
        </>
      ) : null}
    </AdminPage>
  );
}
