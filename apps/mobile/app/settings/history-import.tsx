/**
 * Settings → Connected services → Import my watch history: bring your own watched titles, resume points, favourites
 * and play history from Plex (plex.tv/link code), Jellyfin or Emby (your username and password there, used once).
 * Web HistoryImportCard. Progress is polled while an import runs.
 */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import type { ImportSource, SelfImportInfo, SelfImportJob, SelfImportPlexPin, SelfImportPlexServer } from '@/api/types';
import { account } from '@/api/account';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useStackBottomSpace } from '@/components/StackSpace';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const LABEL: Record<ImportSource, string> = { plex: 'Plex', jellyfin: 'Jellyfin', emby: 'Emby' };
const SOURCES: ImportSource[] = ['plex', 'jellyfin', 'emby'];
const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function HistoryImportScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const [info, setInfo] = useState<SelfImportInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [job, setJob] = useState<SelfImportJob | null>(null);
  const [source, setSource] = useState<ImportSource>('plex');
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState<SelfImportPlexPin | null>(null);
  const [servers, setServers] = useState<SelfImportPlexServer[] | null>(null);
  const [serverId, setServerId] = useState('');
  const [want, setWant] = useState({ importWatched: true, importResume: true, importFavorites: true, importHistory: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const i = await account(api).historyImport();
      setInfo(i);
      setJob(i.job);
      setLoadError(null);
    } catch (e) {
      setLoadError(msg(e, tr('common.couldNotSave')));
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  const running = job?.status === 'running';
  // Follow a running import.
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(async () => {
      const i = await account(api).historyImport().catch(() => null);
      if (i?.job) setJob(i.job);
    }, 2000);
    return () => clearInterval(iv);
  }, [running, api]);

  // Wait for the Plex code to be linked, then list the account's servers.
  useEffect(() => {
    if (!pin || servers) return;
    const ends = Date.parse(pin.expiresAt);
    const iv = setInterval(async () => {
      if (Date.now() > ends) {
        setPin(null);
        setError(tr('web.historyImport.plexCodeExpired'));
        return;
      }
      const st = await account(api).historyImportPlexPinState(pin.pinId).catch(() => null);
      if (!st?.linked) return;
      setServers(st.servers);
      setServerId(st.servers.find((x) => x.owned)?.id ?? st.servers[0]?.id ?? '');
    }, 3000);
    return () => clearInterval(iv);
  }, [pin, servers, api]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(msg(e, tr('common.couldNotSave')));
    } finally {
      setBusy(false);
    }
  };
  const pickSource = (s: ImportSource) => {
    setSource(s);
    setPin(null);
    setServers(null);
    setError(null);
  };
  const startPlex = () =>
    act(async () => {
      setServers(null);
      setPin(await account(api).historyImportPlexPin());
    });
  const run = () =>
    act(async () => {
      const body = source === 'plex'
        ? { source, pinId: pin?.pinId, serverId, ...want }
        : { source, url: url.trim() || undefined, username: username.trim(), password, ...want };
      setJob(await account(api).historyImportRun(body));
      setPassword('');
      if (source === 'plex') {
        setPin(null);
        setServers(null);
      }
    });

  const options = (
    <SettingSection>
      <SettingRow icon="checkmark-done-outline" label={tr('web.historyImport.watched')} toggle={want.importWatched} onToggle={(v) => setWant({ ...want, importWatched: v })} />
      <SettingRow icon="play-circle-outline" label={tr('web.historyImport.inProgress')} toggle={want.importResume} onToggle={(v) => setWant({ ...want, importResume: v })} />
      {source !== 'plex' ? <SettingRow icon="heart-outline" label={tr('web.historyImport.favourites')} toggle={want.importFavorites} onToggle={(v) => setWant({ ...want, importFavorites: v })} /> : null}
      <SettingRow icon="time-outline" label={tr('web.historyImport.playHistory')} toggle={want.importHistory} onToggle={(v) => setWant({ ...want, importHistory: v })} />
    </SettingSection>
  );

  const plex = () => {
    if (!pin)
      return <Button label={tr('web.historyImport.signInWithPlex')} icon="log-in-outline" onPress={() => void startPlex()} loading={busy} disabled={running} block />;
    if (!servers)
      return (
        <View style={{ alignItems: 'center', gap: t.space.md, paddingVertical: t.space.md }}>
          <T tone="muted" center>
            {tr('web.historyImport.plexLinkStep')}
          </T>
          <View style={{ paddingHorizontal: t.isTV ? t.s(48) : 24, paddingVertical: t.isTV ? t.s(20) : 14, borderRadius: t.radius * 1.5, backgroundColor: t.alpha(t.colors.primary, 0.14), borderWidth: 2, borderColor: t.colors.primary }}>
            <T weight="900" selectable style={{ fontSize: t.isTV ? t.s(96) : 52, lineHeight: t.isTV ? t.s(110) : 62, letterSpacing: t.isTV ? t.s(16) : 8, color: t.colors.text }} adjustsFontSizeToFit numberOfLines={1}>
              {pin.code}
            </T>
          </View>
          <ActivityIndicator color={t.colors.primary} />
          {!t.isTV ? <Button label={tr('web.historyImport.openPlexSignIn')} icon="open-outline" variant="secondary" onPress={() => void Linking.openURL(pin.authUrl)} /> : null}
        </View>
      );
    if (!servers.length) return <T tone="danger">{tr('web.historyImport.noPlexServers')}</T>;
    return (
      <>
        <T variant="small" tone="muted" style={{ marginBottom: t.space.sm }}>
          {tr('web.historyImport.plexServer')}
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, marginBottom: t.space.lg }}>
          {servers.map((x) => (
            <Chip key={x.id} label={x.owned ? `${x.name} (${tr('web.historyImport.yours')})` : x.name} selected={serverId === x.id} onPress={() => setServerId(x.id)} />
          ))}
        </View>
        {options}
        <Button label={tr('web.historyImport.start')} icon="download-outline" onPress={() => void run()} loading={busy} disabled={running || !serverId} block />
      </>
    );
  };

  const emby = () => (
    <View style={{ gap: t.space.md }}>
      <Input
        label={tr('web.historyImport.serverAddress')}
        value={url}
        onChangeText={setUrl}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder={source === 'jellyfin' ? 'https://jellyfin.example.com' : 'https://emby.example.com'}
      />
      <T variant="small" tone="muted">
        {info?.configured[source] ? tr('web.historyImport.addressOptional') : tr('web.historyImport.addressHint')}
      </T>
      <Input label={tr('web.historyImport.username', { service: LABEL[source] })} value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} />
      <Input label={tr('web.historyImport.password', { service: LABEL[source] })} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} />
      <T variant="small" tone="muted">
        {tr('web.historyImport.passwordHint')}
      </T>
      {options}
      <Button
        label={tr('web.historyImport.start')}
        icon="download-outline"
        onPress={() => void run()}
        loading={busy}
        disabled={running || !username.trim() || (!url.trim() && !info?.configured[source])}
        block
      />
    </View>
  );

  const body = () => {
    if (loadError && !info) return <ErrorState error={loadError} onRetry={load} />;
    if (!info) return <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xxl }} />;
    if (!info.enabled)
      return (
        <View style={{ alignItems: 'center', gap: t.space.md, padding: t.space.xl }}>
          <Icon name="lock-closed-outline" size={40} color={t.colors.textMuted} />
          <T tone="muted" center>
            {tr('web.historyImport.turnedOff')}
          </T>
        </View>
      );
    return (
      <>
        <T tone="muted" style={{ marginBottom: t.space.lg }}>
          {tr('web.historyImport.intro')}
        </T>
        <T variant="small" tone="muted" style={{ marginBottom: t.space.sm }}>
          {tr('web.historyImport.from')}
        </T>
        <View style={{ flexDirection: 'row', gap: t.space.sm, marginBottom: t.space.lg }}>
          {SOURCES.map((s, i) => (
            <Chip key={s} label={LABEL[s]} selected={source === s} onPress={() => pickSource(s)} hasTVPreferredFocus={i === 0} />
          ))}
        </View>
        {source === 'plex' ? plex() : emby()}
        {job ? <JobSummary job={job} /> : null}
      </>
    );
  };

  return (
    <Screen>
      <ScreenHeader title={tr('web.historyImport.title')} subtitle={tr('settings.connectedServices')} />
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, alignItems: t.isTV ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(820) : undefined }}>
          {error ? (
            <T tone="danger" weight="600" center style={{ marginBottom: t.space.md }}>
              {error}
            </T>
          ) : null}
          {body()}
        </View>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

