/**
 * "More sources" on phones and TVs (same rules as the web's components/Sources.tsx): streams from source plugins,
 * shown only when the server has them and the admin allowed this user (never Kids profiles). A pick is resolved by
 * the server and played through its proxy in the source player screen.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import type { Item, SourceStream } from '@/api/types';
import { Focusable } from '@/components/Focusable';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

export function MoreSources({ item }: { item: Item }) {
  const t = useTheme();
  const api = useApi();
  const { info, user } = useSession();
  const [streams, setStreams] = useState<SourceStream[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const allowed = !STORE_BUILD && !!info?.externalSources && !!user && !user.isKids && (!!user.allowExternalSources || user.isAdmin);
  if (!allowed || (item.type !== 'movie' && item.type !== 'episode')) return null;
  const load = async () => {
    setNote(null);
    try {
      const r: Awaited<ReturnType<typeof api.sourceStreams>> & { autoPlayToken?: string | null } = await api.sourceStreams(item.id);
      setStreams(r.streams);
      if (!r.streams.length) setNote(tr('app.sources.noneFound'));
      // Settings → Playback → Other sources: the server picks the stream to start straight away (or none: let me choose).
      const auto = r.autoPlayToken ? r.streams.find((s) => s.token === r.autoPlayToken) : undefined;
      if (auto) void play(auto);
    } catch (e) {
      setNote(e instanceof Error ? e.message : tr('app.sources.couldNotLoad'));
    }
  };
  const play = async (s: SourceStream) => {
    try {
      const p = await api.resolveSource(s.token);
      router.push({ pathname: '/source-player', params: { u: p.url, t: item.title, ...(p.sessionId ? { sid: p.sessionId } : {}) } } as never);
    } catch (e) {
      setNote(e instanceof Error ? e.message : tr('app.sources.couldNotOpen'));
    }
  };
  return (
    <View style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.lg, gap: t.space.sm }}>
      {streams == null ? (
        <Focusable onPress={() => void load()} style={{ alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: t.colors.surfaceAlt }}>
          <T weight="700">{tr('web.sources.moreSources')}</T>
        </Focusable>
      ) : (
        streams.map((s) => (
          <Focusable key={s.token} onPress={() => void play(s)} style={{ padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: 2 }}>
            <T weight="700" numberOfLines={2}>{s.name}</T>
            <T variant="caption" tone="muted">{[s.quality, ...s.hdr, ...s.audio.slice(0, 2), s.providerName].filter(Boolean).join(' · ')}</T>
          </Focusable>
        ))
      )}
      {note ? <T variant="small" tone="muted">{note}</T> : null}
    </View>
  );
}
