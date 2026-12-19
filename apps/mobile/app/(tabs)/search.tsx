import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, View } from 'react-native';
import { getJSON, setJSON } from '@/api/storage';
import type { Channel, Item, Program, SearchResponse } from '@/api/types';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { ChannelRow, ItemRow, RowHeader } from '@/components/Row';
import { Focusable } from '@/components/Focusable';
import { Input } from '@/components/Input';
import { ProgramSheet } from '@/components/ProgramSheet';
import { SongMenu, SongMenuButton } from '@/components/SongMenu';
import { Screen } from '@/components/Screen';
import { EmptyState, ErrorState } from '@/components/States';
import { useTabBarSpace } from '@/components/TabBar';
import { T } from '@/components/Text';
import { useMusicRef } from '@/state/music';
import { useApi, useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { addRecent, readRecent, RECENT_SETTLE_MS, recentSearchesKey } from '@/utils/recentSearches';
import { formatDay, formatTime } from '@/utils/format';
import { aiFeatures } from '@/api/ai';
import { AskResults } from '@/components/AskResults';
import { t as tr } from '@/i18n';
import type { ScrollViewInstance } from 'react-native';
import { router } from 'expo-router';
import { isPluginItem, pluginItem } from '@/player/pluginItem';
import { STORE_BUILD } from '@/storeBuild';
import { useTabScrollRef } from '@/components/useTabScrollRef';
import { openItem } from '@/utils/nav';

const GROUPS: { title: string; types: string[]; variant?: 'poster' | 'landscape' | 'square' }[] = [
  { get title() { return tr('admin.branding.movies'); }, types: ['movie'] },
  { get title() { return tr('web.requests.shows'); }, types: ['show'] },
  { get title() { return tr('item.episodes'); }, types: ['episode'], variant: 'landscape' },
  { get title() { return tr('web.playRules.artists'); }, types: ['artist'], variant: 'square' },
  { get title() { return tr('web.library.albums'); }, types: ['album'], variant: 'square' },
  { get title() { return tr('web.search.songs'); }, types: ['track'], variant: 'square' },
  { get title() { return tr('web.search.collectionsPlaylists'); }, types: ['collection', 'playlist'] },
  { get title() { return tr('app.search.videos'); }, types: ['video', 'photo'], variant: 'landscape' },
];

export default function SearchScreen() {
  const t = useTheme();
  const api = useApi();
  const { server, user, info } = useSession();
  // Plugins' search results (songs, films, episodes, live channels), in the same rows as the library's: only when the
  // admin allowed this user external sources (never Kids profiles, never store builds).
  const pluginsOn = !STORE_BUILD && !!info?.externalSources && !!user && !user.isKids && (!!user.allowExternalSources || user.isAdmin);
  const [plugin, setPlugin] = useState<Item[]>([]);
  const caps = useCapabilities();
  // Actions only: the ref doesn't re-render this tab 4×/s while music plays.
  const musicRef = useMusicRef();
  // Pressing the open Search tab again scrolls the results (or the Ask answers) back to the top.
  const scrollRef = useTabScrollRef<ScrollViewInstance>();
  const bottom = useTabBarSpace();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<Error | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  // A recent search was picked on TV: its button goes away as the results arrive, and Android would move focus to
  // the top bar (Home), so the first result takes it.
  const [focusResults, setFocusResults] = useState(false);
  const [program, setProgram] = useState<{ p: Program; c: Channel | null } | null>(null);
  // "Ask": natural-language search (the server understands English and Romanian; an AI model makes it smarter).
  const [askOn, setAskOn] = useState(false);
  const [asking, setAsking] = useState(false);
  const [askQ, setAskQ] = useState('');
  useEffect(() => {
    aiFeatures(api).then((f) => setAskOn(f.ask)).catch(() => setAskOn(false));
  }, [api]);
  // Ask sends a question only on an explicit action (the keyboard's search key, the Ask button, the Ask chip or an
  // example), never while typing: the server may pass it on to a hosted AI service (src/ai/consentGate.ts).
  const submitAsk = () => {
    Keyboard.dismiss();
    setAskQ(q.trim());
  };

  // Recent searches are per server and per user or profile. Another profile, account or server (the tab stays mounted
  // through a switch) starts with an empty box and its own list, never the previous one's terms.
  const recentKey = server && user ? recentSearchesKey(server.id, user.id) : null;
  const recentKeyRef = useRef(recentKey);
  recentKeyRef.current = recentKey;
  useEffect(() => {
    setQ('');
    setAskQ('');
    setRecent([]);
    if (!recentKey) return;
    let alive = true;
    void getJSON<unknown>(recentKey, null).then((v) => {
      if (alive) setRecent(readRecent(v));
    });
    return () => {
      alive = false;
    };
  }, [recentKey]);
  const recentRef = useRef(recent);
  recentRef.current = recent;
  const remember = (term: string) => {
    if (!recentKeyRef.current) return;
    const next = addRecent(recentRef.current, term);
    recentRef.current = next;
    setRecent(next);
    void setJSON(recentKeyRef.current, next);
  };

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || asking) {
      // A request still in flight is aborted below, and an aborted request never clears the spinner itself.
      setResults(null);
      setLoading(false);
      setSearchError(null);
      return;
    }
    const ctrl = new AbortController();
    let settle: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .search(term, 60, ctrl.signal)
        .then((r) => {
          setResults(r);
          setSearchError(null);
          // A recent search once the term stays put with its results (not every pause while typing).
          settle = setTimeout(() => remember(term), RECENT_SETTLE_MS);
        })
        .catch((e) => {
          if (ctrl.signal.aborted) return;
          // Don't leave the previous term's results on screen as if they matched this one.
          setResults(null);
          setSearchError(e instanceof Error ? e : new Error(String(e)));
        })
        .finally(() => !ctrl.signal.aborted && setLoading(false));
    }, 350);
    return () => {
      clearTimeout(timer);
      clearTimeout(settle);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, api, asking, retryNonce]);

  useEffect(() => {
    setPlugin([]);
    const term = q.trim();
    if (!pluginsOn || term.length < 2 || asking) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      api.sourceSearch(term, ctrl.signal).then((r) => !ctrl.signal.aborted && setPlugin(r.results.map(pluginItem))).catch(() => undefined);
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, api, asking, pluginsOn, retryNonce]);

  const all = useMemo(() => [...(results?.items ?? []), ...plugin.filter((i) => i.type !== 'video')], [results, plugin]);
  const pluginChannels = useMemo(() => plugin.filter((i) => i.type === 'video'), [plugin]);
  const groups = useMemo(() => {
    if (!results && !plugin.length) return [];
    return GROUPS.map((g) => ({ ...g, items: all.filter((i) => g.types.includes(i.type)) })).filter((g) => g.items.length);
  }, [results, plugin, all]);

  /** A song plays with the other songs of the search queued after it (library and plugin songs alike). */
  const onTrack = (item: Item) => {
    const tracks = all.filter((i) => i.type === 'track');
    musicRef.current.playQueue(tracks.length ? tracks : [item], Math.max(0, tracks.indexOf(item)));
  };
  /** A plugin's film, episode or channel: the source player (they have no title page). */
  const onPluginVideo = (item: Item) => {
    if (!isPluginItem(item)) return;
    const e = item.external;
    router.push(`/source-player?ref=${encodeURIComponent(e.ref)}&tk=${encodeURIComponent(e.token)}&t=${encodeURIComponent(item.title)}` as never);
  };

  const empty = results && !groups.length && !results.channels.length && !results.programs.length && !pluginChannels.length;

  return (
    <Screen padTop={!t.isTV}>
      <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm, gap: t.space.sm }}>
        {!t.isTV ? <T variant="title">{tr('nav.search')}</T> : null}
        <Input value={q} onChangeText={(v) => { setFocusResults(false); setQ(v); }} placeholder={asking ? tr('app.search.askAFunnyFilm') : tr('web.search.moviesShowsMusicChannels')} icon={asking ? 'sparkles-outline' : 'search'} autoCorrect={asking} autoCapitalize={asking ? 'sentences' : 'none'} returnKeyType="search" onSubmitEditing={() => {
          if (asking) submitAsk();
          else {
            remember(q);
            Keyboard.dismiss();
          }
        }} clearButtonMode="while-editing" hasTVPreferredFocus />
        {askOn ? (
          <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center' }}>
            <Chip label={tr('nav.search')} icon="search" selected={!asking} onPress={() => setAsking(false)} />
            <Chip label={tr('admin.aiSettings.ask')} icon="sparkles-outline" selected={asking} onPress={() => {
              setAsking(true);
              setAskQ(q.trim());
            }} />
            {asking && q.trim().length > 1 && q.trim() !== askQ ? (
              <Button label={tr('admin.aiSettings.ask')} icon="arrow-forward" size="sm" onPress={submitAsk} accessibilityLabel={tr('app.search.askThis')} />
            ) : null}
          </View>
        ) : null}
      </View>
      {asking ? (
        <ScrollView ref={scrollRef} contentContainerStyle={{ paddingBottom: bottom, paddingTop: t.space.sm }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" focusable={false}>
          <AskResults q={askQ} onPick={(e) => {
            setQ(e);
            setAskQ(e);
          }} />
        </ScrollView>
      ) : (
      <>
      <ScrollView ref={scrollRef} contentContainerStyle={{ paddingBottom: bottom, paddingTop: t.space.sm }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" focusable={false}>
        {loading && !results ? <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} /> : null}
        {!q && recent.length ? (
          <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.sm }}>
            <T variant="heading">{tr('web.search.recentSearches')}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {recent.map((r) => (
                <Chip key={r} label={r} icon="time-outline" onPress={() => { setFocusResults(t.isTV); setQ(r); }} />
              ))}
            </View>
          </View>
        ) : null}
        {!q && !recent.length ? <EmptyState icon="search" title={tr('web.search.findAnything')} message={tr('app.search.searchAcrossEveryLibrary')} /> : null}
        {searchError && !loading && q.trim().length >= 2 ? <ErrorState error={searchError} onRetry={() => setRetryNonce((n) => n + 1)} /> : null}
        {empty ? <EmptyState icon="sad-outline" title={tr('app.search.noResults')} message={tr('app.search.nothingMatched', { value: q.trim() })} /> : null}
        {groups.map((g, gi) => (
          <ItemRowWithPress key={g.title} title={g.title} items={g.items} variant={g.variant} onTrack={g.types.includes('track') ? onTrack : undefined} onPluginVideo={onPluginVideo} firstPreferred={focusResults && gi === 0} />
        ))}
        {caps.liveTv && results?.channels.length ? <ChannelRow title={tr('admin.overview.channels')} channels={results.channels} /> : null}
        {pluginChannels.length ? <ItemRow title={tr('admin.overview.channels')} items={pluginChannels} variant="landscape" onItemPress={onPluginVideo} /> : null}
        {caps.liveTv && results?.programs.length ? (
          <View style={{ marginBottom: t.space.lg }}>
            <RowHeader title={tr('web.search.onTv')} />
            <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.xs }}>
              {results.programs.slice(0, 20).map((p) => {
                const ch = results.channels.find((c) => c.id === p.channelId) ?? null;
                return (
                  <Focusable
                    key={p.id}
                    onPress={async () => setProgram({ p, c: ch ?? (await api.channel(p.channelId).catch(() => null)) })}
                    focusScale={t.isTV ? 1.02 : 1}
                    accessibilityLabel={[formatTime(p.start), formatDay(p.start), p.title, ch?.name, p.subtitle, p.recordingId ? tr('web.livePlayer.recording') : null].filter(Boolean).join(', ')}
                    style={{ padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, flexDirection: 'row', gap: t.space.md, alignItems: 'center' }}
                  >
                    <View style={{ width: t.s(90) }}>
                      <T variant="small" weight="700">
                        {formatTime(p.start)}
                      </T>
                      <T variant="caption" tone="muted">
                        {formatDay(p.start)}
                      </T>
                    </View>
                    <View style={{ flex: 1 }}>
                      <T weight="700" numberOfLines={1}>
                        {p.title}
                      </T>
                      <T variant="small" tone="muted" numberOfLines={1}>
                        {ch?.name ?? ''} {p.subtitle ? `· ${p.subtitle}` : ''}
                      </T>
                    </View>
                    {/* A word, not only a red dot (as in the guide). */}
                    {p.recordingId ? (
                      <T variant="caption" weight="700" color={t.colors.danger}>
                        {tr('app.guide.rec')}
                      </T>
                    ) : null}
                  </Focusable>
                );
              })}
            </View>
          </View>
        ) : null}
      </ScrollView>
      </>
      )}
      <ProgramSheet program={program?.p ?? null} channel={program?.c} onClose={() => setProgram(null)} onChanged={(p) => setProgram((x) => (x ? { ...x, p } : x))} />
    </Screen>
  );
}

