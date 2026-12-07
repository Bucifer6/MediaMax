import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { DiscoveredTuner, LiveSource, LiveSourceOptions, TestSourceResponse } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { hasLogin, isTuner, sourceDraft, sourcePayload, type SourceDraft } from '@/admin/liveTv';
import { accountExpiry, accountStatusLabel, SOURCE_TYPES, SOURCE_URL_PLACEHOLDER, sourceTypeInfo, sourceUrlLabel } from '@/admin/liveTvLabels';
import { AdminPage, Badge, Badges, MultiSelectField, Note, notify, NumberField, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

const FRITZ_LISTS = () => [
  { value: 'tvhd', label: tr('web.sourceForm.tvHd') },
  { value: 'tvsd', label: tr('web.sourceForm.tvSd') },
  { value: 'radio', label: tr('web.sourceForm.radio') },
];

/** Find SAT>IP servers / HDHomeRun tuners on the server's network and fill in the address. */
function Discover({ kind, onPick }: { kind: 'satip' | 'hdhomerun'; onPick: (d: DiscoveredTuner) => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<DiscoveredTuner[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    setErr(null);
  }, [kind]);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setFound((await admin.discoverTuners()).filter((d) => d.kind === kind));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: t.space.sm }}>
      <Button
        icon="search"
        label={`${tr('web.sourceForm.find')} ${kind === 'satip' ? tr('web.sourceForm.satIpServers') : tr('web.sourceForm.hdhomerunTuners')} ${tr('web.sourceForm.onTheNetwork')}`}
        size="sm"
        variant="secondary"
        loading={busy}
        onPress={() => void run()}
      />
      {err ? <Note tone="warning">{err}</Note> : null}
      {found && !found.length ? <Note>{tr('web.sourceForm.nothingFoundDiscoveryNeeds')}</Note> : null}
      {found?.map((d) => (
        <Focusable
          key={(d.deviceId ?? '') + d.address}
          onPress={() => onPick(d)}
          accessibilityRole="button"
          accessibilityLabel={d.name}
          style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}
        >
          <Icon name={kind === 'satip' ? 'globe-outline' : 'radio-outline'} size={18} color={t.colors.primary} />
          <View style={{ flex: 1 }}>
            <T weight="600">{d.name}</T>
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {d.address.replace(/^https?:\/\//, '')}
              {d.tunerCount ? ` ${tr('web.sourceForm.tuners', { tunerCount: d.tunerCount })}` : ''}
              {d.capabilities ? ` · ${d.capabilities}` : ''}
            </T>
          </View>
        </Focusable>
      ))}
    </View>
  );
}

function TestResult({ test }: { test: TestSourceResponse }) {
  const parts = [
    test.liveCount != null ? tr('app.admin.liveChannelsCount', { count: test.liveCount }) : null,
    test.tunerCount != null ? tr('admin.liveSources.tunerCount', { count: test.tunerCount }) : null,
    test.vodCount != null ? tr('app.admin.vodMoviesCount', { count: test.vodCount }) : null,
    test.seriesCount != null ? tr('app.admin.seriesCount', { count: test.seriesCount }) : null,
  ].filter(Boolean);
  const exp = test.accountInfo ? accountExpiry(test.accountInfo) : null;
  return (
    <Note tone={test.ok ? 'success' : 'danger'}>
      {[
        test.ok ? tr('web.sourceForm.connectionSuccessful') : tr('web.sourceForm.connectionFailed'),
        test.message,
        test.ok && parts.length ? parts.join(' · ') : null,
        test.deviceInfo?.tuners.length ? test.deviceInfo.tuners.join(' · ') : null,
        ...(test.warnings ?? []),
        test.accountInfo ? `${accountStatusLabel(test.accountInfo.status)} · ${tr('web.sourceForm.connections', { value: test.accountInfo.activeConnections, max: test.accountInfo.maxConnections })} · ${exp!.text}` : null,
      ]
        .filter(Boolean)
        .join('\n')}
    </Note>
  );
}

