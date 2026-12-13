/**
 * Arrange channels (web components/ArrangeChannels.tsx), per profile: the channels to list first, in your own order.
 * Channels left out follow in the server's order. Saved with PUT /livetv/channel-order; the channel list, the guide and
 * Home's Live TV rows follow it on every device signed in to this profile.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Channel } from '@/api/types';
import { invalidate } from '@/api/useQuery';
import { confirmAction } from '@/admin/ui';
import { useDebounced } from '@/admin/useDebounced';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type Entry = Pick<Channel, 'id' | 'name' | 'number' | 'logoUrl'>;
const label = (c: Entry) => (c.number != null ? `${c.number} · ${c.name}` : c.name);

/** A channel's logo (or a TV icon). Its own component, so typing in the search box doesn't remount every logo. */
function ChannelLogo({ c }: { c: Entry }) {
  const t = useTheme();
  const logo = t.isTV ? t.s(56) : 40;
  return (
    <View style={{ width: logo, height: logo * 0.7, alignItems: 'center', justifyContent: 'center' }}>
      {c.logoUrl ? <Img path={c.logoUrl} width={logo} contentFit="contain" style={{ width: '100%', height: '100%' }} /> : <Icon name="tv-outline" color={t.colors.textMuted} size={18} />}
    </View>
  );
}

export default function ArrangeChannelsScreen() {
  const t = useTheme();
  const api = useApi();
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  const [list, setList] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [found, setFound] = useState<Entry[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const { channelIds } = await api.channelOrder();
      if (!channelIds.length) return [];
      // Arranged channels come first in the channel list, so one page holds them all (hidden ones drop out).
      const page = await api.channels({ limit: Math.min(2000, channelIds.length), withEpg: false });
      const byId = new Map(page.items.map((c) => [c.id, c]));
      return channelIds.map((id) => byId.get(id)).filter((c): c is Channel => !!c);
    })().then(
      (l) => live && setList(l),
      (e) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setList([]);
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  useEffect(() => {
    let live = true;
    api.channels({ search: q || undefined, limit: 40, withEpg: false }).then((r) => live && setFound(r.items), () => live && setFound([]));
    return () => {
      live = false;
    };
  }, [api, q]);

  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      if (!l) return l;
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const next = [...l];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const addFavourites = async () => {
    try {
      const favs = await api.channels({ favorite: true, limit: 500, withEpg: false });
      setList((l) => {
        const have = new Set((l ?? []).map((c) => c.id));
        return [...(l ?? []), ...favs.items.filter((c) => !have.has(c.id))];
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const persist = async (ids: string[]) => {
    setBusy(true);
    setError(null);
    try {
      await api.setChannelOrder(ids);
      invalidate('livetv:');
      invalidate('home');
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // The order follows the profile on every device: going back to the usual one is asked first.
  const reset = async () => {
    if (await confirmAction(tr('liveTv.arrange.resetConfirm'), tr('liveTv.arrange.resetConfirmBody'), tr('common.reset'))) await persist([]);
  };

  const iconBtn = { padding: t.isTV ? t.s(10) : 8, borderRadius: 999 } as const;
  const row = { flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingLeft: t.space.md, paddingRight: t.space.xs, minHeight: t.isTV ? t.s(64) : 52, borderBottomWidth: 0.5, borderBottomColor: t.colors.border } as const;
  const arranged = new Set((list ?? []).map((c) => c.id));
  const card = { borderRadius: t.radius, backgroundColor: t.colors.surface, overflow: t.isTV ? 'visible' : 'hidden' } as const;

  return (
    <Screen>
      <ScreenHeader title={tr('liveTv.arrange.title')} />
      {!list ? (
        <Loading />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.md }}>
          <T tone="muted">{tr('liveTv.arrange.intro')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
            <Button label={tr('settings.audio.save')} icon="checkmark" loading={busy} onPress={() => void persist(list.map((c) => c.id))} hasTVPreferredFocus />
            <Button label={tr('liveTv.arrange.addFavourites')} icon="star-outline" variant="secondary" disabled={busy} onPress={() => void addFavourites()} />
            <Button label={tr('settings.resetToDefault')} icon="refresh" variant="secondary" disabled={busy} onPress={() => void reset()} />
          </View>
          {error ? <T tone="danger" weight="600">{error}</T> : null}

          <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>{tr('liveTv.arrange.yourOrder')}</T>
          {!list.length ? (
            <T tone="muted">{tr('liveTv.arrange.empty')}</T>
          ) : (
            <View style={card}>
              {list.map((c, i) => (
                <View key={c.id} style={row}>
                  <T tone="muted" style={{ width: t.isTV ? t.s(36) : 26, textAlign: 'right' }}>{i + 1}</T>
                  <ChannelLogo c={c} />
                  <T weight="600" numberOfLines={1} style={{ flex: 1 }}>{label(c)}</T>
                  <Focusable onPress={() => move(i, -1)} disabled={i === 0} accessibilityRole="button" accessibilityLabel={tr('web.customizeHome.moveTitleUp', { title: c.name })} style={[iconBtn, { opacity: i === 0 ? 0.3 : 1 }]}>
                    <Icon name="chevron-up" size={t.isTV ? t.s(22) : 20} />
                  </Focusable>
                  <Focusable onPress={() => move(i, 1)} disabled={i === list.length - 1} accessibilityRole="button" accessibilityLabel={tr('web.customizeHome.moveTitleDown', { title: c.name })} style={[iconBtn, { opacity: i === list.length - 1 ? 0.3 : 1 }]}>
                    <Icon name="chevron-down" size={t.isTV ? t.s(22) : 20} />
                  </Focusable>
                  <Focusable onPress={() => setList((l) => l!.filter((x) => x.id !== c.id))} accessibilityRole="button" accessibilityLabel={tr('liveTv.arrange.remove', { name: c.name })} style={iconBtn}>
                    <Icon name="close" size={t.isTV ? t.s(22) : 20} />
                  </Focusable>
                </View>
              ))}
            </View>
          )}

          <T variant="caption" tone="muted" style={{ textTransform: 'uppercase', marginTop: t.space.sm }}>{tr('liveTv.arrange.add')}</T>
          <Input icon="search" value={search} onChangeText={setSearch} placeholder={tr('web.liveTv.findAChannel')} accessibilityLabel={tr('web.liveTv.findAChannel')} autoCorrect={false} />
          <View style={card}>
            {found.filter((c) => !arranged.has(c.id)).slice(0, 25).map((c) => (
              <Focusable key={c.id} onPress={() => setList((l) => (l && !l.some((x) => x.id === c.id) ? [...l, c] : l))} accessibilityRole="button" accessibilityLabel={tr('liveTv.arrange.addName', { name: c.name })} focusScale={t.isTV ? 1.02 : 1} style={row}>
                <ChannelLogo c={c} />
                <T numberOfLines={1} style={{ flex: 1 }}>{label(c)}</T>
                <View style={iconBtn}><Icon name="add-circle-outline" color={t.colors.primary} size={t.isTV ? t.s(24) : 22} /></View>
              </Focusable>
            ))}
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}
