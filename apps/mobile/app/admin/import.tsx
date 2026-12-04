import { useEffect, useState } from 'react';
import { Share, View } from 'react-native';
import type { ImportConfig, ImportJob, ImportMatchCount, ImportOptions, ImportPathMapping, ImportPreview, ImportSource, ImportUserResult } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { importResultsCsv, matchRatio, parseImportPhase } from '@/admin/insights';
import { relativeTime } from '@/admin/format';
import { Actions, AdminPage, Badge, Badges, Card, confirmAction, Heading, Note, notify, SelectField, showError, SwitchField, TextField, type Tone } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';

const DEFAULT_OPTIONS: ImportOptions = {
  updateExisting: false,
  mergeExisting: true,
  includeDisabled: true,
  importWatched: true,
  importResume: true,
  importFavorites: true,
  importPlaylists: true,
  importCollections: true,
  importHistory: true,
  importMetadata: true,
  overwriteMetadata: false,
  linkExpiryDays: 30,
};

const ACTION: Record<string, { label: () => string; tone: Tone }> = {
  create: { label: () => tr('admin.serverImport.create'), tone: 'success' },
  update: { label: () => tr('admin.serverImport.update'), tone: 'primary' },
  merge: { label: () => tr('admin.serverImport.mergeData'), tone: 'primary' },
  skip: { label: () => tr('admin.serverImport.skip'), tone: 'muted' },
  created: { label: () => tr('admin.serverImport.created'), tone: 'success' },
  updated: { label: () => tr('admin.serverImport.updated'), tone: 'primary' },
  merged: { label: () => tr('admin.serverImport.merged'), tone: 'primary' },
  skipped: { label: () => tr('admin.serverImport.skipped'), tone: 'muted' },
  error: { label: () => tr('admin.serverImport.failed'), tone: 'danger' },
};

/** What differs per source in the form and texts. */
const SOURCES: Record<ImportSource, { name: string; product: () => string; urlHint: () => string; placeholder: string; keyLabel: () => string; keyHelp: () => string; favorites: boolean; disabled: boolean; history: () => string }> = {
  emby: {
    name: 'Emby',
    product: () => 'Emby Server 4.x',
    urlHint: () => tr('admin.serverImport.embyUrlHint'),
    placeholder: 'http://emby.local:8096',
    keyLabel: () => tr('settings.security.apiKey'),
    keyHelp: () => `${tr('admin.serverImport.inEmbyOpen')} ${tr('admin.serverImport.settingsAdvancedApiKeys')} ${tr('admin.serverImport.andCreateAKey')}`,
    favorites: true,
    disabled: true,
    history: () => tr('admin.serverImport.needsPlaybackReporting'),
  },
  jellyfin: {
    name: 'Jellyfin',
    product: () => tr('admin.serverImport.jellyfinProduct'),
    urlHint: () => tr('admin.serverImport.jellyfinUrlHint'),
    placeholder: 'http://jellyfin.local:8096',
    keyLabel: () => tr('settings.security.apiKey'),
    keyHelp: () => `${tr('admin.serverImport.inJellyfinOpen')} ${tr('admin.serverImport.dashboardApiKeys')} ${tr('admin.serverImport.andAddAKey')}`,
    favorites: true,
    disabled: true,
    history: () => tr('admin.serverImport.needsPlaybackReporting'),
  },
  plex: {
    name: 'Plex',
    product: () => 'Plex Media Server',
    urlHint: () => tr('admin.serverImport.plexUrlHint'),
    placeholder: 'http://plex.local:32400',
    keyLabel: () => tr('admin.serverImport.plexTokenXPlex'),
    keyHelp: () =>
      `${tr('admin.serverImport.signInToPlex')} ${tr('admin.serverImport.asTheServerOwner')}${tr('admin.serverImport.openAnyTitleChoose')} ${tr('admin.serverImport.getInfoViewXml')} ${tr('admin.serverImport.andCopyTheValue')} X-Plex-Token= ${tr('admin.serverImport.fromTheAddressBar')}`,
    favorites: false,
    disabled: false,
    history: () => tr('admin.serverImport.plexHistory'),
  },
};
const SOURCE_ORDER: ImportSource[] = ['emby', 'jellyfin', 'plex'];

