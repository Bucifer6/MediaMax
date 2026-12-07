import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import type { EpgSource, EpgSourceConfig } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon, type IconName } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { AdminPage, Badge, MultiSelectField, Note, notify, NumberField, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

type FormKind = 'xmltv' | 'preset' | 'schedulesdirect' | 'hdhomerun';

const KINDS = (): { k: FormKind; label: string; icon: IconName; hint: string }[] => [
  { k: 'xmltv', label: tr('admin.guideAdmin.xmltv'), icon: 'list-outline', hint: tr('admin.guideAdmin.anyXmltvUrlOr') },
  // Store builds leave out IPTV wording and the paid-service pitch (see src/storeBuild.ts).
  { k: 'preset', label: tr('admin.guideAdmin.freeCommunityGuide'), icon: 'globe-outline', hint: STORE_BUILD ? tr('admin.guideAdmin.communityGuidesByCountry') : tr('admin.guideAdmin.epgshare01IptvOrgAnd') },
  { k: 'schedulesdirect', label: tr('admin.guideAdmin.schedulesDirect'), icon: 'calendar-outline', hint: STORE_BUILD ? tr('admin.guideAdmin.accurateUsCanadaAnd') : tr('admin.guideAdmin.paidAccurateUsCanada') },
  { k: 'hdhomerun', label: tr('admin.guideAdmin.hdhomerun'), icon: 'radio-outline', hint: tr('admin.guideAdmin.freeForHdhomerunOwners') },
];

/** Add a guide source (`new`) or edit one: XMLTV URL/file, a free community guide, Schedules Direct or HDHomeRun. */
export default function AdminGuideSourceEdit() {
  const t = useTheme();
  const admin = useAdminApi();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const sources = useQuery(isNew ? null : 'admin:livetv:epg', () => admin.epgSources(), { staleMs: 0 });
  const live = useQuery('admin:livetv:sources', () => admin.liveSources().catch(() => []));
  const presets = useQuery('admin:livetv:epg-presets', () => admin.epgPresets(), { staleMs: 3600_000 });
  const initial: EpgSource | undefined = sources.data?.find((s) => s.id === id);
  const liveSources = live.data ?? [];
  const hdhrSources = liveSources.filter((l) => l.type === 'hdhomerun');

  const [kind, setKind] = useState<FormKind>('xmltv');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [filePath, setFilePath] = useState('');
  const [useFile, setUseFile] = useState(false);
  const [timezone, setTimezone] = useState('');
  const [country, setCountry] = useState<string | null>(null);
  const [preset, setPreset] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [days, setDays] = useState(7);
  const [artwork, setArtwork] = useState(false);
  const [liveSourceId, setLiveSourceId] = useState<string | null>(null);
  const [deviceUrl, setDeviceUrl] = useState('');
  const [priority, setPriority] = useState(50);
  const [hours, setHours] = useState(12);
  const [scope, setScope] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loaded) return;
    if (initial) {
      const c = initial.config;
      setKind(c.preset ? 'preset' : (initial.kind as FormKind));
      setName(initial.name);
      setUrl(c.url ?? '');
      setFilePath(c.path ?? '');
      setUseFile(!!c.path);
      setTimezone(c.timezone ?? '');
      setPreset(c.preset ?? '');
      setUsername(c.username ?? '');
      setDays(c.days ?? 7);
      setArtwork(!!c.artwork);
      setLiveSourceId(c.liveSourceId ?? null);
      setDeviceUrl(c.deviceUrl ?? '');
      setPriority(initial.priority);
      setHours(initial.refreshIntervalHours);
      setScope(initial.liveSourceIds);
      setLoaded(true);
    } else if (isNew && live.data) {
      setLiveSourceId(hdhrSources[0]?.id ?? null);
      setLoaded(true);
    }
  }, [initial, isNew, live.data, loaded, hdhrSources]);

  // Store builds don't list the iptv-org guides, other than the one an existing source already uses.
  const savedPreset = initial?.config.preset;
  const offeredPresets = useMemo(() => (presets.data ?? []).filter((p) => !STORE_BUILD || p.provider !== 'iptv-org' || p.id === savedPreset), [presets.data, savedPreset]);
  const countries = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of offeredPresets) m.set(p.country, p.countryName);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [offeredPresets]);
  const shownPresets = offeredPresets.filter((p) => !country || p.country === country);

  const save = async () => {
    setBusy(true);
    try {
      const apiKind = kind === 'preset' ? 'xmltv' : kind;
      const config: EpgSourceConfig =
        kind === 'xmltv'
          ? { url: useFile ? null : url.trim(), path: useFile ? filePath.trim() : null, timezone: timezone.trim() || null, preset: null }
          : kind === 'preset'
            ? { preset, timezone: timezone.trim() || null, url: (presets.data ?? []).find((p) => p.id === preset)?.url ?? null }
            : kind === 'schedulesdirect'
              ? { username: username.trim(), ...(password ? { password } : {}), days, artwork }
              : { liveSourceId: liveSourceId || null, deviceUrl: liveSourceId ? null : deviceUrl.trim(), days: Math.min(days, 14) };
      const fallback = kind === 'hdhomerun' ? tr('admin.guideAdmin.hdhomerunGuide') : kind === 'schedulesdirect' ? tr('admin.guideAdmin.schedulesDirect') : tr('admin.guideAdmin.xmltvGuide');
      const body = { name: name.trim() || fallback, config, priority, refreshIntervalHours: hours, liveSourceIds: scope };
      const s = initial ? await admin.updateEpgSource(initial.id, body) : await admin.createEpgSource({ ...body, kind: apiKind });
      invalidate('admin:livetv:epg');
      notify(initial ? tr('admin.guideAdmin.guideSaved') : tr('admin.guideAdmin.guideAddedLoadingIt'));
      if (s.kind === 'schedulesdirect' && !s.config.lineups?.length) router.replace(`/admin/guide/lineups/${s.id}` as never);
      else router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminPage
      title={isNew ? tr('admin.guideAdmin.addGuideSource') : tr('admin.guideAdmin.edit', { value: initial?.name ?? '' })}
      loading={!isNew && !initial && !sources.error}
      error={!isNew && !initial ? sources.error : null}
      onRetry={() => void sources.refresh()}
      footer={
        <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }}>
          <Button label={initial ? tr('settings.audio.save') : tr('admin.guideAdmin.addGuide')} onPress={() => void save()} loading={busy} disabled={kind === 'preset' && !preset} block />
        </View>
      }
    >
      {isNew ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={tr('admin.guideAdmin.guideType')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          {KINDS().map((k) => (
            <Focusable
              key={k.k}
              onPress={() => setKind(k.k)}
              accessibilityRole="radio"
              accessibilityState={{ checked: kind === k.k }}
              accessibilityLabel={k.label}
              accessibilityHint={k.hint}
              style={{ flexBasis: '45%', flexGrow: 1, gap: 4, padding: t.space.sm, borderRadius: t.radius, borderWidth: 2, borderColor: kind === k.k ? t.colors.primary : 'transparent', backgroundColor: t.colors.surface }}
            >
              <Icon name={k.icon} size={22} color={kind === k.k ? t.colors.primary : t.colors.textMuted} />
              <T variant="small" weight="700">
                {k.label}
              </T>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }} numberOfLines={3}>
                {k.hint}
              </T>
            </Focusable>
          ))}
        </View>
      ) : null}

      <SettingSection>
        <TextField label={tr('settings.profiles.name')} value={name} onChange={setName} placeholder={tr('admin.guideAdmin.eGUkGuide')} autoCapitalize="words" />
        {kind === 'xmltv' ? (
          <>
            <SelectField
              label={tr('app.admin.readGuideFrom')}
              value={useFile ? 'file' : 'url'}
              options={[
                { value: 'url', label: 'URL' },
                { value: 'file', label: tr('admin.guideAdmin.fileOnTheServer') },
              ]}
              onChange={(v) => setUseFile(v === 'file')}
            />
            {useFile ? (
              <TextField label={tr('admin.guideAdmin.filePath')} hint={tr('admin.guideAdmin.absolutePathReadableBy')} value={filePath} onChange={setFilePath} placeholder="/data/guide.xml.gz" mono />
            ) : (
              <TextField label={tr('admin.guideAdmin.xmltvUrl')} hint={tr('admin.guideAdmin.gzipAndXzGuides')} value={url} onChange={setUrl} placeholder="https://example.com/guide.xml.gz" keyboardType="url" mono />
            )}
          </>
        ) : null}
        {kind === 'preset' ? (
          <SelectField label={tr('admin.guideAdmin.country')} value={country} options={[{ value: null, label: tr('admin.guideAdmin.allCountries') }, ...countries.map(([c, n]) => ({ value: c, label: n }))]} onChange={setCountry} />
        ) : null}
        {kind === 'xmltv' || kind === 'preset' ? (
          <TextField label={tr('admin.guideAdmin.timeZoneOverride')} hint={tr('admin.guideAdmin.onlyIfTheGuides')} value={timezone} onChange={setTimezone} placeholder={tr('admin.guideAdmin.useTheGuidesOwn')} autoCapitalize="none" />
        ) : null}
        {kind === 'schedulesdirect' ? (
          <>
            <TextField label={tr('settings.security.username')} value={username} onChange={setUsername} />
            <TextField
              label={tr('settings.password')}
              hint={initial?.config.hasPassword ? tr('admin.guideAdmin.savedLeaveBlankTo') : tr('admin.guideAdmin.storedOnlyAsThe')}
              value={password}
              onChange={setPassword}
              placeholder={initial?.config.hasPassword ? '••••••••' : ''}
              secure
            />
            <NumberField label={tr('admin.guideAdmin.daysOfListings')} value={days} rules={{ min: 1, max: 21, integer: true }} onChange={(v) => setDays(v ?? 7)} />
            <SwitchField label={tr('admin.guideAdmin.fetchProgrammeImages')} value={artwork} onChange={setArtwork} />
          </>
        ) : null}
        {kind === 'hdhomerun' ? (
          <>
            <SelectField
              label={tr('admin.guideAdmin.tuner')}
              value={liveSourceId}
              options={[...hdhrSources.map((l) => ({ value: l.id as string | null, label: l.name })), { value: null, label: tr('admin.guideAdmin.anotherDeviceEnterIts') }]}
              onChange={setLiveSourceId}
            />
            {!liveSourceId ? <TextField label={tr('admin.guideAdmin.deviceAddress')} value={deviceUrl} onChange={setDeviceUrl} placeholder="http://192.168.1.50" keyboardType="url" mono /> : null}
            <NumberField label={tr('admin.guideAdmin.daysOfListings')} hint={tr('admin.guideAdmin.theFreeGuideUsually')} value={days} rules={{ min: 1, max: 14, integer: true }} onChange={(v) => setDays(v ?? 7)} />
          </>
        ) : null}
      </SettingSection>

      {kind === 'preset' ? (
        <>
          <Note>{STORE_BUILD ? tr('admin.guideAdmin.freeGuidesRunByVolunteers') : tr('admin.guideAdmin.freeGuidesRunBy')}</Note>
          {shownPresets.map((p) => (
            <Focusable
              key={p.id}
              onPress={() => {
                setPreset(p.id);
                if (!name || (presets.data ?? []).some((x) => x.name === name)) setName(p.name);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: preset === p.id }}
              accessibilityLabel={`${p.provider} ${p.countryName}`}
              style={{ gap: 2, padding: t.space.sm, borderRadius: t.radius, borderWidth: 2, borderColor: preset === p.id ? t.colors.primary : 'transparent', backgroundColor: t.colors.surface }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <Badge label={p.provider} tone="primary" />
                <T weight="600" style={{ flex: 1 }} numberOfLines={1}>
                  {p.countryName}
                </T>
                {preset === p.id ? <Icon name="checkmark-circle" size={18} color={t.colors.primary} /> : null}
              </View>
              <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                {p.url}
              </T>
            </Focusable>
          ))}
        </>
      ) : null}
      {kind === 'schedulesdirect' ? (
        STORE_BUILD ? (
          <Note>{tr('admin.guideAdmin.signInWithYourSchedulesDirect')}</Note>
        ) : (
          <Note>
            {tr('admin.guideAdmin.schedulesDirectIsA')} {tr('admin.guideAdmin.about35AYear')} schedulesdirect.org{tr('admin.guideAdmin.thenAddYourLineups')}
          </Note>
        )
      ) : null}
      {kind === 'schedulesdirect' && !STORE_BUILD ? <Button icon="open-outline" label="schedulesdirect.org" size="sm" variant="ghost" onPress={() => void Linking.openURL('https://www.schedulesdirect.org')} /> : null}
      {kind === 'hdhomerun' ? <Note>{tr('admin.guideAdmin.silicondustProvidesGuideData')}</Note> : null}

      <SettingSection>
        <NumberField label={tr('admin.guideAdmin.priority')} hint={tr('admin.guideAdmin.higherWinsLiveSource')} value={priority} rules={{ integer: true }} onChange={(v) => setPriority(v ?? 0)} />
        <NumberField label={tr('admin.guideAdmin.refreshEveryHours')} value={hours} rules={{ min: kind === 'schedulesdirect' ? 12 : 1, integer: true }} onChange={(v) => setHours(v ?? 12)} />
        <MultiSelectField
          label={tr('admin.guideAdmin.useFor')}
          allLabel={tr('admin.guideAdmin.allLiveSources')}
          options={liveSources.map((l) => ({ value: l.id, label: l.name }))}
          selected={scope}
          onChange={setScope}
        />
      </SettingSection>
    </AdminPage>
  );
}