/** ItemRow where tracks start music playback instead of opening a page. */
function ItemRowWithPress({ title, items, variant, onTrack, onPluginVideo, firstPreferred }: { title: string; items: Item[]; variant?: 'poster' | 'landscape' | 'square'; onTrack?: (i: Item) => void; onPluginVideo?: (i: Item) => void; firstPreferred?: boolean }) {
  // Library items open their page; a plugin's film or episode (no page) plays.
  const hasPlugin = items.some(isPluginItem);
  if (!onTrack) return <ItemRow title={title} items={items} variant={variant} firstPreferred={firstPreferred} onItemPress={hasPlugin ? (i) => (isPluginItem(i) ? onPluginVideo?.(i) : openItem(i)) : undefined} />;
  return <TrackRow title={title} items={items} onTrack={onTrack} firstPreferred={firstPreferred} />;
}

function TrackRow({ title, items, onTrack, firstPreferred }: { title: string; items: Item[]; onTrack: (i: Item) => void; firstPreferred?: boolean }) {
  const t = useTheme();
  const [menu, setMenu] = useState<Item | null>(null);
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <RowHeader title={title} />
      <View style={{ paddingHorizontal: t.space.gutter, gap: 2 }}>
        {items.slice(0, 20).map((i, idx) => (
          <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Focusable onPress={() => onTrack(i)} hasTVPreferredFocus={firstPreferred && idx === 0} focusScale={t.isTV ? 1.02 : 1} containerStyle={{ flex: 1 }} style={{ paddingVertical: t.space.sm, paddingHorizontal: t.space.sm, borderRadius: t.radius }}>
              <T weight="600" numberOfLines={1}>
                {i.title}
              </T>
              <T variant="small" tone="muted" numberOfLines={1}>
                {[i.grandparentTitle, i.parentTitle, i.external?.providerName].filter(Boolean).join(' · ')}
              </T>
            </Focusable>
            {i.type === 'track' && !isPluginItem(i) ? <SongMenuButton onPress={() => setMenu(i)} /> : null}
          </View>
        ))}
      </View>
      <SongMenu song={menu} onClose={() => setMenu(null)} />
    </View>
  );
}
