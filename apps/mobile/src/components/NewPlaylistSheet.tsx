/**
 * "New playlist" on the music Home: asks for a name, creates a plain (empty) music playlist and hands it back. Smart
 * playlists have their own builder (SmartPlaylistSheet); this is the same create call as AddToPlaylistSheet's.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { Item } from '@/api/types';
import { invalidate } from '@/api/useQuery';
import { t as tr } from '@/i18n';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { Button } from './Button';
import { Input } from './Input';
import { Sheet } from './Sheet';
import { T } from './Text';

export function NewPlaylistSheet({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: (playlist: Item) => void }) {
  const t = useTheme();
  const api = useApi();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setName('');
    setError(null);
  }, [visible]);

  const create = async () => {
    const title = name.trim();
    if (!title || busy) return;
    setBusy(true);
    setError(null);
    try {
      const pl = await api.createPlaylist(title, [], 'music');
      invalidate('playlists');
      onClose();
      onCreated(pl);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : tr('app.addToPlaylistSheet.couldNotAddTo'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={tr('app.addToPlaylistSheet.newPlaylist')} onClose={onClose}>
      <View style={{ gap: t.space.sm }}>
        <Input label={tr('app.addToPlaylistSheet.playlistName')} value={name} onChangeText={setName} placeholder={tr('app.addToPlaylistSheet.playlistName')} returnKeyType="done" onSubmitEditing={() => void create()} maxLength={120} autoFocus />
        {error ? (
          <T tone="danger" weight="600" accessibilityLiveRegion="polite">
            {error}
          </T>
        ) : null}
        <Button label={tr('admin.serverImport.create')} icon="add" onPress={() => void create()} loading={busy} disabled={!name.trim() || busy} hasTVPreferredFocus />
      </View>
    </Sheet>
  );
}
