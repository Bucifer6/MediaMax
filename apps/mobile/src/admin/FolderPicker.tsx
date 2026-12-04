/** Browse the server's folders (GET /system/browse) and pick one: library folders, recording paths. */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { DirectoryEntry } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { parentPath } from './form';
import { errorText } from './ui';

export function FolderPicker({ visible, initialPath, onPick, onClose }: { visible: boolean; initialPath?: string; onPick: (path: string) => void; onClose: () => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [path, setPath] = useState(initialPath ?? '');
  const [entries, setEntries] = useState<DirectoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (p: string) => {
      setEntries(null);
      setError(null);
      admin
        .browse(p || undefined)
        .then((list) => {
          setEntries(list.filter((e) => e.isDirectory));
          setPath(p);
        })
        .catch((e) => {
          setError(errorText(e));
          setEntries([]);
        });
    },
    [admin],
  );
  useEffect(() => {
    if (visible) load(initialPath ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  return (
    <Sheet visible={visible} onClose={onClose} title={tr('web.phoneRemote.browse')} subtitle={path || tr('app.admin.topLevel')}>
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <Button icon="arrow-up" label={tr('app.admin.upOneFolder')} variant="secondary" size="sm" disabled={!path} onPress={() => load(parentPath(path))} />
        <Button icon="checkmark" label={tr('app.admin.useThisFolder')} size="sm" disabled={!path} onPress={() => onPick(path)} />
      </View>
      {error ? (
        <T variant="small" tone="danger">
          {error}
        </T>
      ) : null}
      {!entries ? (
        <ActivityIndicator color={t.colors.primary} style={{ paddingVertical: t.space.lg }} />
      ) : !entries.length && !error ? (
        <T variant="small" tone="muted">
          {tr('app.admin.noSubfolders')}
        </T>
      ) : (
        <View style={{ borderRadius: t.radius, overflow: 'hidden', backgroundColor: t.colors.background }}>
          {entries.map((e) => (
            <Focusable key={e.path} onPress={e.error ? undefined : () => load(e.path)} disabled={!!e.error} accessibilityRole="button" accessibilityLabel={e.name} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.md, paddingVertical: 11, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
              <Icon name={e.kind === 'drive' ? 'server-outline' : e.kind === 'network' ? 'globe-outline' : 'folder-outline'} size={18} color={e.error ? t.colors.textMuted : t.colors.primary} />
              <View style={{ flex: 1 }}>
                <T numberOfLines={1}>{e.name}</T>
                {e.error ? (
                  <T variant="caption" tone="danger" numberOfLines={2}>
                    {e.error}
                  </T>
                ) : null}
              </View>
              <Icon name="chevron-forward" size={16} color={t.colors.textMuted} />
            </Focusable>
          ))}
        </View>
      )}
    </Sheet>
  );
}
