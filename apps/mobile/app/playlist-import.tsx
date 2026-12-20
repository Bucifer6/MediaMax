/**
 * More → Import playlists: bring playlists from YouTube (a Google code), Plex (a plex.tv PIN), a pasted Deezer /
 * YouTube link or an export file, as on the website (web/src/pages/PlaylistImport.tsx). Spotify and Tidal send the
 * browser back to the server after signing in, so those two open the website's import page instead.
 * Helpers: src/utils/playlistImport.ts.
 */
import * as DocumentPicker from 'expo-document-picker';
import { Redirect, router } from 'expo-router';
import { STORE_BUILD } from '@/storeBuild';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, View } from 'react-native';
import type { PlaylistImportJob, PlaylistImportSignInStart, PlaylistImportSource, SourcePlaylistInfo } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { ProgressBar } from '@/components/ProgressBar';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { t as tr } from '@/i18n';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import {
  MAX_PLAYLISTS, WEB_PATH, fileTooBig, fileTooBigText, foundLine, openErrorText, orderPlaylists, percent, phaseText, playlistName,
  playlistResultLine, resultsSummary, runErrorText, selectAll, signInPollEnded, signInStateText, sourceTiles, tileHint, tileTitle,
  toggleSelected, unreadableReason, type SourceTile,
} from '@/utils/playlistImport';
import { itemHref } from '@/utils/nav';

type Step =
  | { kind: 'pick' }
  | { kind: 'link' }
  | { kind: 'signin'; start: Extract<PlaylistImportSignInStart, { kind: 'device' | 'plex' }>; source: PlaylistImportSource }
  | { kind: 'choose'; sessionId: string; source: PlaylistImportSource | null; playlists: SourcePlaylistInfo[] };

const TILE_ICON = { spotify: 'musical-notes-outline', tidal: 'water-outline', youtube: 'logo-youtube', plex: 'play-circle-outline', link: 'link-outline', file: 'document-outline' } as const;

/** Store builds leave the playlist import out (it reads YouTube and other services): the web app has it. */
export default function PlaylistImport() {
  if (STORE_BUILD) return <Redirect href="/" />;
  return <PlaylistImportScreen />;
}

