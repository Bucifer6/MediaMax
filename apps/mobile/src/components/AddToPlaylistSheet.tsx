/** Add items to one of the user's playlists of the same kind (music, podcasts, audiobooks, other media), or to a new one. */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { Item, PlaylistKind } from '@/api/types';
import { invalidate } from '@/api/useQuery';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { Button } from './Button';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { Input } from './Input';
import { Sheet } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';

export function AddToPlaylistSheet({
  visible,
  title,
  getItemIds,
  kind,
  onClose,
}: {
  visible: boolean;
  /** What is being added (shown under the title). */
  title?: string;
  /** Resolved lazily (e.g. all tracks of an album). */
  getItemIds: () => Promise<string[]> | string[];
  /** What is being added: only playlists of this kind are offered, and a new playlist gets it. */
  kind?: PlaylistKind;
  onClose: () => void;
}) {
  const t = useTheme();
  const api = useApi();
  const [lists, setLists] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setDone(null);
    setLists(null);
    let alive = true;
    api
      .playlists('mine', kind)
      // Smart and server-made playlists (Liked Songs, daily mixes) fill themselves: no manual adding.
      .then((l) => alive && setLists(l.filter((pl) => !pl.smart && !pl.generated)))
      .catch((e) => {
        if (!alive) return;
        setLists([]);
        setError(e instanceof Error ? e.message : tr('app.addToPlaylistSheet.couldNotLoadPlaylists'));
      });
    return () => {
      alive = false;
    };
  }, [visible, api, kind]);

  // Close shortly after a success so the confirmation is visible.
  // onClose is often an inline arrow from a parent that re-renders on every playback tick: keep it in a ref so the
  // timer is not restarted forever (the sheet would never close while music plays).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => onCloseRef.current(), 1100);
    return () => clearTimeout(timer);
  }, [done]);

  const run = async (key: string, fn: (ids: string[]) => Promise<{ id: string; title: string }>) => {
    setBusy(key);
    setError(null);
    try {
      const ids = await getItemIds();
      if (!ids.length) throw new Error(tr('app.addToPlaylistSheet.nothingToAdd'));
      const pl = await fn(ids);
      const name = pl.title;
      invalidate('playlists');
      // Only the playlist that changed: invalidating every `children:` key would refetch every open detail screen.
      invalidate(`children:${pl.id}`);
      setDone(tr('common.addedTo', { name }));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('app.addToPlaylistSheet.couldNotAddTo'));
    } finally {
      setBusy(null);
    }
  };

  const addTo = (pl: Item) =>
    run(pl.id, async (ids) => {
      await api.addToPlaylist(pl.id, ids);
      return pl;
    });

  const create = () => {
    const name = newTitle.trim();
    if (!name) return;
    void run('__new', async (ids) => {
      const pl = await api.createPlaylist(name, ids, kind);
      setNewTitle('');
      return pl;
    });
  };

  return (
    <Sheet visible={visible} title={tr('item.addToPlaylist')} subtitle={title} onClose={onClose}>
      {done ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingVertical: t.space.md }}>
          <Icon name="checkmark-circle" color={t.colors.success} />
          <T tone="success" weight="700">
            {done}
          </T>
        </View>
      ) : null}
      {error ? (
        <T tone="danger" weight="600">
          {error}
        </T>
      ) : null}
      {!lists ? <ActivityIndicator color={t.colors.primary} style={{ marginVertical: t.space.md }} /> : null}
      {lists?.map((pl, i) => (
        <Focusable
          key={pl.id}
          onPress={() => void addTo(pl)}
          disabled={!!busy || !!done}
          hasTVPreferredFocus={i === 0}
          focusScale={t.isTV ? 1.03 : 1}
          style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.isTV ? t.s(12) : 12, paddingHorizontal: t.space.sm, borderRadius: t.radius }}
        >
          <Icon name="list" color={t.colors.primary} />
          <View style={{ flex: 1 }}>
            <T weight="600" numberOfLines={1}>
              {pl.title}
            </T>
            <T variant="small" tone="muted">
              {tr('app.addToPlaylistSheet.items', { count: pl.childCount })}
            </T>
          </View>
          {busy === pl.id ? <ActivityIndicator color={t.colors.primary} /> : <Icon name="add" color={t.colors.textMuted} />}
        </Focusable>
      ))}
      {lists && !lists.length && !error ? <T tone="muted">{tr('app.addToPlaylistSheet.youHaveNoPlaylists')}</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space.sm, marginTop: t.space.sm }}>
        <View style={{ flex: 1 }}>
          <Input label={tr('app.addToPlaylistSheet.newPlaylist')} value={newTitle} onChangeText={setNewTitle} placeholder={tr('app.addToPlaylistSheet.playlistName')} returnKeyType="done" onSubmitEditing={create} maxLength={120} />
        </View>
        <Button label={tr('admin.serverImport.create')} icon="add" onPress={create} loading={busy === '__new'} disabled={!newTitle.trim() || !!busy || !!done} hasTVPreferredFocus={!!lists && !lists.length} />
      </View>
    </Sheet>
  );
}
