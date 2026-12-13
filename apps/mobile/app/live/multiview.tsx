/**
 * Multiview (web: /watch/multiview, player/Multiview.tsx): up to four live channels at once, for TVs and tablets.
 * Every tile has its own `multiview` playback session; only the tile with the sound is unmuted. TV: focusing a tile
 * gives it the sound and Select opens its actions (change channel, full screen, remove). Touch: tap for the sound, tap
 * again for the actions. Route: /live/multiview?ch=id1,id2,…
 */
import { useEventListener } from 'expo';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Channel } from '@/api/types';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { t as tr } from '@/i18n';
import { currentPlatform } from '@/api/device';
import { getLiveDecode } from '@/player/deviceSettings';
import { liveDecodeCapabilities, liveReencodeKey, liveReencodeRemembered, liveStartErrorText } from '@/player/liveCaps';
import { nativeCapabilities } from '../../modules/mediamax-media';
import {
  clampAudio, filterChannels, MULTIVIEW_HEARTBEAT_MS, MULTIVIEW_LINEUP_MS, MULTIVIEW_MAX, multiviewGrid, parseMultiviewIds, placeChannel, removeChannel,
} from '@/live/multiviewPlan';
import { TakeOverAudio } from '@/player/TakeOverAudio';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { FocusGuide } from '@/tv';

/** A crash here shows Close (iOS full-screen modals can't be swiped away), not only Try again. */
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

export default function MultiviewScreen() {
  const t = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ ch?: string }>();
  const [ids, setIds] = useState(() => parseMultiviewIds(params.ch));
  const [lineup, setLineup] = useState<Channel[]>([]);
  const [lineupLoaded, setLineupLoaded] = useState(false);
  const [audio, setAudio] = useState(0);
  const [picker, setPicker] = useState<{ slot: number } | null>(null);
  const [actions, setActions] = useState<number | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  // Covered by the full-screen player: the tiles stop (and start again on return), so only one thing plays.
  const shown = useIsFocused();

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .channels({ limit: 2000, withEpg: true, kind: 'tv' })
        .then((r) => alive && setLineup(r.items))
        .catch(() => undefined)
        .finally(() => alive && setLineupLoaded(true));
    void load();
    const iv = setInterval(load, MULTIVIEW_LINEUP_MS); // keeps "now playing" fresh
    return () => {
      alive = false;
      clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const byId = useMemo(() => new Map(lineup.map((c) => [c.id, c])), [lineup]);
  const tiles = ids.map((id) => byId.get(id)).filter((c): c is Channel => !!c);
  useEffect(() => setAudio((a) => clampAudio(a, tiles.length)), [tiles.length]);

  const pick = (c: Channel) => {
    if (!picker) return;
    setIds((cur) => placeChannel(cur, picker.slot, c.id));
    setAudio(Math.min(picker.slot, MULTIVIEW_MAX - 1));
    setPicker(null);
  };
  const tile = actions != null ? tiles[actions] : undefined;
  const grid = multiviewGrid(tiles.length, !t.isTV && t.height > t.width);
  const gap = t.isTV ? t.s(8) : 4;
  const padX = t.isTV ? t.tvSafe.side : t.space.sm;
  // A full-screen modal without the tab bar: the bottom row keeps clear of the home indicator itself.
  const padBottom = t.isTV ? t.tvSafe.bottom : insets.bottom + t.space.sm;
  // `box` is the grid's outer size; the padding comes off here, so a rotation that changes the inset is followed too.
  const cellW = grid.cols ? (box.w - padX * 2 - gap * (grid.cols - 1)) / grid.cols : 0;
  const cellH = grid.rows ? (box.h - padBottom - gap * (grid.rows - 1)) / grid.rows : 0;

  return (
    <Screen>
      {/* The channels take over from the music and a DJ mix: no two soundtracks at once. */}
      <TakeOverAudio />
      <ScreenHeader
        title={tr('web.livePlayer.multiview')}
        subtitle={tiles.length ? tr(t.isTV ? 'app.multiview.hintTv' : 'app.multiview.hintTouch') : undefined}
        right={
          tiles.length && ids.length < MULTIVIEW_MAX ? (
            <Button icon="add" label={tr('web.multiview.addChannel')} size="sm" onPress={() => setPicker({ slot: ids.length })} />
          ) : undefined
        }
      />
      {!lineupLoaded && ids.length ? (
        <ActivityIndicator style={{ flex: 1 }} color={t.colors.primary} />
      ) : tiles.length === 0 ? (
        <EmptyState icon="grid-outline" title={tr('web.multiview.watchUpToFour')} message={tr('web.multiview.eachTileUsesOne')} action={tr('web.multiview.addAChannel')} onAction={() => setPicker({ slot: 0 })} />
      ) : (
        <FocusGuide style={{ flex: 1 }}>
          <View
            style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap, paddingHorizontal: padX, paddingBottom: padBottom }}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              setBox({ w: width, h: height });
            }}
          >
            {box.w > 0
              ? tiles.map((c, i) => (
                  <Tile
                    key={c.id}
                    channel={c}
                    width={cellW}
                    height={cellH}
                    running={shown}
                    audio={i === audio}
                    preferred={i === audio}
                    onFocus={() => t.isTV && setAudio(i)}
                    onPress={() => (t.isTV || i === audio ? setActions(i) : setAudio(i))}
                  />
                ))
              : null}
            {box.w > 0 && grid.addCell ? (
              <Focusable
                onPress={() => setPicker({ slot: 3 })}
                focusScale={1}
                accessibilityRole="button"
                accessibilityLabel={tr('web.multiview.addChannel')}
                style={{ width: cellW, height: cellH, borderRadius: t.radius, borderWidth: 2, borderStyle: 'dashed', borderColor: t.colors.border, alignItems: 'center', justifyContent: 'center', gap: t.space.sm }}
              >
                <Icon name="add" size={t.isTV ? t.s(40) : 32} color={t.colors.textMuted} />
                <T tone="muted">{tr('web.multiview.addChannel')}</T>
              </Focusable>
            ) : null}
          </View>
        </FocusGuide>
      )}

      <OptionSheet
        visible={tile != null}
        title={tile?.name}
        options={[
          { key: 'swap', label: tr('web.multiview.changeChannel'), icon: 'swap-horizontal' },
          { key: 'full', label: tr('web.multiview.openInFullPlayer'), icon: 'expand' },
          { key: 'remove', label: tr('web.multiview.removeFromMultiview'), icon: 'close' },
        ]}
        onSelect={(k) => {
          const i = actions;
          setActions(null);
          if (i == null || !tiles[i]) return;
          if (k === 'swap') setPicker({ slot: i });
          else if (k === 'full') router.push(`/live/${tiles[i].id}` as never);
          else setIds((cur) => removeChannel(cur, tiles[i]!.id));
        }}
        onClose={() => setActions(null)}
      />
      <ChannelPicker visible={!!picker} channels={lineup} exclude={ids} onPick={pick} onClose={() => setPicker(null)} />
    </Screen>
  );
}

