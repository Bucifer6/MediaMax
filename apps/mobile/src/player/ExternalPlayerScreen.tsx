/**
 * "Open in external player" (Settings › Playback, Android / Android TV / Fire TV): asks the server for a direct-play
 * stream (externalPlayerProfile), hands its URL to VLC / Kodi / Just Player … (MediaMaxMedia.openExternalPlayer, an
 * ACTION_VIEW intent with title and resume position) and, when the player returns a position, reports it so resume
 * and watched state stay right. Players that return nothing (Kodi) leave the resume point as it was.
 */
import { router } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { PlaybackInfo } from '@/api/types';
import { Button } from '@/components/Button';
import { Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { DARK_BACKDROP, useTheme } from '@/theme';
import { languageName } from '@/utils/format';
import { leave } from '@/utils/leave';
import { useBackHandler } from '@/tv';
import { MediaMaxMedia } from '../../modules/mediamax-media';
import { fileFields, newFollow } from './fileFollow';
import { externalSubtitles } from './playerPrefs';
import { externalPlayerLabel, externalPlayerProfile, externalProgress, externalSeekMs, type ExternalResult } from './external';
import { t as tr } from '@/i18n';

/** Keeps the server session alive while the other app plays (the server reaps sessions idle for 5 min). */
const HEARTBEAT_MS = 60_000;

type Phase = { kind: 'starting' } | { kind: 'playing'; label: string } | { kind: 'failed'; message: string };

export function ExternalPlayerScreen({ itemId, startMs, mediaId, from, audio, sub, packageName, onPlayHere }: {
  itemId: string;
  startMs?: number;
  mediaId?: string;
  /** The file that the title page listed these tracks for. */
  from?: string;
  /** Tracks picked on the title page: `sub` is a stream index or 'off'. */
  audio?: number;
  sub?: number | 'off';
  packageName: string | null;
  /** Fall back to the built-in player. */
  onPlayHere: () => void;
}) {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });
  const infoRef = useRef<PlaybackInfo | null>(null);
  const doneRef = useRef(false);

  /** Report the final position (if any), end the server session and leave (back, else Home: a cold-start deep link). */
  const finish = useCallback(
    async (result: ExternalResult | null, close = true) => {
      if (doneRef.current) return;
      doneRef.current = true;
      const pi = infoRef.current;
      infoRef.current = null;
      if (pi) {
        const progress = result ? externalProgress(result, pi) : null;
        if (progress) await api.sessionProgress(pi.sessionId, { ...progress, state: 'stopped', sessionId: pi.sessionId }).catch(() => undefined);
        await api.stopSession(pi.sessionId).catch(() => undefined);
      }
      if (close) leave();
    },
    [api],
  );

  useEffect(() => {
    let alive = true;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    (async () => {
      const open = MediaMaxMedia?.openExternalPlayer;
      if (!open) return setPhase({ kind: 'failed', message: tr('app.externalPlayerScreen.thisVersionOfThe') });
      let pi: PlaybackInfo;
      try {
        pi = await api.playback(itemId, {
          ...fileFields(newFollow({ picked: mediaId, from, audio, subtitle: sub === 'off' ? null : sub }), 'start'),
          startMs: startMs != null ? Math.round(startMs) : undefined,
          subtitleStreamIndex: null,
          deviceProfile: externalPlayerProfile(user?.preferences.maxBitrate ?? null),
        });
      } catch (e) {
        if (alive) setPhase({ kind: 'failed', message: e instanceof Error ? e.message : tr('app.externalPlayerScreen.playbackFailed') });
        return;
      }
      if (!alive) {
        api.stopSession(pi.sessionId).catch(() => undefined);
        return;
      }
      infoRef.current = pi;
      const seekMs = externalSeekMs(pi);
      const mime = /^(video|application)\//.test(pi.mimeType ?? '') ? pi.mimeType : 'video/*';
      // The number that the picked subtitle has in the file that plays (an older server doesn't say: it is the file asked for).
      const picked = sub === undefined ? undefined : pi.subtitleIndex !== undefined ? pi.subtitleIndex : sub === 'off' ? null : sub;
      setPhase({ kind: 'playing', label: packageName ? externalPlayerLabel(packageName) : tr('app.externalPlayerScreen.anotherApp') });
      const ping = () => {
        const cur = infoRef.current;
        if (cur) api.sessionProgress(cur.sessionId, { positionMs: pi.startMs ?? 0, durationMs: pi.durationMs ?? undefined, state: 'playing', sessionId: cur.sessionId }).catch(() => undefined);
      };
      ping();
      heartbeat = setInterval(ping, HEARTBEAT_MS);
      let result: ExternalResult;
      try {
        result = await open({
          url: api.withAuthQuery(pi.url), title: pi.subtitle ? `${pi.title} · ${pi.subtitle}` : pi.title, positionMs: seekMs, packageName, mimeType: mime,
          subtitles: externalSubtitles(pi.subtitles, user?.preferences ?? {}, (pi.audioStreams.find((a) => a.index === pi.audioIndex) ?? pi.audioStreams.find((a) => a.default) ?? pi.audioStreams[0])?.language ?? null, picked).map((s) => ({ url: api.withAuthQuery(s.url), name: s.title || languageName(s.language) })),
        });
      } catch (e) {
        result = { launched: false, reason: e instanceof Error ? e.message : undefined };
      }
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      if (!alive) return;
      if (!result.launched) {
        await finish(null, false);
        doneRef.current = false;
        setPhase({ kind: 'failed', message: tr('app.externalPlayerScreen.noAppOnThis') });
        return;
      }
      // Finished in the other app: on to the next episode there too (when autoplay is on), as in our own player.
      const next = result.completed && pi.nextItemId && user?.preferences.autoplayNext !== false ? pi.nextItemId : null;
      await finish(result, !next);
      if (next && alive) router.replace(`/player/${next}?start=0` as never);
    })();
    return () => {
      alive = false;
      if (heartbeat) clearInterval(heartbeat);
      // Left while the other app was still open (Back / Done here): end the session without a position.
      const pi = infoRef.current;
      if (pi && !doneRef.current) {
        doneRef.current = true;
        infoRef.current = null;
        api.stopSession(pi.sessionId).catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  useBackHandler(() => {
    void finish(null);
    return true;
  });

  // A fixed black screen whatever the theme: overlay buttons and text made for the dark (DARK_BACKDROP).
  if (phase.kind === 'starting') return <Loading style={{ flex: 1, backgroundColor: '#000' }} on={DARK_BACKDROP} label={tr('app.externalPlayerScreen.openingThePlayer')} />;
  return (
    <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: t.space.xl, gap: t.space.lg }}>
      <T variant="title" style={{ color: '#fff', textAlign: 'center' }}>
        {phase.kind === 'playing' ? tr('app.externalPlayerScreen.playingIn', { label: phase.label }) : tr('app.externalPlayerScreen.couldntOpenThePlayer')}
      </T>
      <T tone="muted" on={DARK_BACKDROP} style={{ textAlign: 'center', maxWidth: t.isTV ? t.s(720) : undefined }}>
        {phase.kind === 'playing' ? tr('app.externalPlayerScreen.closeThePlayerTo') : phase.message}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: t.space.md }}>
        <Button label={tr('app.externalPlayerScreen.playHereInstead')} icon="play" variant={phase.kind === 'failed' ? 'primary' : 'overlay'} hasTVPreferredFocus={phase.kind === 'failed'} onPress={() => void finish(null, false).then(onPlayHere)} />
        <Button label={tr('common.done')} variant={phase.kind === 'playing' ? 'primary' : 'overlay'} hasTVPreferredFocus={phase.kind === 'playing'} onPress={() => void finish(null)} />
      </View>
    </View>
  );
}