function phaseText(phase: string): string {
  const p = parseImportPhase(phase);
  return p ? tr(`admin.importText.${p.key}`, p.vars) : phase;
}

function share(message: string) {
  void Share.share({ message }).catch(() => undefined);
}

function StatTile({ value, label }: { value: string | number; label: string }) {
  return (
    <Card style={{ flexBasis: '30%', flexGrow: 1, gap: 2 }} accessibilityLabel={`${label}, ${value}`}>
      <T variant="heading" numberOfLines={1}>
        {String(value)}
      </T>
      <T variant="caption" tone="muted" numberOfLines={2} style={{ fontWeight: '400' }}>
        {label}
      </T>
    </Card>
  );
}

function ConnectionCard({ source, value, onSaved }: { source: ImportSource; value: ImportConfig; onSaved: (c: ImportConfig) => void }) {
  const admin = useAdminApi();
  const t = useTheme();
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
      onSaved(await admin.saveImportConfig(source, { ...f, pathMappings: f.pathMappings.filter((m) => m.from.trim() && m.to.trim()) }));
      notify(tr('admin.serverImport.nameConnectionSaved', { name: S.name }));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const runTest = async () => {
    setBusy('test');
    try {
      setTest(await admin.testImport(source, { url: f.url, apiKey: f.apiKey }));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <Heading>{tr('admin.serverImport.2ConnectToName', { name: S.name })}</Heading>
      <Note>{`${S.keyHelp()} ${tr('settings.listenbrainz.storedNeverShown')}`}</Note>
      <SettingSection>
        <TextField label={tr('admin.serverImport.nameServerAddress', { name: S.name })} hint={S.urlHint()} value={f.url} onChange={(url) => setF({ ...f, url })} placeholder={S.placeholder} keyboardType="url" autoCapitalize="none" mono />
        <TextField label={S.keyLabel()} value={f.apiKey} onChange={(apiKey) => setF({ ...f, apiKey })} secure autoCapitalize="none" mono />
      </SettingSection>
      <Heading>{tr('admin.serverImport.pathMappings')}</Heading>
      <Note>{`${tr('admin.serverImport.if')} ${S.name} ${tr('admin.serverImport.seesYourMediaUnder')} ${tr('admin.serverImport.dMovies')} → /mnt/d/Movies.`}</Note>
      {f.pathMappings.map((m, i) => (
        <Card key={i} style={{ gap: 0, paddingVertical: 0 }}>
          <View style={{ marginHorizontal: -t.space.md }}>
            <TextField label={tr('admin.serverImport.pathOnName', { name: S.name })} value={m.from} onChange={(from) => setMap(i, { from })} autoCapitalize="none" mono />
            <TextField label={tr('admin.serverImport.pathOnVibe')} value={m.to} onChange={(to) => setMap(i, { to })} autoCapitalize="none" mono />
          </View>
          <Actions style={{ paddingBottom: t.space.sm }}>
            <Button icon="trash-outline" label={tr('admin.serverImport.removeMapping')} size="sm" variant="ghost" onPress={() => setF((x) => ({ ...x, pathMappings: x.pathMappings.filter((_, j) => j !== i) }))} />
          </Actions>
        </Card>
      ))}
      <Actions>
        <Button icon="add" label={tr('admin.serverImport.addMapping')} size="sm" variant="secondary" onPress={() => setF((x) => ({ ...x, pathMappings: [...x.pathMappings, { from: '', to: '' }] }))} />
      </Actions>
      {test ? (
        <Note tone={test.ok ? 'success' : 'danger'}>{test.message}</Note>
      ) : null}
      <Actions>
        <Button icon="flash-outline" label={tr('admin.serverImport.testConnection')} variant="secondary" loading={busy === 'test'} disabled={!!busy || !f.url} onPress={() => void runTest()} />
        <Button label={tr('settings.audio.save')} loading={busy === 'save'} disabled={!!busy} onPress={() => void save()} />
      </Actions>
    </>
  );
}

function OptionsSection({ source, o, set }: { source: ImportSource; o: ImportOptions; set: (patch: Partial<ImportOptions>) => void }) {
  const S = SOURCES[source];
  return (
    <>
      <Heading>{tr('admin.serverImport.3ChooseWhatTo')}</Heading>
      <SettingSection>
        <SwitchField label={tr('admin.serverImport.watchedMoviesAndEpisodes')} hint={tr('admin.serverImport.neverUnWatchesAnything')} value={o.importWatched !== false} onChange={(v) => set({ importWatched: v })} />
        <SwitchField label={tr('admin.serverImport.resumePoints')} hint={tr('admin.serverImport.skippedWhenTheTitle')} value={o.importResume !== false} onChange={(v) => set({ importResume: v })} />
        {S.favorites ? <SwitchField label={tr('home.row.favorites')} value={o.importFavorites !== false} onChange={(v) => set({ importFavorites: v })} /> : null}
        <SwitchField label={tr('admin.serverImport.playHistory')} hint={`${S.history()} ${tr('admin.serverImport.feedsStats')}`} value={o.importHistory !== false} onChange={(v) => set({ importHistory: v })} />
        <SwitchField label={tr('nav.playlists')} hint={tr('admin.serverImport.recreatedForEachUser')} value={o.importPlaylists !== false} onChange={(v) => set({ importPlaylists: v })} />
        <SwitchField label={tr('nav.collections')} value={o.importCollections !== false} onChange={(v) => set({ importCollections: v })} />
        <SwitchField label={tr('admin.serverImport.metadataAndArtwork')} hint={tr('admin.serverImport.descriptionsGenresCastRatings', { name: S.name })} value={!!o.importMetadata} onChange={(v) => set({ importMetadata: v })} />
        {o.importMetadata ? <SwitchField label={tr('admin.serverImport.replaceMetadataVibeAlready')} hint={tr('admin.serverImport.offOnlyFillsIn')} value={!!o.overwriteMetadata} onChange={(v) => set({ overwriteMetadata: v })} /> : null}
        {S.disabled ? <SwitchField label={tr('admin.serverImport.includeUsersThatAre', { name: S.name })} hint={tr('admin.serverImport.theyAreCreatedDisabled')} value={o.includeDisabled !== false} onChange={(v) => set({ includeDisabled: v })} /> : null}
        <SwitchField label={tr('admin.serverImport.mergeWatchDataInto')} hint={tr('admin.serverImport.accountsWithTheSame')} value={o.mergeExisting !== false} onChange={(v) => set({ mergeExisting: v })} />
        <SwitchField label={tr('admin.serverImport.alsoOverwritePermissionsOf')} hint={tr('admin.serverImport.adminFlagLibraryAccess')} value={!!o.updateExisting} onChange={(v) => set({ updateExisting: v })} />
        <SelectField
          label={tr('admin.serverImport.setPasswordLinksExpire')}
          value={o.linkExpiryDays ?? 30}
          options={[7, 14, 30, 60, 90].map((d) => ({ value: d, label: tr('admin.serverImport.valueDays', { value: d }) }))}
          onChange={(v) => set({ linkExpiryDays: v })}
        />
      </SettingSection>
    </>
  );
}

function PreviewView({ p, selected, setSelected }: { p: ImportPreview; selected: Set<string>; setSelected: (s: Set<string>) => void }) {
  const t = useTheme();
  const S = SOURCES[p.source];
  const q = p.quick;
  const tot = p.totals;
  const matched = q ? '' : ` ${tr('admin.serverImport.matched')}`;
  const toggle = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSelected(n);
  };
  const allOn = p.users.length > 0 && p.users.every((u) => selected.has(u.sourceId));
  const hint = (c: ImportMatchCount) => (q ? tr('admin.serverImport.quickPreviewTitlesNot') : tr('admin.serverImport.byProviderIdBy', { byProviderId: c.byProviderId, byPath: c.byPath, byTitle: c.byTitle, matched: c.total - c.matched }));
  return (
    <>
      <T variant="small" tone="muted">
        {p.server.name} {p.server.version} {tr('admin.serverImport.readIn')} {p.seconds} s{q ? ` ${tr('admin.serverImport.quickPreviewCountsOnly')}` : ''}
      </T>
      {p.notes.map((n) => (
        <Note key={n} tone="warning">
          {n}
        </Note>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        <StatTile value={tot.users} label={tr('admin.serverImport.nameUsers', { name: S.name })} />
        <StatTile value={tot.create} label={tr('admin.serverImport.newAccounts')} />
        <StatTile value={tot.update + tot.merge} label={tr('admin.serverImport.existingAccounts')} />
        <StatTile value={matchRatio(tot.watched, q)} label={`${tr('admin.serverImport.watchedItems')}${matched}`} />
        <StatTile value={matchRatio(tot.resume, q)} label={`${tr('admin.serverImport.resumePoints')}${matched}`} />
        {S.favorites ? <StatTile value={matchRatio(tot.favorites, q)} label={`${tr('home.row.favorites')}${matched}`} /> : null}
        <StatTile value={matchRatio(tot.history, q)} label={`${tr('admin.serverImport.historyPlays')}${matched}`} />
        <StatTile value={p.collections} label={`${tr('nav.collections')}${q ? '' : ` ${tr('admin.serverImport.items', { value: matchRatio(p.collectionItems, q) })}`}`} />
      </View>
      <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
        {hint(tot.watched)}
      </T>

      <Heading>{tr('nav.libraries')}</Heading>
      {p.libraries.map((l) => (
        <Card key={l.sourceId} style={{ gap: 4 }}>
          <T weight="700">{l.name}</T>
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }} selectable>
            {l.locations.join(', ') || '—'}
          </T>
          <Badges>
            {l.libraryName ? (
              <>
                <Badge icon="arrow-forward" label={l.libraryName} tone="success" />
                <Badge label={l.method === 'path' ? tr('admin.serverImport.byPath') : l.method === 'name' ? tr('admin.serverImport.byName') : tr('admin.serverImport.byMethod', { method: String(l.method) })} />
              </>
            ) : (
              <Badge label={tr('admin.serverImport.noMatch')} tone="warning" />
            )}
          </Badges>
        </Card>
      ))}
      {p.libraries.some((l) => !l.libraryId) ? <Note tone="warning">{tr('admin.serverImport.usersOnlyGetMatchingLibraries', { name: S.name })}</Note> : null}

      <Heading
        right={<Button label={allOn ? tr('admin.users.clear') : tr('app.admin.selectAll')} size="sm" variant="ghost" accessibilityLabel={tr('admin.serverImport.selectAllUsers')} onPress={() => setSelected(allOn ? new Set() : new Set(p.users.map((u) => u.sourceId)))} />}
      >
        {tr('admin.serverSettings.users')}
      </Heading>
      {p.users.map((u) => {
        const on = selected.has(u.sourceId);
        const a = ACTION[u.action];
        return (
          <Card key={u.sourceId} onPress={() => toggle(u.sourceId)} accessibilityLabel={tr('admin.serverImport.importUsername', { username: u.username })} style={{ opacity: u.action === 'skip' || !on ? 0.6 : 1, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
              <Icon name={on ? 'checkbox' : 'square-outline'} color={t.colors.primary} />
              <View style={{ flex: 1 }}>
                <T weight="700" numberOfLines={1}>
                  {u.displayName}
                </T>
                <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                  @{u.username}
                  {u.renamedFrom ? ` (${S.name}: ${u.renamedFrom})` : ''}
                  {p.source !== 'plex' ? ` · ${u.lastActivity ? tr('admin.serverImport.active', { value: relativeTime(u.lastActivity) }) : tr('admin.serverImport.neverActive')}` : ''}
                </T>
              </View>
              <Badge label={a.label()} tone={a.tone} />
            </View>
            {u.notes.map((n) => (
              <T key={n} variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {n}
              </T>
            ))}
            <Badges>
              {u.isAdmin ? <Badge label={tr('nav.admin')} tone="primary" /> : null}
              {u.disabled ? <Badge label={tr('admin.users.disabled')} tone="danger" /> : null}
              {u.hidden ? <Badge label={tr('admin.serverImport.hidden')} /> : null}
              {!u.allowRemote ? <Badge label={tr('admin.users.homeOnly')} tone="warning" /> : null}
              {u.allowLiveTv ? <Badge label={tr('nav.liveTv')} /> : null}
              {u.allowDownloads ? <Badge label={tr('settings.downloads')} /> : null}
              <Badge label={u.maxStreams == null ? tr('admin.serverImport.unlimitedStreams') : tr('admin.serverImport.streams', { count: u.maxStreams })} />
              {u.maxContentRating ? <Badge label={`≤ ${u.maxContentRating}`} /> : null}
              <Badge label={u.libraries === null ? tr('admin.serverImport.allLibraries') : u.libraries.length ? u.libraries.join(', ') : tr('admin.serverImport.noLibraries')} />
              {u.unmappedFolders.length ? <Badge label={`${tr('admin.serverImport.unmatched')} ${u.unmappedFolders.join(', ')}`} tone="warning" /> : null}
            </Badges>
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {tr('item.watched')} {matchRatio(u.watched, q)} · {tr('common.resume')} {matchRatio(u.resume, q)}
              {S.favorites ? ` · ${tr('home.row.favorites')} ${matchRatio(u.favorites, q)}` : ''} · {tr('admin.serverImport.history')} {matchRatio(u.history, q)}
              {u.playlists ? ` · ${tr('nav.playlists')} ${q ? String(u.playlists) : tr('admin.serverImport.items2', { playlists: u.playlists, value: matchRatio(u.playlistItems, q) })}` : ''}
            </T>
          </Card>
        );
      })}
      {p.unmatchedSamples.length > 0 ? (
        <Card style={{ gap: 4 }}>
          <T weight="700">
            {tr('admin.serverImport.someTitlesWerentFound')} <T tone="muted">{tr('admin.serverImport.examples')}</T>
          </T>
          <T variant="small" tone="muted">
            {tr('admin.serverImport.unmatchedTitlesHint', { name: S.name })}
          </T>
          {p.unmatchedSamples.map((s) => (
            <T key={s} variant="small" selectable>
              • {s}
            </T>
          ))}
        </Card>
      ) : null}
    </>
  );
}

function ResultsView({ job }: { job: ImportJob }) {
  const t = useTheme();
  const S = SOURCES[job.source];
  const withLinks = job.results.filter((r) => r.setPasswordUrl);
  const n = (s: ImportUserResult['status']) => job.results.filter((r) => r.status === s).length;
  const summary = [
    job.finishedAt ? tr('admin.serverImport.finished', { value: new Date(job.finishedAt).toLocaleString() }) : tr('admin.serverImport.started', { value: new Date(job.startedAt).toLocaleString() }),
    `${tr('admin.serverImport.createdN', { value: n('created') })} ${tr('admin.serverImport.updatedN', { value: n('updated') + n('merged') })} ${tr('admin.serverImport.skippedN', { value: n('skipped') })}${n('error') ? tr('admin.serverImport.failed2', { value: n('error') }) : ''}`,
    job.options.importCollections ? tr('admin.serverImport.collectionsNewUpdated', { created: job.collections.created, updated: job.collections.updated }) : '',
    job.metadata ? tr('admin.serverImport.metadataTitlesUpdatedImages', { updated: job.metadata.updated, images: job.metadata.images, matched: job.metadata.matched, read: job.metadata.read }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <Heading>{tr('admin.serverImport.resultsImportFromName', { name: S.name })}</Heading>
      <T variant="small" tone="muted">
        {summary}
      </T>
      {job.notes.map((x) => (
        <Note key={x}>{x}</Note>
      ))}
      {withLinks.length > 0 ? (
        <Note tone="warning">{`${tr('admin.serverImport.sendEachPersonTheirLink', { name: S.name, date: formatDate(withLinks[0].setPasswordExpiresAt) })} ${tr('admin.serverImport.treatLikePasswords')}`}</Note>
      ) : null}
      <Actions>
        {withLinks.length > 0 ? <Button icon="share-outline" label={tr('app.admin.shareAllLinks')} size="sm" variant="secondary" onPress={() => share(withLinks.map((r) => `${r.username}: ${r.setPasswordUrl}`).join('\n'))} /> : null}
        <Button icon="document-text-outline" label={tr('app.admin.shareCsv')} size="sm" variant="secondary" onPress={() => share(importResultsCsv(job.results))} />
      </Actions>
      {job.results.map((r) => {
        const a = ACTION[r.status];
        return (
          <Card key={r.sourceId} style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
              <View style={{ flex: 1 }}>
                <T weight="700" numberOfLines={1}>
                  {r.displayName}
                </T>
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  @{r.username}
                </T>
              </View>
              <Badge label={a.label()} tone={a.tone} />
            </View>
            {r.message ? (
              <T variant="small" tone="muted">
                {r.message}
              </T>
            ) : null}
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {tr('item.watched')} {r.watched} · {tr('common.resume')} {r.resume} · {tr('home.row.favorites')} {r.favorites} · {tr('admin.serverImport.history')} {r.history} · {tr('nav.playlists')} {r.playlists} · {tr('admin.serverImport.notFound')} {r.unmatched}
            </T>
            {r.setPasswordUrl ? (
              <Actions>
                <Button icon="share-outline" label={tr('admin.serverImport.setPasswordLink')} size="sm" variant="ghost" onPress={() => share(r.setPasswordUrl!)} />
              </Actions>
            ) : null}
          </Card>
        );
      })}
    </>
  );
}

/**
 * Import from Emby, Jellyfin or Plex: connect, choose what to bring over, preview (quick counts or a full dry run),
 * run as a server job with live progress, then hand out the set-password links.
 */
export default function AdminImport() {
  const t = useTheme();
  const admin = useAdminApi();
  const { socket } = useSession();
  const jobQ = useQuery('admin:import:job', () => admin.importJob(), { staleMs: 0 });
  const job = jobQ.data ?? null;
  const running = job?.status === 'running';
  const [picked, setPicked] = useState<ImportSource | null>(null);
  const source: ImportSource = picked ?? (running && job ? job.source : 'emby');
  const S = SOURCES[source];
  const config = useQuery(`admin:import:config:${source}`, () => admin.importConfig(source), { staleMs: 0 });
  const [opts, setOpts] = useState<ImportOptions>(DEFAULT_OPTIONS);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewing, setPreviewing] = useState<'quick' | 'full' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'import.updated') jobQ.setData(() => ev.job);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socket],
  );
  // Poll as a fallback while a job runs (the realtime socket may be down).
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => void admin.importJob().then((j) => jobQ.setData(() => j)).catch(() => undefined), 3000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, admin]);

  const pickSource = (s: ImportSource) => {
    setPicked(s);
    setPreview(null);
  };
  const setOpt = (patch: Partial<ImportOptions>) => {
    setOpts((o) => ({ ...o, ...patch }));
    if ('updateExisting' in patch || 'mergeExisting' in patch || 'includeDisabled' in patch) setPreview(null);
  };
  const runPreview = async (quick: boolean) => {
    setPreviewing(quick ? 'quick' : 'full');
    try {
      const p = await admin.importPreview(source, opts, quick);
      setPreview(p);
      setSelected(new Set(p.users.filter((u) => u.action !== 'skip').map((u) => u.sourceId)));
    } catch (e) {
      showError(e);
    } finally {
      setPreviewing(null);
    }
  };
  const start = async () => {
    if (!preview) return;
    const users = preview.users.filter((u) => selected.has(u.sourceId) && u.action !== 'skip');
    const creates = users.filter((u) => u.action === 'create').length;
    const metadataOnly = !users.length && !!opts.importMetadata;
    const ok = metadataOnly
      ? await confirmAction(
          tr('admin.serverImport.importMetadataAndArtwork', { name: S.name }),
          opts.overwriteMetadata ? tr('admin.serverImport.metadataAndArtworkOf2') : tr('admin.serverImport.missingMetadataAndArtwork'),
          tr('admin.serverImport.startImport'),
          false,
        )
      : await confirmAction(
          tr('admin.serverImport.importLengthUserLength2', { count: users.length, name: S.name }),
          tr('admin.serverImport.newAccountsWillBe', { count: creates, value: opts.importMetadata ? ` ${tr('admin.serverImport.metadataAndArtworkOf')}` : '' }),
          tr('admin.serverImport.startImport'),
          false,
        );
    if (!ok) return;
    try {
      const j = await admin.runImport(source, { ...opts, userIds: users.map((u) => u.sourceId) });
      jobQ.setData(() => j);
    } catch (e) {
      showError(e);
    }
  };

  const configured = !!config.data?.url && !!config.data?.apiKey;
  const shown = preview?.source === source ? preview : null;
  const selectedCount = shown ? shown.users.filter((u) => selected.has(u.sourceId) && u.action !== 'skip').length : 0;

  return (
    <AdminPage
      title={tr('admin.serverImport.importFromAnotherServer')}
      subtitle={tr('admin.serverImport.moveUsersTheirPermissions')}
      refreshing={jobQ.refreshing || config.refreshing}
      onRefresh={() => void Promise.all([jobQ.refresh(), config.refresh()])}
    >
      {job && running ? (
        <Card style={{ gap: t.space.sm }}>
          <T weight="700">{tr('admin.serverImport.importingFromName', { name: SOURCES[job.source].name })}</T>
          <T variant="small" tone="muted" accessibilityLiveRegion="polite">
            {phaseText(job.phase)}
          </T>
          <ProgressBar value={job.progress / 100} height={6} />
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {tr('admin.serverImport.youCanLeaveThis')}
          </T>
        </Card>
      ) : null}
      {job && job.status === 'error' ? <Note tone="danger">{tr('admin.serverImport.lastImportFromStopped', { name: SOURCES[job.source].name, error: job.error ?? '' })}</Note> : null}

      <Heading>{tr('admin.serverImport.1WhereAreYou')}</Heading>
      <View accessibilityRole="radiogroup" accessibilityLabel={tr('admin.serverImport.sourceServer')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {SOURCE_ORDER.map((s) => (
          <Chip key={s} label={SOURCES[s].name} selected={s === source} onPress={running && job?.source !== s ? undefined : () => pickSource(s)} />
        ))}
      </View>
      <T variant="small" tone="muted">
        {tr('admin.serverImport.productReadOnly', { product: S.product(), name: S.name })}
      </T>

      {config.data ? (
        <ConnectionCard
          source={source}
          value={config.data}
          onSaved={(c) => {
            config.setData(() => c);
            setPreview(null);
          }}
        />
      ) : config.error ? (
        <Note tone="danger">{config.error.message}</Note>
      ) : (
        <ProgressBar value={0} indeterminate />
      )}

      <OptionsSection source={source} o={opts} set={setOpt} />

      <Heading>{tr('admin.serverImport.4Preview')}</Heading>
      <Note>{`${tr('admin.serverImport.aDryRunReads')} ${S.name} ${tr('admin.serverImport.andShowsWhatWould')} ${tr('admin.serverImport.quick')} ${tr('admin.serverImport.onlyCountsSecondsEven')} ${tr('settings.full')} ${tr('admin.serverImport.readsAndMatchesEvery')}`}</Note>
      <Actions>
        <Button
          icon="flash-outline"
          label={previewing === 'quick' ? tr('admin.serverImport.counting') : tr('admin.serverImport.quickPreview')}
          variant="secondary"
          loading={previewing === 'quick'}
          disabled={!configured || !!previewing || running}
          onPress={() => void runPreview(true)}
        />
        <Button
          icon="eye-outline"
          label={previewing === 'full' ? tr('admin.serverImport.readingName', { name: S.name }) : shown && !shown.quick ? tr('admin.serverImport.fullPreviewAgain') : tr('admin.serverImport.fullPreview')}
          loading={previewing === 'full'}
          disabled={!configured || !!previewing || running}
          onPress={() => void runPreview(false)}
        />
      </Actions>
      {!configured && config.data ? (
        <T variant="small" tone="muted">
          {tr('admin.serverImport.saveAddressAndKeyFirst', { name: S.name, key: S.keyLabel() })}
        </T>
      ) : null}
      {shown ? <PreviewView p={shown} selected={selected} setSelected={setSelected} /> : null}
      {shown ? (
        <View style={{ marginTop: t.space.sm }}>
          <Button
            icon="cloud-upload-outline"
            label={selectedCount ? tr('admin.serverImport.importUsers', { count: selectedCount }) : tr('admin.serverImport.importMetadataOnly')}
            size="lg"
            block
            disabled={running || (!selectedCount && !opts.importMetadata)}
            onPress={() => void start()}
          />
        </View>
      ) : null}

      {job && !running && job.results.length > 0 ? <ResultsView job={job} /> : null}
    </AdminPage>
  );
}
