/** "Play on…": pick another of your online devices and send it an item or channel (remote control). */
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { RemoteTarget, Renderer, RendererState } from '@/api/types';
import { discoverRenderers, listRenderers, playOnRenderer, rendererCommand, RENDERER_ICON, RENDERER_KIND_LABEL } from '@/cast/renderers';
import { useApi } from '@/state/session';
import { useRemote } from '@/state/remote';
import { useTheme } from '@/theme';
import { formatClock } from '@/utils/format';
import { Button } from './Button';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';

const ICONS = { ios: 'phone-portrait-outline', android: 'phone-portrait-outline', tvos: 'tv-outline', androidtv: 'tv-outline', roku: 'tv-outline', web: 'desktop-outline', other: 'hardware-chip-outline' } as const;

export interface PlayOnWhat {
  itemId?: string;
  channelId?: string;
  /** Start position (ms) for an item. */
  positionMs?: number;
  title?: string;
}

export function PlayOnSheet({ visible, what, onClose, onSent }: { visible: boolean; what: PlayOnWhat; onClose: () => void; /** E.g. pause the local player after handing playback over (to a Vibe device, or a TV / speaker: no target then). */ onSent?: (target?: RemoteTarget) => void }) {
  const t = useTheme();
  const remote = useRemote();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { refreshTargets } = remote;

  useEffect(() => {
    if (!visible) return;
    setSentTo(null);
    void refreshTargets();
  }, [visible, refreshTargets]);

  const pick = (target: RemoteTarget) => {
    if (what.channelId) remote.send(target.id, 'playChannel', { channelId: what.channelId });
    else if (what.itemId) remote.send(target.id, 'playItem', { itemId: what.itemId, positionMs: what.positionMs && what.positionMs > 0 ? Math.round(what.positionMs) : undefined });
    else return;
    setSentTo(target.deviceName);
    onSent?.(target);
    setTimeout(onClose, 900);
  };

  return (
    <Sheet visible={visible} title={tr('app.music.playOn')} subtitle={what.title ? tr('app.playOnSheet.sendToAnotherDevice', { title: what.title }) : tr('app.playOnSheet.sendToAnotherOf')} onClose={onClose}>
      {!remote.enabled ? (
        <T tone="muted">{tr('app.playOnSheet.connectingToTheServer')}</T>
      ) : sentTo ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingVertical: t.space.md }}>
          <Icon name="checkmark-circle" color={t.colors.success} />
          <T weight="700">{tr('app.playOnSheet.sentToName', { name: sentTo })}</T>
        </View>
      ) : remote.targets.length ? (
        <View style={{ gap: t.space.xs }}>
          {remote.targets.map((target, i) => (
            <TargetRow key={target.id} target={target} first={i === 0} onPick={() => pick(target)} onToggle={() => remote.send(target.id, 'togglePause')} />
          ))}
        </View>
      ) : remote.loading ? (
        <ActivityIndicator color={t.colors.primary} />
      ) : (
        <View style={{ gap: t.space.sm, paddingVertical: t.space.sm }}>
          <T weight="700">{tr('app.playOnSheet.noOtherDevicesOnline')}</T>
          <T tone="muted">{tr('app.playOnSheet.openVibeOnA')}</T>
        </View>
      )}
      {what.itemId && !what.channelId ? <RendererSection visible={visible} what={what} onSent={onSent} /> : null}
      <View style={{ flexDirection: 'row', gap: t.space.sm, justifyContent: 'flex-end' }}>
        <Button label={tr('admin.guideAdmin.refresh')} icon="refresh" variant="ghost" size="sm" onPress={() => void refreshTargets()} loading={remote.loading} hasTVPreferredFocus={!remote.targets.length} />
        <Button label={tr('player.close')} variant="secondary" size="sm" onPress={onClose} />
      </View>
    </Sheet>
  );
}

/** A network renderer's play state, for its row. */
const PLAY_STATE_LABEL: Record<string, () => string> = {
  idle: () => tr('app.playOnSheet.idle'),
  buffering: () => tr('web.videoPlayer.buffering'),
  playing: () => tr('app.app.playing'),
  paused: () => tr('player.paused'),
  stopped: () => tr('admin.network.stopped'),
};