/** One live channel: its own session, muted unless it has the sound, kept alive with a heartbeat. */
function Tile({ channel, width, height, running, audio, preferred, onFocus, onPress }: {
  channel: Channel;
  width: number;
  height: number;
  running: boolean;
  audio: boolean;
  preferred: boolean;
  onFocus: () => void;
  onPress: () => void;
}) {
  const t = useTheme();
  const api = useApi();
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const player = useVideoPlayer(null, (p) => {
    p.muted = true;
    p.keepScreenOnWhilePlaying = true;
    p.showNowPlayingNotification = false;
    p.staysActiveInBackground = false;
  });
  const audioRef = useRef(audio);
  audioRef.current = audio;

  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    let sessionId: string | null = null;
    let beat: ReturnType<typeof setInterval> | undefined;
    setError(null);
    setBuffering(true);
    (async () => {
      try {
        // What this device decodes (as the full player): four copies cost the server nothing, four re-encodes four
        // encoder slots. A channel that needed the re-encode in the player this app session asks for it here too.
        const capabilities = liveDecodeCapabilities(nativeCapabilities(), currentPlatform(), await getLiveDecode());
        if (cancelled) return;
        const reencode = liveReencodeRemembered(liveReencodeKey(api.baseUrl, channel.id));
        const pi = await api.playChannel(channel.id, { forceHls: true, multiview: true, ...(capabilities ? { capabilities } : {}), ...(reencode ? { reencode: 'always' } : {}) });
        if (cancelled) return void api.stopSession(pi.sessionId).catch(() => undefined);
        sessionId = pi.sessionId;
        player.replace({ uri: api.absolute(pi.url), contentType: pi.isHls ? 'hls' : 'auto', headers: api.headersFor(pi.url) });
        player.muted = !audioRef.current;
        player.play();
        // The server reaps silent sessions.
        beat = setInterval(() => {
          if (sessionId) api.sessionProgress(sessionId, { positionMs: Math.round(player.currentTime * 1000), state: 'playing', sessionId }).catch(() => undefined);
        }, MULTIVIEW_HEARTBEAT_MS);
      } catch (e) {
        if (!cancelled) {
          // tuner_busy / no_signal / transcoder_busy in the interface language.
          setError(liveStartErrorText(e, tr('app.externalPlayerScreen.playbackFailed')));
          setBuffering(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      clearInterval(beat);
      try {
        player.pause();
        player.replace(null);
      } catch {
        /* released */
      }
      if (sessionId) api.stopSession(sessionId).catch(() => undefined);
    };
  }, [api, channel.id, player, retry, running]);

  useEffect(() => {
    player.muted = !audio;
  }, [player, audio]);

  useEventListener(player, 'statusChange', ({ status, error: err }) => {
    if (status === 'readyToPlay') setBuffering(false);
    else if (status === 'loading') setBuffering(true);
    else if (status === 'error') {
      setBuffering(false);
      setError(err?.message ?? tr('app.externalPlayerScreen.playbackFailed'));
    }
  });

  const now = channel.nowPlaying;
  return (
    <Focusable
      onFocus={onFocus}
      onPress={error ? () => setRetry((n) => n + 1) : onPress}
      focusScale={1}
      hasTVPreferredFocus={preferred}
      accessibilityRole="button"
      accessibilityLabel={`${channel.name}${audio ? ` ${tr('web.multiview.audio')}` : ''}`}
      style={{ width, height, borderRadius: t.radius, overflow: 'hidden', backgroundColor: '#000', borderWidth: audio && !t.isTV ? 2 : 0, borderColor: t.colors.primary }}
    >
      <VideoView player={player} style={{ position: 'absolute', inset: 0 }} contentFit="contain" nativeControls={false} focusable={false} />
      {buffering && !error ? <ActivityIndicator style={{ position: 'absolute', inset: 0 }} color="#FFFFFF" /> : null}
      {error ? (
        <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', padding: t.space.md, gap: t.space.sm }}>
          <T color="#FFFFFF" on={false} numberOfLines={3} style={{ textAlign: 'center' }}>{error}</T>
          <T variant="small" color="#FFFFFF" on={false} style={{ opacity: 0.8 }}>{tr('settings.retry')}</T>
        </View>
      ) : null}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.sm, paddingVertical: t.isTV ? t.s(6) : 4, backgroundColor: 'rgba(0,0,0,0.6)' }}>
        {channel.logoUrl ? <Img path={channel.logoUrl} width={64} contentFit="contain" style={{ width: t.isTV ? t.s(40) : 28, height: t.isTV ? t.s(24) : 18 }} /> : null}
        <View style={{ flex: 1 }}>
          <T variant="small" color="#FFFFFF" on={false} numberOfLines={1} style={{ fontWeight: '700' }}>
            {channel.number != null ? `${channel.number} · ` : ''}
            {channel.name}
          </T>
          {now ? <T variant="caption" color="#FFFFFF" on={false} numberOfLines={1} style={{ opacity: 0.75 }}>{now.title}</T> : null}
        </View>
        <Icon name={audio ? 'volume-high' : 'volume-mute'} size={t.isTV ? t.s(20) : 16} color="#FFFFFF" />
      </View>
    </Focusable>
  );
}