function PlaylistImportScreen() {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const info = useQuery('playlistImport', (a) => a.playlistImportInfo(), { staleMs: 0 });
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [job, setJob] = useState<PlaylistImportJob | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // The running or last job comes with the page: show it (an import carries on while the phone is elsewhere).
  useEffect(() => {
    if (info.data?.job) setJob(info.data.job);
  }, [info.data?.job]);

  // Follow a running import.
  useEffect(() => {
    if (job?.state !== 'running') return;
    const timer = setInterval(() => {
      api.playlistImportInfo().then((i) => { if (alive.current && i.job) setJob(i.job); }).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [api, job?.state]);

  const opened = useCallback((sessionId: string, source: PlaylistImportSource | null, playlists: SourcePlaylistInfo[]) => {
    const list = orderPlaylists(playlists);
    setSelected(selectAll(list));
    setStep({ kind: 'choose', sessionId, source, playlists: list });
  }, []);

  // A device code / Plex PIN: poll until it is linked, then list the playlists.
  useEffect(() => {
    if (step.kind !== 'signin') return;
    let stopped = false;
    const { sessionId } = step.start;
    const tick = async () => {
      try {
        const st = await api.playlistImportSignInState(sessionId);
        if (stopped) return;
        if (st.linked) {
          stopped = true;
          const lists = await api.playlistImportPlaylists(sessionId);
          if (alive.current) opened(sessionId, step.source, lists);
          return;
        }
        if (st.error || st.code) {
          stopped = true;
          setError(signInStateText(st));
          setStep({ kind: 'pick' });
        }
      } catch (e) {
        if (!stopped && signInPollEnded(e)) {
          stopped = true;
          setError(tr('web.playlistImport.error.ended'));
          setStep({ kind: 'pick' });
        }
      }
    };
    const timer = setInterval(() => { if (!stopped) void tick(); }, 3000);
    return () => { stopped = true; clearInterval(timer); };
  }, [api, step, opened]);

  const run = async <R,>(fn: () => Promise<R>, onError: (e: unknown) => string = openErrorText): Promise<R | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      if (alive.current) setError(onError(e));
      return undefined;
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const pickTile = async (tile: SourceTile) => {
    if (!tile.available) return;
    setError(null);
    if (tile.kind === 'web') {
      void Linking.openURL(api.absolute(WEB_PATH));
      return;
    }
    if (tile.kind === 'link') return setStep({ kind: 'link' });
    if (tile.kind === 'file') {
      const pick = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true }).catch(() => null);
      const asset = pick && !pick.canceled ? pick.assets[0] : null;
      if (!asset) return;
      if (fileTooBig(asset.size)) return setError(fileTooBigText());
      const r = await run(() => api.playlistImportFile({ uri: asset.uri, name: asset.name, type: asset.mimeType ?? 'application/octet-stream' }));
      if (r) opened(r.sessionId, 'file', r.playlists);
      return;
    }
    const source = tile.id as 'youtube' | 'plex';
    const start = await run(() => api.playlistImportSignIn(source));
    if (!start) return;
    if (start.kind === 'redirect') {
      void Linking.openURL(api.absolute(WEB_PATH));
      return;
    }
    if (start.kind === 'plex') void Linking.openURL(start.authUrl);
    setStep({ kind: 'signin', start, source });
  };

  const readLink = async () => {
    const url = link.trim();
    if (!url) return;
    const r = await run(() => api.playlistImportLink(url));
    if (r) opened(r.sessionId, null, r.playlists);
  };

  const startImport = async () => {
    if (step.kind !== 'choose' || !selected.length) return;
    const j = await run(() => api.playlistImportRun(step.sessionId, selected), runErrorText);
    if (j) {
      setJob(j);
      setStep({ kind: 'pick' });
    }
  };

  const startOver = async () => {
    if (job && job.state !== 'running') await api.playlistImportDismiss().catch(() => {});
    setJob(null);
    setError(null);
    setSelected([]);
    setLink('');
    setStep({ kind: 'pick' });
  };

  const header = <ScreenHeader title={tr('web.playlistImport.title')} />;
  if (user?.isKids) {
    return <Screen>{header}<EmptyState icon="musical-notes-outline" title={tr('web.playlistImport.notAvailable')} message={tr('web.playlistImport.notForKids')} /></Screen>;
  }
  if (info.loading && !info.data) return <Screen>{header}<Loading /></Screen>;
  if (info.error && !info.data) return <Screen>{header}<ErrorState error={info.error} onRetry={info.refresh} /></Screen>;
  if (info.data && !info.data.enabled) {
    return <Screen>{header}<EmptyState icon="musical-notes-outline" title={tr('web.playlistImport.notAvailable')} message={tr('web.playlistImport.turnedOff')} /></Screen>;
  }

  const card = { backgroundColor: t.colors.surface, borderRadius: t.radius, padding: t.space.md, gap: t.space.sm } as const;
  const errorLine = error ? <T tone="danger" accessibilityLiveRegion="polite">{error}</T> : null;

  let body: React.ReactNode;
  if (job) {
    const running = job.state === 'running';
    body = (
      <View style={{ gap: t.space.md }}>
        <T variant="heading">{running ? tr('web.playlistImport.running') : tr('web.playlistImport.results')}</T>
        {running ? (
          <View style={card}>
            <T>{phaseText(job.phase)}</T>
            <ProgressBar value={percent(job.progress) / 100} />
            <T variant="small" tone="muted">{tr('web.playlistImport.leaveHint')}</T>
          </View>
        ) : (
          <>
            <T weight="700">{resultsSummary(job)}</T>
            {job.results.map((r) => (
              <View key={r.sourceId} style={card}>
                <T weight="700" numberOfLines={2}>{r.name || playlistName({ id: r.sourceId, name: r.name })}</T>
                <T variant="small" tone={r.error ? 'danger' : 'muted'}>{playlistResultLine(r)}</T>
                {!r.error ? <T variant="small" tone="muted">{foundLine(r)}</T> : null}
                {r.playlistId ? (
                  <Button label={tr('web.playlistImport.openPlaylist')} icon="list-outline" size="sm" variant="secondary" onPress={() => router.push(itemHref({ id: r.playlistId!, type: 'playlist' }) as never)} />
                ) : null}
              </View>
            ))}
            <Button label={tr('web.playlistImport.startOver')} icon="refresh-outline" variant="secondary" onPress={() => void startOver()} />
          </>
        )}
      </View>
    );
  } else if (step.kind === 'link') {
    body = (
      <View style={{ gap: t.space.md }}>
        <Input label={tr('web.playlistImport.linkLabel')} icon="link-outline" value={link} onChangeText={setLink} autoCapitalize="none" autoCorrect={false} keyboardType="url" returnKeyType="go" onSubmitEditing={() => void readLink()} placeholder="https://" />
        <T variant="small" tone="muted">{tr('web.playlistImport.linkHelp')}</T>
        {errorLine}
        <Button label={busy ? tr('web.playlistImport.reading') : tr('web.playlistImport.read')} loading={busy} disabled={!link.trim()} onPress={() => void readLink()} />
        <Button label={tr('web.playlistImport.startOver')} variant="ghost" onPress={() => void startOver()} />
      </View>
    );
  } else if (step.kind === 'signin') {
    const s = step.start;
    const code = s.kind === 'device' ? s.userCode : s.code;
    body = (
      <View style={{ gap: t.space.md }}>
        <T>{s.kind === 'device' ? tr('web.playlistImport.deviceStep') : tr('web.playlistImport.plexStep')}</T>
        <View style={[card, { alignItems: 'center' }]}>
          <T variant="title" weight="800" selectable accessibilityLabel={code.split('').join(' ')} style={{ letterSpacing: 4 }}>{code}</T>
          {s.kind === 'device' ? <T tone="muted" selectable>{s.verificationUrl}</T> : null}
        </View>
        <Button
          label={s.kind === 'device' ? s.verificationUrl.replace(/^https?:\/\//, '') : tr('web.playlistImport.openPlex')}
          icon="open-outline"
          onPress={() => void Linking.openURL(s.kind === 'device' ? s.verificationUrl : s.authUrl)}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <ActivityIndicator color={t.colors.primary} />
          <T tone="muted">{tr('web.playlistImport.waiting')}</T>
        </View>
        <Button label={tr('web.playlistImport.startOver')} variant="ghost" onPress={() => void startOver()} />
      </View>
    );
  } else if (step.kind === 'choose') {
    const list = step.playlists;
    body = (
      <View style={{ gap: t.space.md }}>
        <T variant="heading">{tr('web.playlistImport.choosePlaylists')}</T>
        {list.length ? (
          <>
            <T variant="small" tone="muted">{tr('web.playlistImport.chooseHint', { max: MAX_PLAYLISTS })}</T>
            <View style={{ flexDirection: 'row', gap: t.space.sm }}>
              <Button label={tr('web.playlistImport.selectAll')} size="sm" variant="secondary" onPress={() => setSelected(selectAll(list))} />
              <Button label={tr('web.playlistImport.selectNone')} size="sm" variant="secondary" onPress={() => setSelected([])} />
            </View>
            {list.map((p) => {
              const on = selected.includes(p.id);
              return (
                <Focusable
                  key={p.id}
                  onPress={() => setSelected((sel) => toggleSelected(sel, p.id, list))}
                  disabled={!p.readable}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: !p.readable }}
                  style={[card, { flexDirection: 'row', alignItems: 'center', opacity: p.readable ? 1 : 0.6 }]}
                >
                  <Icon name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? t.colors.primary : t.colors.textMuted} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T weight="700" numberOfLines={2}>{playlistName(p)}</T>
                    {p.readable ? (
                      p.trackCount != null ? <T variant="small" tone="muted">{tr('web.playlistImport.songs', { count: p.trackCount })}</T> : null
                    ) : (
                      <T variant="small" tone="muted">{tr('web.playlistImport.cantRead')} · {unreadableReason(step.source, p)}</T>
                    )}
                  </View>
                </Focusable>
              );
            })}
          </>
        ) : (
          <T tone="muted">{tr('web.playlistImport.noPlaylists')}</T>
        )}
        {errorLine}
        {list.length ? (
          <Button label={tr('web.playlistImport.importCount', { count: selected.length })} icon="download-outline" loading={busy} disabled={!selected.length} onPress={() => void startImport()} />
        ) : null}
        <Button label={tr('web.playlistImport.startOver')} variant="ghost" onPress={() => void startOver()} />
      </View>
    );
  } else {
    const tiles = sourceTiles(info.data?.sources);
    body = (
      <View style={{ gap: t.space.md }}>
        <T tone="muted">{tr('web.playlistImport.intro')}</T>
        <T variant="heading">{tr('web.playlistImport.chooseSource')}</T>
        {errorLine}
        {tiles.map((tile) => (
          <Focusable
            key={tile.id}
            onPress={() => void pickTile(tile)}
            disabled={!tile.available || busy}
            accessibilityRole="button"
            accessibilityLabel={`${tileTitle(tile.id)}, ${tileHint(tile)}`}
            style={[card, { flexDirection: 'row', alignItems: 'center', opacity: tile.available ? 1 : 0.55 }]}
          >
            <Icon name={TILE_ICON[tile.id]} size={24} color={t.colors.text} />
            <View style={{ flex: 1, gap: 2 }}>
              <T weight="700">{tileTitle(tile.id)}</T>
              <T variant="small" tone="muted">{tileHint(tile)}</T>
            </View>
            {tile.kind === 'web' && tile.available ? <Icon name="open-outline" size={18} color={t.colors.textMuted} /> : null}
          </Focusable>
        ))}
        {busy ? <ActivityIndicator color={t.colors.primary} /> : null}
      </View>
    );
  }

  return (
    <Screen>
      {header}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, alignItems: t.wide ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.wide ? 720 : undefined }}>{body}</View>
      </ScrollView>
    </Screen>
  );
}