function TargetRow({ target, first, onPick, onToggle }: { target: RemoteTarget; first: boolean; onPick: () => void; onToggle: () => void }) {
  const t = useTheme();
  const st = target.state;
  const playingLine = st && (st.title || st.itemId || st.channelId) ? `${st.paused ? tr('player.paused') : tr('app.app.playing')} · ${st.title ?? ''}${st.durationMs ? ` · ${formatClock(st.positionMs)} / ${formatClock(st.durationMs)}` : ''}` : tr('app.playOnSheet.idle');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.xs }}>
      <Focusable
        onPress={onPick}
        hasTVPreferredFocus={first}
        focusScale={t.isTV ? 1.02 : 1}
        containerStyle={{ flex: 1 }}
        accessibilityLabel={tr('app.playOnSheet.playOn', { deviceName: target.deviceName })}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.text, t.dark ? 0.06 : 0.04) }}
      >
        <Icon name={ICONS[target.platform] ?? 'hardware-chip-outline'} color={t.colors.primary} size={t.isTV ? t.s(28) : 24} />
        <View style={{ flex: 1 }}>
          <T weight="700" numberOfLines={1}>
            {target.deviceName}
          </T>
          <T variant="small" tone="muted" numberOfLines={1}>
            {playingLine}
          </T>
        </View>
        <Icon name="play-circle-outline" color={t.colors.textMuted} />
      </Focusable>
      {st && (st.itemId || st.channelId) ? (
        <Button icon={st.paused ? 'play' : 'pause'} variant="secondary" size="sm" onPress={onToggle} accessibilityLabel={st.paused ? tr('app.playOnSheet.resumeOn', { deviceName: target.deviceName }) : tr('app.playOnSheet.pauseOn', { deviceName: target.deviceName })} />
      ) : null}
    </View>
  );
}

/** TVs, speakers and Kodi boxes on the network ("Play to"): the server streams to them directly. */
function RendererSection({ visible, what, onSent }: { visible: boolean; what: PlayOnWhat; onSent?: () => void }) {
  const t = useTheme();
  const api = useApi();
  const [list, setList] = useState<Renderer[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<{ renderer: Renderer; state: RendererState } | null>(null);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setError(null);
    listRenderers(api).then((l) => alive && setList(l)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [visible, api]);

  const search = async () => {
    setSearching(true);
    try {
      setList(await discoverRenderers(api));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching(false);
    }
  };
  const send = async (r: Renderer) => {
    if (!what.itemId) return;
    setBusy(r.id);
    setError(null);
    try {
      const state = await playOnRenderer(api, r.id, { itemId: what.itemId, startMs: what.positionMs && what.positionMs > 0 ? Math.round(what.positionMs) : undefined });
      setPlaying({ renderer: r, state });
      // Playing there now: the phone stops playing the same thing.
      onSent?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const control = async (action: 'pause' | 'resume' | 'stop') => {
    if (!playing) return;
    try {
      const state = await rendererCommand(api, playing.renderer.id, action);
      setPlaying(action === 'stop' ? null : { ...playing, state });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!list.length && !searching) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm }}>
        <T variant="small" tone="muted" style={{ flex: 1 }}>{tr('app.playOnSheet.noTvsOrSpeakers')}</T>
        <Button label={tr('nav.search')} icon="search" variant="ghost" size="sm" onPress={() => void search()} />
      </View>
    );
  }
  return (
    <View style={{ gap: t.space.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T weight="700">{tr('app.playOnSheet.tvsSpeakers')}</T>
        <Button label={tr('nav.search')} icon="search" variant="ghost" size="sm" onPress={() => void search()} loading={searching} />
      </View>
      {playing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.primary, 0.12) }}>
          <Icon name="radio-outline" color={t.colors.primary} />
          <T weight="700" numberOfLines={1} style={{ flex: 1 }}>
            {tr('app.playOnSheet.playingOnName', { name: playing.renderer.name })}
          </T>
          <Button icon={playing.state.state === 'paused' ? 'play' : 'pause'} variant="secondary" size="sm" onPress={() => void control(playing.state.state === 'paused' ? 'resume' : 'pause')} accessibilityLabel={playing.state.state === 'paused' ? tr('common.resume') : tr('player.pause')} />
          <Button icon="stop" variant="secondary" size="sm" onPress={() => void control('stop')} accessibilityLabel={tr('app.playOnSheet.stopOn', { name: playing.renderer.name })} />
        </View>
      ) : null}
      {list.map((r) => (
        <Focusable
          key={r.id}
          onPress={() => void send(r)}
          disabled={!!busy}
          accessibilityLabel={tr('web.castMenu.playOn', { name: r.name })}
          style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.text, t.dark ? 0.06 : 0.04) }}
        >
          <Icon name={RENDERER_ICON[r.kind]} color={t.colors.primary} size={t.isTV ? t.s(28) : 24} />
          <View style={{ flex: 1 }}>
            <T weight="700" numberOfLines={1}>
              {r.name}
            </T>
            <T variant="small" tone="muted" numberOfLines={1}>
              {[RENDERER_KIND_LABEL[r.kind], r.model, r.nowPlaying ? `${PLAY_STATE_LABEL[r.nowPlaying.state]?.() ?? r.nowPlaying.state} · ${r.nowPlaying.title}` : null].filter(Boolean).join(' · ')}
            </T>
          </View>
          {busy === r.id ? <ActivityIndicator color={t.colors.primary} /> : <Icon name="play-circle-outline" color={t.colors.textMuted} />}
        </Focusable>
      ))}
      {error ? (
        <T variant="small" style={{ color: t.colors.danger }}>
          {error}
        </T>
      ) : null}
    </View>
  );
}