/** Choose a channel for a tile: search by name, number or the programme on now. */
function ChannelPicker({ visible, channels, exclude, onPick, onClose }: { visible: boolean; channels: Channel[]; exclude: string[]; onPick: (c: Channel) => void; onClose: () => void }) {
  const t = useTheme();
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!visible) setQ('');
  }, [visible]);
  const list = useMemo(() => filterChannels(channels, exclude, q), [channels, exclude, q]);
  const row = useCallback(
    ({ item: c, index }: { item: Channel; index: number }) => (
      <Focusable
        onPress={() => onPick(c)}
        hasTVPreferredFocus={t.isTV && index === 0}
        focusScale={1.02}
        accessibilityRole="button"
        accessibilityLabel={c.name}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, paddingHorizontal: t.space.sm, borderRadius: t.radius }}
      >
        <T tone="muted" style={{ width: t.isTV ? t.s(48) : 40, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{c.number ?? ''}</T>
        <View style={{ flex: 1 }}>
          <T numberOfLines={1}>{c.name}</T>
          {c.nowPlaying ? <T variant="small" tone="muted" numberOfLines={1}>{c.nowPlaying.title}</T> : null}
        </View>
      </Focusable>
    ),
    [onPick, t],
  );
  return (
    <Sheet visible={visible} title={tr('web.multiview.chooseAChannel')} onClose={onClose} scroll={false} width={720}>
      <Input icon="search" placeholder={tr('web.multiview.searchChannelsOrProgrammes')} value={q} onChangeText={setQ} autoCorrect={false} returnKeyType="done" onSubmitEditing={() => list[0] && onPick(list[0])} />
      <FlatList
        data={list}
        keyExtractor={(c) => c.id}
        renderItem={row}
        style={{ maxHeight: t.height * 0.55 }}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<T tone="muted" style={{ padding: t.space.md }}>{q.trim() ? tr('web.multiview.noChannelsMatch') : tr('web.multiview.everyChannelIsAlready')}</T>}
      />
    </Sheet>
  );
}