/** Add a live TV source (`new`) or edit one: type, address, login, tuner options, guide URL, test, save. */
export default function AdminLiveSourceEdit() {
  const t = useTheme();
  const admin = useAdminApi();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const q = useQuery(isNew ? null : 'admin:livetv:sources', () => admin.liveSources(), { staleMs: 0 });
  const initial: LiveSource | undefined = q.data?.find((s) => s.id === id);
  const [f, setF] = useState<SourceDraft>(sourceDraft());
  const [opts, setOpts] = useState<LiveSourceOptions>({});
  const [loaded, setLoaded] = useState(isNew);
  const [test, setTest] = useState<TestSourceResponse | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!loaded && initial) {
      setF(sourceDraft(initial));
      setOpts(initial.options ?? {});
      setLoaded(true);
    }
  }, [initial, loaded]);
  const set = <K extends keyof SourceDraft>(k: K, v: SourceDraft[K]) => setF((x) => ({ ...x, [k]: v }));
  const setOpt = <K extends keyof LiveSourceOptions>(k: K, v: LiveSourceOptions[K]) => setOpts((x) => ({ ...x, [k]: v }));
  const tuner = isTuner(f.type);
  const info = sourceTypeInfo(f.type);
  const payload = () => sourcePayload(f, opts, !!initial, info.label);

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const r = await admin.testLiveSource({ ...payload(), ...(initial ? { sourceId: initial.id } : {}) });
      setTest(r);
      if (r.ok && f.type === 'tvheadend' && r.profiles?.length && !opts.profile) setOpt('profile', r.profiles.includes('pass') ? 'pass' : r.profiles[0]);
    } catch (e) {
      setTest({ ok: false, message: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };
  const save = async () => {
    if (!f.url.trim()) return;
    setBusy(true);
    try {
      if (initial) await admin.updateLiveSource(initial.id, payload());
      else await admin.createLiveSource(payload());
      invalidate('admin:livetv');
      notify(initial ? tr('web.sourceForm.sourceUpdated') : tr('web.sourceForm.sourceAddedImportingChannels'));
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const pickDevice = (d: DiscoveredTuner) => {
    setF((x) => ({ ...x, url: d.address, name: x.name || d.name }));
    if (d.kind === 'satip') setOpts((x) => ({ ...x, descriptionUrl: d.descriptionUrl, satipMode: d.isFritzBox ? 'fritzbox' : (x.satipMode ?? 'm3u') }));
  };

  const bouquets = test?.bouquets ?? [];
  const selectedBouquets = opts.bouquets ?? [];
  const fritzLists = opts.fritzLists?.length ? opts.fritzLists : ['tvhd', 'tvsd'];
  const satipMode = opts.satipMode ?? 'm3u';
  const epgHint =
    f.type === 'xtream' ? tr('web.sourceForm.optionalDefaultsToThe') : f.type === 'tvheadend' || f.type === 'enigma2' ? tr('web.sourceForm.optionalTheDevicesOwn') : f.type === 'satip' ? tr(STORE_BUILD ? 'web.sourceForm.optionalOrAddAnXmltv' : 'web.sourceForm.optionalOrAddAn') : tr('web.sourceForm.optional');

  return (
    <AdminPage
      title={isNew ? tr('admin.liveSources.addLiveTvSource') : tr('admin.guideAdmin.edit', { value: initial?.name ?? '' })}
      loading={!isNew && !initial && !q.error}
      error={!isNew && !initial ? q.error : null}
      onRetry={() => void q.refresh()}
      footer={
        <View style={{ flexDirection: 'row', gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }}>
          <Button icon="flash-outline" label={tr('admin.serverImport.testConnection')} variant="secondary" loading={testing} disabled={!f.url.trim()} onPress={() => void runTest()} style={{ flex: 1 }} />
          <Button label={initial ? tr('settings.audio.save') : tr('web.sourceForm.addSource')} loading={busy} disabled={!f.url.trim()} onPress={() => void save()} style={{ flex: 1 }} />
        </View>
      }
    >
      {isNew ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          {SOURCE_TYPES().map((x) => (
            <Focusable
              key={x.value}
              onPress={() => {
                set('type', x.value);
                setTest(null);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: f.type === x.value }}
              accessibilityLabel={x.label}
              accessibilityHint={x.hint}
              style={{ flexBasis: '30%', flexGrow: 1, alignItems: 'center', gap: 4, padding: t.space.sm, borderRadius: t.radius, borderWidth: 2, borderColor: f.type === x.value ? t.colors.primary : 'transparent', backgroundColor: t.colors.surface }}
            >
              <Icon name={x.icon} size={24} color={f.type === x.value ? t.colors.primary : t.colors.textMuted} />
              <T variant="small" weight="600" style={{ textAlign: 'center' }}>
                {x.label}
              </T>
              <T variant="caption" tone="muted" style={{ textAlign: 'center', fontWeight: '400' }} numberOfLines={2}>
                {x.hint}
              </T>
            </Focusable>
          ))}
        </View>
      ) : null}
      {f.type === 'satip' || f.type === 'hdhomerun' ? <Discover kind={f.type} onPick={pickDevice} /> : null}

      <SettingSection>
        <TextField label={tr('settings.profiles.name')} value={f.name} onChange={(v) => set('name', v)} placeholder={tuner || STORE_BUILD ? info.label : tr('web.sourceForm.myIptv')} autoCapitalize="words" />
        <TextField
          label={sourceUrlLabel(f.type)}
          hint={f.type === 'enigma2' ? tr('web.sourceForm.openwebifAddressStreamsCome') : f.type === 'satip' ? tr('web.sourceForm.ipAddressOfThe') : undefined}
          value={f.url}
          onChange={(v) => set('url', v)}
          placeholder={SOURCE_URL_PLACEHOLDER[f.type]}
          keyboardType="url"
          mono
        />
        {hasLogin(f.type) ? (
          <>
            <TextField label={tr('settings.security.username')} hint={f.type === 'xtream' ? undefined : tr('web.sourceForm.optionalOnlyIfThe')} value={f.username} onChange={(v) => set('username', v)} />
            <TextField
              label={tr('settings.password')}
              hint={initial?.password ? tr('web.sourceForm.leaveBlankToKeep') : undefined}
              value={f.password}
              onChange={(v) => set('password', v)}
              placeholder={initial?.password ? '••••' : ''}
              secure
            />
          </>
        ) : null}
      </SettingSection>

      {f.type === 'tvheadend' ? (
        <SettingSection>
          {test?.profiles?.length ? (
            <SelectField label={tr('web.sourceForm.streamProfile')} hint={tr('web.sourceForm.passSendsTheUntouched')} value={opts.profile ?? 'pass'} options={test.profiles.map((p) => ({ value: p, label: p }))} onChange={(v) => setOpt('profile', v)} />
          ) : (
            <TextField label={tr('web.sourceForm.streamProfile')} hint={tr('web.sourceForm.passSendsTheUntouched')} value={opts.profile ?? ''} onChange={(v) => setOpt('profile', v)} placeholder="pass" />
          )}
          <SelectField
            label={tr('web.sourceForm.authentication')}
            value={opts.authType ?? 'auto'}
            options={[
              { value: 'auto', label: tr('web.sourceForm.automaticDigestOrPlain') },
              { value: 'digest', label: tr('web.sourceForm.digest') },
              { value: 'basic', label: tr('web.sourceForm.plainBasic') },
            ]}
            onChange={(v) => setOpt('authType', v)}
          />
        </SettingSection>
      ) : null}

      {f.type === 'satip' ? (
        <SettingSection>
          <SelectField
            label={tr('web.sourceForm.channelList')}
            value={satipMode}
            options={[
              { value: 'fritzbox', label: tr('web.sourceForm.fritzBoxBuiltIn') },
              { value: 'm3u', label: tr('web.sourceForm.m3uWithSatGt') },
            ]}
            onChange={(v) => setOpt('satipMode', v)}
          />
          {satipMode === 'fritzbox' ? (
            <MultiSelectField label={tr('web.sourceForm.fritzBoxLists')} hint={tr('web.sourceForm.runTheCableChannel')} options={FRITZ_LISTS()} selected={fritzLists} onChange={(v) => setOpt('fritzLists', v ?? [])} />
          ) : (
            <TextField label={tr('web.sourceForm.channelListUrl')} hint={tr('web.sourceForm.channelListUrlHint')} value={opts.playlistUrl ?? ''} onChange={(v) => setOpt('playlistUrl', v)} placeholder="https://…/astra19.2.m3u" keyboardType="url" mono />
          )}
          <SelectField
            label={tr('web.sourceForm.rtspTransport')}
            hint={tr('web.sourceForm.fritzBoxOnlyStreams')}
            value={opts.rtspTransport ?? null}
            options={[
              { value: null, label: tr('settings.automatic') },
              { value: 'tcp', label: tr('web.sourceForm.tcpInterleaved') },
              { value: 'udp', label: tr('web.sourceForm.udp') },
            ]}
            onChange={(v) => setOpt('rtspTransport', v)}
          />
          <TextField label={tr('web.sourceForm.deviceDescriptionUrl')} hint={tr('web.sourceForm.filledInByDiscovery')} value={opts.descriptionUrl ?? ''} onChange={(v) => setOpt('descriptionUrl', v)} placeholder="http://192.168.178.1:49000/satipdesc.xml" keyboardType="url" mono />
        </SettingSection>
      ) : null}

      {f.type === 'enigma2' ? (
        <SettingSection>
          {bouquets.length ? (
            <MultiSelectField
              label={tr('web.sourceForm.bouquets')}
              hint={tr('web.sourceForm.channelsOfTheTicked')}
              options={bouquets.map((b) => ({ value: b.ref, label: b.name }))}
              selected={selectedBouquets}
              onChange={(v) => setOpt('bouquets', v ?? [])}
            />
          ) : (
            <View style={{ padding: t.space.md, gap: 2 }}>
              <T weight="600">{tr('web.sourceForm.bouquets')}</T>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {selectedBouquets.length ? tr('web.sourceForm.bouquetSSelected', { selectedBouquets: selectedBouquets.length }) : tr('web.sourceForm.firstBouquet')} · {tr('web.sourceForm.testTheConnectionTo')}
              </T>
            </View>
          )}
          <NumberField
            label={tr('web.sourceForm.streamingPort')}
            value={opts.useTranscoding ? opts.transcodePort : opts.streamPort}
            placeholder={opts.useTranscoding ? '8002' : '8001'}
            rules={{ min: 1, max: 65535, integer: true, nullable: true }}
            onChange={(v) => setOpt(opts.useTranscoding ? 'transcodePort' : 'streamPort', v)}
          />
          <NumberField label={tr('web.sourceForm.guideDays')} value={opts.guideDays} placeholder="7" rules={{ min: 1, max: 14, integer: true, nullable: true }} onChange={(v) => setOpt('guideDays', v)} />
          <SwitchField label={tr('web.sourceForm.streamAuthentication')} hint={tr('web.sourceForm.turnOnWhenOpenwebifs')} value={!!opts.streamAuth} onChange={(v) => setOpt('streamAuth', v)} />
          <SwitchField label={tr('web.sourceForm.useTheReceiversTranscoding')} hint={tr('web.sourceForm.boxesWithAHardware')} value={!!opts.useTranscoding} onChange={(v) => setOpt('useTranscoding', v)} />
        </SettingSection>
      ) : null}

      <SettingSection>
        {tuner ? (
          <NumberField
            label={tr('admin.users.maxSimultaneousStreams')}
            hint={tr('web.sourceForm.defaultTheNumberOf')}
            value={opts.maxStreams}
            placeholder={test?.tunerCount ? String(test.tunerCount) : initial?.tunerCount ? String(initial.tunerCount) : tr('player.auto')}
            rules={{ min: 1, max: 64, integer: true, nullable: true }}
            onChange={(v) => setOpt('maxStreams', v)}
          />
        ) : null}
        {f.type !== 'hdhomerun' ? <TextField label={tr('web.sourceForm.epgXmltvUrl')} hint={epgHint} value={f.epgUrl} onChange={(v) => set('epgUrl', v)} placeholder="https://…/epg.xml.gz" keyboardType="url" mono multiline /> : null}
        <TextField label={tr('web.sourceForm.userAgentOverride')} value={f.userAgent} onChange={(v) => set('userAgent', v)} placeholder={tr('item.default')} />
        <NumberField label={tr('admin.guideAdmin.refreshEveryHours')} value={f.refreshIntervalHours} rules={{ min: 1, max: 168, integer: true }} onChange={(v) => set('refreshIntervalHours', v ?? 12)} />
      </SettingSection>

      <SettingSection>
        {f.type === 'xtream' ? <SwitchField label={tr('web.sourceForm.importVodMovies')} hint={tr('web.sourceForm.createsABrowsableMovie')} value={f.importVod} onChange={(v) => set('importVod', v)} /> : null}
        {f.type === 'xtream' ? <SwitchField label={tr('web.sourceForm.importSeries')} hint={tr('web.sourceForm.createsABrowsableTv')} value={f.importSeries} onChange={(v) => set('importSeries', v)} /> : null}
        {!tuner ? <SwitchField label={tr('web.sourceForm.restreamThroughVibe')} hint={tr('web.sourceForm.hidesProviderCredentialsEnables')} value={f.proxyStreams} onChange={(v) => set('proxyStreams', v)} /> : null}
        <SwitchField label={tr('admin.branding.enabled')} value={f.enabled} onChange={(v) => set('enabled', v)} />
      </SettingSection>

      {test ? <TestResult test={test} /> : null}
      {initial?.accountInfo && !test ? (
        <Badges>
          <Badge label={accountStatusLabel(initial.accountInfo.status)} tone={initial.accountInfo.status.toLowerCase() === 'active' ? 'success' : 'warning'} />
          <Badge icon="calendar-outline" label={accountExpiry(initial.accountInfo).text} />
        </Badges>
      ) : null}
    </AdminPage>
  );
}