function JobSummary({ job }: { job: SelfImportJob }) {
  const t = useTheme();
  const box = { marginTop: t.space.lg, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: t.space.sm } as const;
  if (job.status === 'running')
    return (
      <View style={[box, { flexDirection: 'row', alignItems: 'center' }]}>
        <ActivityIndicator color={t.colors.primary} />
        <T tone="muted">{job.phase}…</T>
      </View>
    );
  if (job.status === 'error')
    return (
      <View style={box}>
        <T tone="danger" weight="600">
          {tr('web.historyImport.failed', { service: LABEL[job.source] })}: {job.error}
        </T>
      </View>
    );
  return (
    <View style={box}>
      <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center' }}>
        <Icon name="checkmark-circle" color={t.colors.success} size={22} />
        <T style={{ flex: 1 }}>
          {tr('web.historyImport.done', { server: job.serverName ?? LABEL[job.source], watched: job.watched, resume: job.resume, favorites: job.favorites, history: job.history })}
        </T>
      </View>
      {job.unmatched > 0 ? (
        <>
          <T variant="small" weight="600">
            {tr('web.historyImport.notFound', { n: job.unmatched })}
          </T>
          <T variant="small" tone="muted">
            {job.unmatchedSamples.join(' · ')}
          </T>
        </>
      ) : null}
      {job.notes.map((n) => (
        <T key={n} variant="small" tone="muted">
          {n}
        </T>
      ))}
    </View>
  );
}
