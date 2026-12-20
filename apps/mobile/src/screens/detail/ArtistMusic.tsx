/**
 * Artist page extras (web components/ArtistMusic.tsx): the library's albums grouped by release type with a type
 * filter, "Appears on", "Missing from your library" (MusicBrainz, requestable through Lidarr), and Members /
 * Member of / Collaborations / Related / Similar artists.
 */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import type { DiscographyResponse, Item, MissingRelease, RelatedArtist, RequestStatus } from '@/api/types';
import { seerr } from '@/api/seerr';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { MediaCard } from '@/components/MediaCard';
import { ItemRow } from '@/components/Row';
import { SongMenu, SongMenuButton } from '@/components/SongMenu';
import { Badge } from '@/components/Panel';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useMusic } from '@/state/music';
import { useTheme } from '@/theme';
import { formatClock } from '@/utils/format';
import { releaseAction } from '@/utils/madeForYou';
import { openItem } from '@/utils/nav';
import { t as tr } from '@/i18n';

const TYPE_LABEL: Record<string, () => string> = {
  album: () => tr('web.smartListModal.album'),
  ep: () => 'EP',
  single: () => tr('web.musicBits.single'),
  live: () => tr('nav.live'),
  compilation: () => tr('web.musicBits.compilation'),
  soundtrack: () => tr('web.musicBits.soundtrack'),
  remix: () => tr('web.musicBits.remix'),
  demo: () => tr('web.musicBits.demo'),
  other: () => tr('web.search.other'),
};
const releaseTypeLabel = (t: string) => TYPE_LABEL[t]?.() ?? t.replace(/\b\w/g, (c) => c.toUpperCase());
const HIDDEN_LABEL: Record<string, () => string> = {
  single: () => tr('web.artistMusic.singles'),
  ep: () => tr('admin.musicIdentification.eps'),
  compilation: () => tr('web.artistMusic.compilations'),
  live: () => tr('web.artistMusic.liveAlbums'),
  other: () => tr('web.artistMusic.otherReleases'),
};

function SectionTitle({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return (
    <T variant="heading" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
      {children}
    </T>
  );
}

/** Discography sections; `fallback` (the plain album grid) shows while loading or if the server can't answer. */
export function ArtistDiscography({ artist, fallback }: { artist: Item; fallback: React.ReactNode }) {
  const t = useTheme();
  const { user } = useSession();
  const q = useQuery(`discography:${artist.id}`, (a) => seerr(a).discography(artist.id), { staleMs: 300000 });
  const [type, setType] = useState('all');
  const d = q.data;
  if (!d) return <>{fallback}</>;
  const cols = t.isTV ? 6 : t.wide ? 4 : 2;
  const w = Math.floor((t.width - t.space.gutter * 2 - t.card.gap * (cols - 1)) / cols);
  const sections = d.sections.filter((s) => type === 'all' || s.type === type);
  return (
    <View>
      {d.sections.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, marginBottom: t.space.md, paddingVertical: t.isTV ? t.s(6) : 0 }}>
          <Chip label={tr('web.requests.all')} selected={type === 'all'} onPress={() => setType('all')} />
          {d.sections.map((s) => (
            <Chip key={s.type} label={`${s.label} · ${s.items.length}`} selected={type === s.type} onPress={() => setType(s.type)} />
          ))}
        </ScrollView>
      ) : null}
      {!d.sections.length ? (
        <T tone="muted" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
          {tr('web.artistMusic.noAlbumsInThe')}
        </T>
      ) : null}
      {sections.map((s) => (
        <View key={s.type} style={{ marginBottom: t.space.lg }}>
          {d.sections.length > 1 || s.type !== 'album' ? <SectionTitle>{s.label}</SectionTitle> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.card.gap, paddingHorizontal: t.space.gutter, rowGap: t.space.lg }}>
            {s.items.map((al) => (
              <MediaCard key={al.id} item={al} variant="square" width={w} onPress={openItem} />
            ))}
          </View>
        </View>
      ))}
      {d.appearsOn.length && type === 'all' ? <AppearsOn tracks={d.appearsOn} /> : null}
      <Missing d={d} isAdmin={!!user?.isAdmin} />
    </View>
  );
}

/** The artist's music videos (music video libraries, matched by name or MusicBrainz id); nothing when there are none. */
export function ArtistMusicVideos({ artist }: { artist: Item }) {
  const q = useQuery(`musicvideos:${artist.id}`, (a) => a.musicVideos(artist.id), { staleMs: 300000 });
  const list = q.data?.items ?? [];
  return list.length ? <ItemRow title={tr('musicVideos.row')} items={list} variant="landscape" /> : null;
}

function AppearsOn({ tracks }: { tracks: Item[] }) {
  const t = useTheme();
  const music = useMusic();
  const [menu, setMenu] = useState<Item | null>(null);
  const list = tracks.slice(0, 20);
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <SectionTitle>{tr('web.artistMusic.appearsOn')}</SectionTitle>
      <SongMenu song={menu} onClose={() => setMenu(null)} />
      {list.map((tk, i) => (
        <View key={tk.id} style={{ flexDirection: 'row', alignItems: 'center', paddingRight: t.space.gutter - 8 }}>
          <Focusable
            onPress={() => music.playQueue(list, i)}
            containerStyle={{ flex: 1 }}
            accessibilityRole="button"
            accessibilityLabel={tr('item.playTitle', { title: tk.title })}
            focusScale={t.isTV ? 1.02 : 1}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingLeft: t.space.gutter, paddingRight: t.space.sm, paddingVertical: 8 }}
          >
            <View style={{ width: 44, height: 44, borderRadius: 6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
              {tk.posterUrl ? <Img path={tk.posterUrl} width={44} style={{ width: '100%', height: '100%' }} /> : <Icon name="musical-note-outline" size={18} color={t.colors.textMuted} />}
            </View>
            <View style={{ flex: 1 }}>
              <T weight="600" numberOfLines={1}>
                {tk.title}
              </T>
              <T variant="small" tone="muted" numberOfLines={1}>
                {[tk.music?.displayArtist ?? tk.grandparentTitle, tk.parentTitle].filter(Boolean).join(' · ')}
              </T>
            </View>
            <T variant="small" tone="muted">
              {tk.durationMs ? formatClock(tk.durationMs) : ''}
            </T>
          </Focusable>
          <SongMenuButton onPress={() => setMenu(tk)} />
        </View>
      ))}
    </View>
  );
}

function Missing({ d, isAdmin }: { d: DiscographyResponse; isAdmin: boolean }) {
  const t = useTheme();
  if (!d.artistMbid) {
    return isAdmin ? (
      <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
        {tr('web.artistMusic.matchThisArtistOn')}
      </T>
    ) : null;
  }
  if (d.missingError)
    return (
      <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg }}>
        {tr('web.artistMusic.musicbrainzIsUnavailableRight', { missingError: d.missingError })}
      </T>
    );
  if (!d.missing.length) return null;
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingRight: t.space.gutter }}>
        <SectionTitle>{tr('web.artistMusic.missingFromYourLibrary')}</SectionTitle>
        <View style={{ marginBottom: t.space.sm }}>
          <Badge label={String(d.missing.length)} />
        </View>
      </View>
      <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
        {tr('web.artistMusic.fromMusicbrainz')}
        {d.hiddenTypes.length ? ` ${tr('web.artistMusic.hiding', { value: d.hiddenTypes.map((x) => HIDDEN_LABEL[x]?.() ?? x).join(', ') })}` : ''}.
      </T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.card.gap, paddingHorizontal: t.space.gutter, paddingVertical: t.isTV ? t.s(8) : 0 }}>
        {d.missing.map((m) => (
          <MissingCard key={m.releaseGroupMbid} m={m} canRequest={d.canRequest} isAdmin={isAdmin} />
        ))}
      </ScrollView>
      {!d.canRequest && isAdmin ? (
        <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.gutter, marginTop: t.space.sm }}>
          {tr('web.artistMusic.addALidarrServer')}
        </T>
      ) : null}
    </View>
  );
}

function MissingCard({ m, canRequest, isAdmin }: { m: MissingRelease; canRequest: boolean; isAdmin: boolean }) {
  const t = useTheme();
  const api = useApi();
  const [status, setStatus] = useState<RequestStatus | 'busy' | null>((m.requestStatus as RequestStatus | null) ?? null);
  const [error, setError] = useState<string | null>(null);
  const w = t.isTV ? t.s(170) : 130;
  const action = status === 'busy' ? 'request' : releaseAction(status);
  const request = async () => {
    setStatus('busy');
    setError(null);
    try {
      const r = await api.createMediaRequest({ mediaType: 'album', externalId: m.releaseGroupMbid, title: m.title });
      setStatus(r.status);
    } catch (e) {
      setStatus(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <View style={{ width: w, gap: 4 }}>
      <Focusable
        onPress={() => void Linking.openURL(`https://musicbrainz.org/release-group/${m.releaseGroupMbid}`)}
        accessibilityRole="link"
        accessibilityLabel={tr('web.artistMusic.titleOnMusicbrainz', { title: m.title })}
        style={{ width: w, height: w, borderRadius: t.radius * 0.6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="disc-outline" size={28} color={t.colors.textMuted} style={{ position: 'absolute' }} />
        <Image source={{ uri: m.coverUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
      </Focusable>
      <T weight="600" numberOfLines={2}>
        {m.title}
      </T>
      <T variant="caption" tone="muted" style={{ letterSpacing: 0 }} numberOfLines={1}>
        {[m.year, releaseTypeLabel((m.secondaryTypes[0] ?? m.primaryType ?? 'album').toLowerCase())].filter(Boolean).join(' · ')}
      </T>
      {canRequest ? (
        action === 'request' ? (
          <Button label={isAdmin ? tr('web.artistMusic.monitorInLidarr') : tr('web.yourDjPanel.request')} icon={isAdmin ? 'download-outline' : 'add'} size="sm" variant="secondary" loading={status === 'busy'} onPress={() => void request()} />
        ) : (
          <Badge label={action === 'requested' ? tr('settings.listenbrainz.requested') : action === 'available' ? tr('web.discoverCards.available') : tr('web.artistMusic.inLidarr')} tone={action === 'available' ? 'success' : 'primary'} />
        )
      ) : null}
      {error ? (
        <T variant="caption" tone="danger" numberOfLines={3}>
          {error}
        </T>
      ) : null}
    </View>
  );
}

/** Members / Member of / Collaborations / Related (MusicBrainz) and Similar artists (ListenBrainz). */
export function RelatedArtists({ artist }: { artist: Item }) {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const mbid = artist.externalIds?.musicbrainzArtist;
  const q = useQuery(mbid ? `related-artists:${artist.id}` : null, (a) => seerr(a).related(artist.id), { staleMs: 300000 });
  const [requested, setRequested] = useState<Record<string, 'busy' | 'done'>>({});
  const r = q.data;
  if (!mbid || !r) return null;
  const canRequest = !!user && (user.isAdmin || user.requestPermissions?.music !== 'none');
  const request = async (a: RelatedArtist) => {
    if (!a.mbid) return;
    setRequested((s) => ({ ...s, [a.mbid!]: 'busy' }));
    try {
      await api.createMediaRequest({ mediaType: 'artist', externalId: a.mbid, title: a.name });
      setRequested((s) => ({ ...s, [a.mbid!]: 'done' }));
    } catch {
      setRequested((s) => {
        const n = { ...s };
        delete n[a.mbid!];
        return n;
      });
    }
  };
  const groups: [string, RelatedArtist[]][] = [
    [tr('web.artistMusic.members'), r.members],
    [tr('web.artistMusic.memberOf'), r.memberOf],
    [tr('web.artistMusic.collaborations'), r.collaborations],
    [tr('web.artistMusic.related'), r.related],
    [tr('web.artistMusic.similarArtists'), r.similar],
  ];
  const shown = groups.filter(([, l]) => l.length);
  if (!shown.length) return null;
  return (
    <View style={{ marginBottom: t.space.lg }}>
      {shown.map(([title, list]) => (
        <View key={title} style={{ marginBottom: t.space.md }}>
          <SectionTitle>{title}</SectionTitle>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.isTV ? t.s(8) : 0 }}>
            {list.map((a) => {
              const st = a.mbid ? requested[a.mbid] : undefined;
              return (
                <Focusable
                  key={`${title}-${a.mbid ?? a.name}`}
                  onPress={a.itemId ? () => router.push(`/item/${a.itemId}` as never) : canRequest && a.mbid && !st ? () => void request(a) : undefined}
                  disabled={!a.itemId && (!canRequest || !a.mbid || !!st)}
                  accessibilityRole="button"
                  accessibilityLabel={a.itemId ? a.name : canRequest && a.mbid ? tr('web.artistMusic.requestName', { name: a.name }) : `${a.name}, ${tr('web.search.notInYourLibrary')}`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingRight: t.space.md, paddingLeft: 4, paddingVertical: 4, borderRadius: 999, backgroundColor: t.colors.surface, maxWidth: t.isTV ? t.s(360) : 260 }}
                >
                  <View style={{ width: 36, height: 36, borderRadius: 18, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                    {a.posterUrl ? <Img path={a.posterUrl} width={36} style={{ width: '100%', height: '100%' }} /> : <Icon name="person-outline" size={18} color={t.colors.textMuted} />}
                  </View>
                  <View style={{ flexShrink: 1 }}>
                    <T weight="600" numberOfLines={1} tone={a.itemId ? 'default' : 'muted'}>
                      {a.name}
                    </T>
                    {a.detail ? (
                      <T variant="caption" tone="muted" numberOfLines={1} style={{ letterSpacing: 0 }}>
                        {a.detail}
                      </T>
                    ) : null}
                  </View>
                  {!a.itemId && canRequest && a.mbid ? <Icon name={st === 'done' ? 'checkmark' : st === 'busy' ? 'hourglass-outline' : 'add'} size={18} color={t.colors.primary} /> : null}
                </Focusable>
              );
            })}
          </ScrollView>
        </View>
      ))}
    </View>
  );
}
